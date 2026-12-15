/**
 * The preview Worker (M1-023): the Rust GPU compositor on the transferred canvas, the player loop (`Player`), decoding and audio mixing, all off the
 * UI thread. The UI thread sends commands and the audible clock; it receives the playhead, state, and mixed audio to schedule.
 */
import { memoryCaps, memoryStats, registerMemoryClient, setMemoryTier, shedMemory } from "../memory";
import { loadLutText } from "../luts/library";
import { onDecoderStall, setLutLoader, reportWorkerNetwork, openEvaluator, openMediaApi, openRenderer, layerOf, uprightSize, renderExportFrame, syntheticLayerOf, createTextLayers, openTextPainter, textLayerOf, textScale, textsOf, type DecodedFrame, type Evaluator, type FrameDescription, type GpuLayer, type GpuRenderer, type LayerSource, type MediaApi, type MediaHandle, type TextContent, type TextPainter } from "@app/engine-client";
import { epochNow, type FromPreview, type PreviewConfig, type PreviewRpc, type ToPreview } from "./protocol";
import { Player, type AudioOut } from "./player";
import { frameStartTicks } from "./timing";
import { ThumbStore } from "./scrubCache";
import { createRemoteMedia, type NativeCall } from "./nativeMedia";
import { StripManager } from "./strip/manager";
import { ProxyManager } from "./proxy/manager";
import { remoteNativeProxyStore, type NativeProxyCall } from "./proxy/native";
import { computeScopes, paradeTint, renderDensity, vectorTint, LEVELS, VEC, type ScopeFrame } from "../scopes/scopeMath";
import { isFatalGpuError } from "./gpuChoice";
import { chooseUploadPath, median, parseChoice, uploadKey, UPLOAD_PATHS, type UploadChoice, type UploadPath } from "./uploadPath";

reportWorkerNetwork(); // visible network log (XT-06)
const scope = self as unknown as {
  postMessage(m: FromPreview, transfer?: Transferable[]): void;
  addEventListener(type: "message", l: (e: MessageEvent<ToPreview>) => void): void;
  requestAnimationFrame?: (cb: () => void) => number;
  cancelAnimationFrame?: (id: number) => void;
};
const post = (m: FromPreview, transfer: Transferable[] = []): void => scope.postMessage(m, transfer);

// --- the renderer died (render.md "Recovering from a GPU failure") ---------------------------------------------------------------------------------
// A wgpu panic (e.g. `copyExternalImageToTexture` refused mid-session: wgpu unwraps it) traps the engine's WebAssembly instance, and every later call
// traps too: the picture would freeze with no effect or edit ever showing. Told once; the host then replaces this Worker with one on WebGL2.
let gpuDown = false;
/** Test hook (`fail-gpu`): the next present throws what a trapped instance throws. */
let failNextPresent = false;
function gpuLost(err: unknown): void {
  if (gpuDown) return;
  gpuDown = true;
  post({ type: "gpu-lost", message: err instanceof Error ? `${err.name}: ${err.message}` : String(err) });
}
/** `err` is passed on: a fatal one also tells the host. */
function noteError(err: unknown): void { if (isFatalGpuError(err)) gpuLost(err); }
self.addEventListener("error", (e) => noteError((e as ErrorEvent).error ?? (e as ErrorEvent).message));
self.addEventListener("unhandledrejection", (e) => noteError((e as PromiseRejectionEvent).reason));

let canvas: OffscreenCanvas | undefined;
let gpu: GpuRenderer | undefined;
let ev: Evaluator | undefined;
let handles = new Map<string, MediaHandle>();
let player: Player | undefined;
let cfg: PreviewConfig | undefined;
let mediaApi: MediaApi | undefined;
let remote: ReturnType<typeof createRemoteMedia> | undefined;
let projectJson = "";
let backing = { width: 1, height: 1 };

// --- titles (M3 T1-03): the clips' text, drawn by the wasm text engine into cached bitmaps ------------------------------------------------------------
const FONTS = `${import.meta.env.BASE_URL}fonts/`;
let texts = new Map<string, TextContent>();
let painter: TextPainter | undefined;
const redrawPaused = (): void => { if (player && !player.isPlaying) player.seek(player.frame); };
setLutLoader(loadLutText, redrawPaused); // a LUT an effect names is read from the device library the first time a frame needs it (T1-08)
// Opened once (the GPU wasm module is loaded already for the compositor); a failure leaves titles undrawn, never the preview.
const painterReady = openTextPainter(FONTS).then((p) => { painter = p; p.onFonts = redrawPaused; redrawPaused(); return p; }, () => undefined);
/** A title as a layer at the preview's resolution (sharp on a small canvas): the same raster and placement export uses. */
function textLayer(l: FrameDescription["layers"][number]): GpuLayer | undefined {
  const content = texts.get(l.clip);
  if (!content || !painter || !cfg) return undefined;
  const raster = painter.draw(content, cfg.size, textScale(backing.width, cfg.size.width), l);
  return raster ? textLayerOf(l, raster, cfg.size) : undefined;
}

// --- the audible clock, sampled by the UI thread and extrapolated here ---------------------------------------------------------------------------
let anchor: { audio: number; epoch: number } | undefined;
const audioClock = { now: () => (anchor ? anchor.audio + (epochNow() - anchor.epoch) / 1000 : performance.now() / 1000) };
let nextReq = 1;
const pending = new Map<number, (v: unknown) => void>();
const callNative: NativeCall = (op) => new Promise((res) => { const id = nextReq++; pending.set(id, res as (v: unknown) => void); post({ type: "request", id, name: "native", op }); });
const callProxy: NativeProxyCall = (op) => new Promise((res) => { const id = nextReq++; pending.set(id, res as (v: unknown) => void); post({ type: "request", id, name: "proxy-native", op }); });
/** Desktop (D-01): the shell's native proxy builder, reached through the UI thread; used only for files opened by path. */
const nativeProxies = remoteNativeProxyStore(callProxy);
const request = (name: "audio-resume"): Promise<unknown> => new Promise((res) => { const id = nextReq++; pending.set(id, res); post({ type: "request", id, name }); });
const requestUpload = (key: string): Promise<unknown> => new Promise((res) => { const id = nextReq++; pending.set(id, res); post({ type: "request", id, name: "upload-get", key }); });

// --- how decoded frames reach the GPU: measured per device on the first real frame, cached by GPU + browser version (uploadPath.ts) ------------
let upload: UploadChoice | undefined;
/** Preview quality (`quality.ts`): paused frames from the original when `full`; the playback ladder on when `ladder`. */
let quality = { full: false, ladder: true };
let deciding: Promise<void> | undefined;
/** The last measuring run was disturbed by playback: nothing was stored, measure again on the next idle frame. */
let disturbed = false;
/** Where the upload-path decision is (for `rpc gpu` and the device report): `none` until a GPU frame was drawn. */
let uploadState = "none";
const rgbaSlots: Uint8Array[] = [];
const thumbs = new ThumbStore<ImageBitmap>(memoryCaps().workerThumbs);
// A starved decoder (Android: every hardware surface held open) lets go of every held frame, so the next scrub or Play decodes again (device run 1).
let stalls = 0;
onDecoderStall(() => { stalls++; shedMemory("hard", "decoder-stall"); });
registerMemoryClient({ name: "worker-thumbnails", apply: (caps) => thumbs.setMax(caps.workerThumbs), shed: (_level, keep) => thumbs.shed(keep) });
/** Background scrub strips for clips that seek slowly (`strip/`, docs/features/preview.md "Smooth scrubbing"). Waits while the player is busy. */
// It also waits while a lighter copy is being made (both decode the same heavy file: together they took 17 s for 30 s of 4K, the copy alone 11 s).
const strips = new StripManager({ idle: () => (player?.isIdle() ?? true) && !proxies.busy(), progress: (progress) => post({ type: "strip", progress }) });
/** Background proxies for heavy media (`proxy/`, docs/features/proxies.md): once complete, the player decodes from them; export never does. */
const proxies = new ProxyManager({
  idle: () => player?.isIdle() ?? true,
  media: () => mediaApi,
  status: (status) => post({ type: "proxy", status }),
  native: () => nativeProxies,
  openPath: (path) => (remote ??= createRemoteMedia(callNative)).openPath(path),
  swapped: (id) => {
    if (proxies.handle(id)) { strips.forget(id); player?.relieve(); } // the complete copy supersedes the strip (ADR 0016 point 6); the ladder climbs back (W3-3)
    player?.reconfigure({}); // drops the decode feeds and redraws from the new source
  },
});

/**
 * p50 of each upload path (ms), measured on a scratch compositor (never presented, so it can read back; the 64x64 readback waits for the GPU) with
 * `sample` drawn each time. The two paths run alternately (frame, cpu, frame, cpu...) after 4 warm-up rounds, so whatever else the device is doing
 * hits both alike; 12 timed rounds each.
 */
async function measureUploads(sample: VideoFrame, width: number, height: number): Promise<Record<UploadPath, number | null>> {
  const c = new OffscreenCanvas(64, 64);
  const r = await openRenderer(c, gpu!.info.backend);
  try {
    r.resize(64, 64);
    const buf = new Uint8Array(sample.allocationSize({ format: "RGBA" }));
    const times: Record<UploadPath, number[]> = { frame: [], cpu: [] };
    const failed: Record<UploadPath, boolean> = { frame: false, cpu: false };
    for (let i = 0; i < 16; i++) {
      if (player?.isPlaying) break; // playback started: the run is void anyway (`undisturbed`), stop taking the GPU from it at once
      for (const path of UPLOAD_PATHS) {
        if (failed[path]) continue;
        try {
          const t0 = performance.now();
          let source: LayerSource = sample;
          if (path === "cpu") { await sample.copyTo(buf, { format: "RGBA" }); source = { rgba: buf }; }
          await r.readback([{ source, width, height, rotation: 0, center: [width / 2, height / 2], scale: [1, 1], angle: 0, opacity: 1 }], { width, height }, { width: 64, height: 64 });
          if (i >= 4) times[path].push(performance.now() - t0);
        } catch { failed[path] = true; }
      }
    }
    return { frame: failed.frame ? null : median(times.frame), cpu: failed.cpu ? null : median(times.cpu) };
  } finally {
    r.dispose();
  }
}

function decideUpload(sample: VideoFrame, width: number, height: number): Promise<UploadChoice> {
  const key = uploadKey(gpu!.info.backend, gpu!.info.adapter, navigator.userAgent);
  disturbed = false;
  return chooseUploadPath({
    key,
    cached: requestUpload,
    save: (k, value) => post({ type: "upload-set", key: k, value }),
    measure: async () => null,
    measureAll: () => measureUploads(sample, width, height),
    // The run only counts if the player stayed idle the whole time (a clip being decoded and played shares the GPU with the measurement).
    undisturbed: () => (disturbed = !(player?.isIdle() && !player.isPlaying)) === false,
  });
}

/** Waits for the player to be idle (400 ms without play or scrub), measures on a clone of the first GPU frame, retries when playback disturbed the run. */
async function decideWhenIdle(f: DecodedFrame & { kind: "gpu" }): Promise<void> {
  uploadState = "asking-cache";
  const stored = parseChoice(await requestUpload(uploadKey(gpu!.info.backend, gpu!.info.adapter, navigator.userAgent)).catch(() => null));
  if (stored) { upload = stored; uploadState = "cached"; deciding = undefined; return; } // a cached choice needs no measuring, so no waiting for idle either
  const sample = f.frame.clone();
  try {
    for (let tries = 0; !upload && tries < 40; tries++) {
      uploadState = `waiting-idle (try ${tries})`;
      while (!(player?.isIdle() && !player.isPlaying)) {
        uploadState = `waiting-idle (try ${tries}) ${player?.idleState() ?? "no player"}`;
        await new Promise((r) => setTimeout(r, 250));
      }
      uploadState = `measuring (try ${tries})`;
      const u = await decideUpload(sample, f.width, f.height).catch((e): UploadChoice => { uploadState = `measure-threw: ${e instanceof Error ? e.message : String(e)}`.slice(0, 120); return { path: "frame", ms: {}, source: "default" }; });
      if (!disturbed) { upload = u; uploadState = `done (${u.source})`; }
    }
  } catch (e) {
    uploadState = `failed: ${e instanceof Error ? e.message : String(e)}`.slice(0, 120);
  } finally {
    sample.close();
    deciding = undefined;
  }
}

/**
 * Safety net for a wrong choice (a measurement can still be fooled by a busy device): while playing on the `cpu` path, if over 2 seconds more than half
 * the frames were dropped, the `frame` path takes over and replaces the stored choice. `frame` never needs a CPU copy, so it is the safe side to fall back to.
 */
let guardLast = { presented: 0, dropped: 0 };
setInterval(() => {
  if (!player?.isPlaying || upload?.path !== "cpu") { guardLast = { presented: player?.stats.presented ?? 0, dropped: player?.stats.dropped ?? 0 }; return; }
  const presented = player.stats.presented - guardLast.presented, dropped = player.stats.dropped - guardLast.dropped;
  if (presented + dropped < 20) return; // too little to judge; keep counting
  guardLast = { presented: player.stats.presented, dropped: player.stats.dropped };
  if (dropped > presented) {
    upload = { path: "frame", ms: upload.ms, source: "measured" };
    post({ type: "upload-set", key: uploadKey(gpu!.info.backend, gpu!.info.adapter, navigator.userAgent), value: upload });
  }
}, 2000);

/**
 * The compositor's pixels for a decoded frame, by the chosen path. Until the (cached) measurement is in, frames take the `frame` path, which has never
 * lost on a real device; the measurement waits for an idle player so it does not compete with decoding and playback.
 */
async function uploadSource(f: DecodedFrame, slot: number): Promise<LayerSource> {
  if (f.kind === "cpu") { if (uploadState === "none") uploadState = "cpu-frames: decoder delivers RGBA, no GPU upload path to measure"; return { rgba: f.rgba }; }
  if (!upload && !deciding) deciding = decideWhenIdle(f);
  if (!upload || upload.path === "frame") return f.frame;
  try {
    const n = f.frame.allocationSize({ format: "RGBA" });
    let buf = rgbaSlots[slot];
    if (!buf || buf.length !== n) rgbaSlots[slot] = buf = new Uint8Array(n);
    await f.frame.copyTo(buf, { format: "RGBA" });
    return { rgba: buf };
  } catch {
    upload = { ...upload, path: "frame" }; // this browser cannot convert: hand the frame over instead
    return f.frame;
  }
}

const audio: AudioOut = {
  sampleRate: 48_000,
  clock: audioClock,
  schedule(left, right, when, tracks) {
    // Chunks are views into the mixer's arrays: copy so the transfer does not detach anything the mixer still uses.
    const l = left.slice();
    const r = right.slice();
    // The per-track peaks are fresh per chunk and small (20 floats per track): cloned with the message.
    post({ type: "audio", left: l as Float32Array<ArrayBuffer>, right: r as Float32Array<ArrayBuffer>, when, tracks }, [l.buffer as ArrayBuffer, r.buffer as ArrayBuffer]);
  },
  stop: () => post({ type: "audio-stop" }),
  cut: (from) => post({ type: "audio-cut", from }),
  async resume() {
    const r = (await request("audio-resume")) as { running: boolean; audio: number; epoch: number };
    if (r.running) anchor = { audio: r.audio, epoch: r.epoch };
    return r.running;
  },
};

const idleDescription = (ticks: number, n: number) => ({ time: ticks, frame: 0, video_time: ticks, sample: 0, audio_samples: n, layers: [], audio: [] });

/** The shared project changed (or the first config): swap the evaluator, create the player once, then reconfigure it. */
async function configure(c: PreviewConfig): Promise<void> {
  cfg = c;
  if (c.project !== projectJson) {
    const old = ev;
    ev = c.project ? await openEvaluator(c.project) : undefined;
    projectJson = c.project;
    try { texts = c.project ? textsOf(JSON.parse(c.project) as Parameters<typeof textsOf>[0]) : new Map(); } catch { texts = new Map(); }
    old?.free();
  }
  if (player) player.reconfigure({ rate: c.rate, size: c.size, endTicks: c.endTicks, sequence: c.sequence });
  else startPlayer(c);
}

async function addMedia(id: string, file: File | { path: string }, fp?: string, size?: number): Promise<void> {
  if (!mediaApi || handles.has(id)) return;
  const h = "path" in file ? await (remote ??= createRemoteMedia(callNative)).openPath(file.path) : await mediaApi.open(file, { audioRate: 48_000 });
  if (handles.has(id)) return void h.close();
  handles.set(id, h);
  // The scrub strip gives instant stand-ins while a proxy is still being made; once the proxy is ready the player stops asking it (ADR 0016).
  // A file opened by path (desktop) gets its copy from the shell's native builder (D-01); no strip (it decodes in the Worker).
  if (fp && "path" in file) void proxies.register(id, h, fp, size ?? 0, file.path);
  else if (fp) { strips.register(id, h, fp); void proxies.register(id, h, fp, "size" in file ? file.size : 0); }
  player?.reconfigure({}); // redraw with the new picture
}

function removeMedia(id: string): void {
  const h = handles.get(id);
  if (!h) return;
  handles.delete(id);
  player?.dropMedia(id);
  thumbs.dropMedia(id);
  strips.forget(id);
  proxies.forget(id);
  player?.reconfigure({}); // closes the decode feeds first
  void h.close();
}

function startPlayer(c: PreviewConfig): void {
  const g = gpu!;
  player = new Player({
    rate: c.rate,
    size: c.size,
    endTicks: c.endTicks,
    sequence: c.sequence,
    evaluate: async (ticks, n) => (ev && cfg?.sequence ? ev.evaluate(cfg.sequence, ticks, n) : idleDescription(ticks, n)),
    stretch: (planar, rate, num, den) => (ev?.stretch ? ev.stretch(planar, rate, num, den) : planar),
    denoise: (planar, rate, strength) => (ev?.denoise ? ev.denoise(planar, rate, strength) : planar),
    fx: (planar, rate, chain) => (ev?.fx ? ev.fx(planar, rate, chain) : planar),
    // Paused frames and stills: the complete lighter copy unless "Full quality" is on. Playback: the ladder's rung decides (`playMedia`).
    media: (id) => (quality.full ? undefined : proxies.handle(id)) ?? handles.get(id),
    text: textLayer,
    playMedia: (id, spec) => proxies.handle(id) ?? (spec.proxy ? proxies.partial(id) : undefined) ?? handles.get(id),
    canvasLong: () => Math.max(backing.width, backing.height),
    ladder: quality.ladder ? {} : undefined,
    onRung: (rung, spec) => post({ type: "rung", rung, name: spec.name }),
    upload: uploadSource,
    standIn: (id, seconds) => thumbs.nearest(id, seconds),
    strip: (id, index) => (proxies.handle(id) && !quality.full ? Promise.resolve(undefined) : strips.picture(id, index)),
    onSeek: (id, ms) => strips.noteSeek(id, ms),
    onPicture: (id, index) => proxies.focus(id, index),
    // PH-01: a smaller picture is only cheaper when the pixels are copied (CPU path). A GPU frame handed over as is costs no more at full size, and
    // resizing it first (createImageBitmap) is an extra copy, a readback on Android phones: the ladder's lower rungs made a phone clip slower.
    scaledPicturesHelp: () => upload?.path === "cpu",
    hasStrip: (id) => !(proxies.handle(id) && !quality.full) && strips.has(id),
    onSlowDecode: (id) => proxies.slowDecode(id),
    renderer: {
      render: (layers, seq, background) => {
        if (gpuDown) return;
        try {
          if (failNextPresent) { failNextPresent = false; throw new WebAssembly.RuntimeError("unreachable (test: fail-gpu)"); }
          g.present(layers, seq, background);
        } catch (err) {
          noteError(err);
          throw err;
        }
        // A probe asked for the pixels: the bitmap is taken right after the present, in the same task (a canvas is cleared once it is shown).
        const want = pendingCapture;
        if (want) { pendingCapture = undefined; want(createImageBitmap(canvas!)); }
        if (settled) { void settled.last?.then((b) => b.close(), () => undefined); settled.last = createImageBitmap(canvas!); } // `shot`: keep the latest, the exact one
      },
      dispose: () => undefined,
    },
    audio,
    fallbackClock: { now: () => performance.now() / 1000 },
    onFrame: (f) => post({ type: "frame", frame: f }),
    onState: (playing, rate) => post({ type: "state", playing, rate }),
    onError: (message) => { if (isFatalGpuError(message)) gpuLost(message); else post({ type: "error", message }); },
    raf: (cb) => {
      if (scope.requestAnimationFrame) { const id = scope.requestAnimationFrame(cb); return () => scope.cancelAnimationFrame?.(id); }
      const id = setTimeout(cb, 16);
      return () => clearTimeout(id);
    },
  });
  player.seek(0);
}

async function rpc(r: PreviewRpc): Promise<unknown> {
  switch (r.name) {
    case "stats": return { ...player?.stats, cached: player?.cached ?? 0, reverse: player?.reverseStats() ?? [] };
    case "position": return { frame: player?.frame ?? 0, playing: player?.isPlaying ?? false, ticks: player?.position() ?? 0 };
    case "frames": return [...handles.values()].map((h) => h.stats());
    case "strip": return strips.stats();
    case "proxy": return proxies.status();
    case "memory": if (r.shed) shedMemory(r.shed, "rpc"); return { ...memoryStats(), decoderStalls: stalls, frames: player?.cached ?? 0, frameBytes: player?.cachedBytes ?? 0, workerThumbs: thumbs.size, openFeeds: player?.openFeeds ?? 0, caps: memoryCaps() };
    case "gpu": return { info: gpu?.info, alloc: gpu?.allocStats(), canvas: backing, upload, uploadState };
    case "probe": return probe(r.x, r.y);
    case "pixel": { const d = await presented(); return probe2(d, r.u, r.v); }
    case "shot": { const d = await settledShot(); return { width: d.width, height: d.height, data: d.data }; }
    case "bench": return bench(r.width, r.height, r.frames);
    case "parity": return parity(r.frame);
    case "poster": return poster();
    case "first-frame": return firstFrame();
    case "scope": return scopeFrame();
    case "lut-check": {
      try {
        const info = gpu?.setLut(r.key, { cube: r.text });
        if (!info) return { ok: false, error: "no preview" };
        return { ok: true, dims: info.dims, size: info.size };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
    case "lut-remove": gpu?.removeLut(r.key); redrawPaused(); return null;
    case "decode-pace": player?.setDecodePace(r.ms); return null;
    case "upload-path": upload = { path: r.path, ms: upload?.ms ?? {}, source: "default" }; return null;
    case "fail-gpu": failNextPresent = true; redrawPaused(); return null;
  }
}

const POSTER_W = 320, POSTER_H = 180, POSTER_MAX = 15_000;
/**
 * The project card's poster: the frame on the canvas right now (re-presented once, in the same task as the capture), fitted into 320x180 and
 * encoded as JPEG (quality 0.7, lowered until it is under 15 KB). `null` for an all-black picture (an empty spot of the timeline: the card keeps its
 * old poster or its placeholder) or when no frame arrives within a second. Runs in this Worker, never on the UI thread.
 */
async function poster(): Promise<Blob | null> {
  if (!player || !canvas) return null;
  const bmp = await new Promise<ImageBitmap | null>((resolve) => {
    const timer = setTimeout(() => { pendingCapture = undefined; resolve(null); }, 1000);
    pendingCapture = (p) => void p.then((b) => { clearTimeout(timer); resolve(b); }, () => { clearTimeout(timer); resolve(null); });
    if (player && !player.isPlaying) player.seek(player.frame);
  });
  if (!bmp) return null;
  try {
    const c = new OffscreenCanvas(POSTER_W, POSTER_H);
    const g = c.getContext("2d", { willReadFrequently: true })!;
    g.fillStyle = "#0b0b0d";
    g.fillRect(0, 0, POSTER_W, POSTER_H);
    const k = Math.min(POSTER_W / bmp.width, POSTER_H / bmp.height);
    const w = bmp.width * k, h = bmp.height * k;
    g.imageSmoothingQuality = "high";
    g.drawImage(bmp, (POSTER_W - w) / 2, (POSTER_H - h) / 2, w, h);
    const d = g.getImageData(0, 0, POSTER_W, POSTER_H).data;
    let lit = false;
    for (let i = 0; i < d.length; i += 64) if (d[i]! > 24 || d[i + 1]! > 24 || d[i + 2]! > 24) { lit = true; break; }
    if (!lit) return null;
    for (const quality of [0.7, 0.55, 0.4, 0.28]) {
      const blob = await c.convertToBlob({ type: "image/jpeg", quality });
      if (blob.size <= POSTER_MAX) return blob;
    }
    return null;
  } finally {
    bmp.close();
  }
}

/**
 * The first frame of the project (frame 0) for the export sheet: seeks there, takes the presented frame, puts the playhead back. Not while playing.
 * Kept at the project's own shape (the sheet's frame has that shape), at most 480 wide. `null` when black or when nothing arrives within a second.
 */
async function firstFrame(): Promise<Blob | null> {
  if (!player || !canvas || player.isPlaying) return null;
  const back = player.frame;
  const bmp = await new Promise<ImageBitmap | null>((resolve) => {
    const timer = setTimeout(() => { pendingCapture = undefined; resolve(null); }, 1000);
    pendingCapture = (p) => void p.then((b) => { clearTimeout(timer); resolve(b); }, () => { clearTimeout(timer); resolve(null); });
    player?.seek(0);
  });
  if (back !== 0 && player && !player.isPlaying) player.seek(back);
  if (!bmp) return null;
  try {
    const k = Math.min(1, 480 / bmp.width);
    const w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
    const c = new OffscreenCanvas(w, h);
    const g = c.getContext("2d", { willReadFrequently: true })!;
    g.imageSmoothingQuality = "high";
    g.drawImage(bmp, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h).data;
    let lit = false;
    for (let i = 0; i < d.length; i += 64) if (d[i]! > 24 || d[i + 1]! > 24 || d[i + 2]! > 24) { lit = true; break; }
    return lit ? await c.convertToBlob({ type: "image/jpeg", quality: 0.72 }) : null;
  } finally {
    bmp.close();
  }
}

/** Long side of the picture the scopes are made from: 256 columns is a readable waveform and ~37k pixels a frame (docs/features/scopes.md). */
const SCOPE_LONG = 256;
let scopeCanvas: OffscreenCanvas | undefined;
let scopeWave: Uint8ClampedArray<ArrayBuffer> | undefined;
let scopeVec: Uint8ClampedArray<ArrayBuffer> | undefined;
let scopeParade: Uint8ClampedArray<ArrayBuffer> | undefined;

/**
 * The scopes of the frame the preview presents (T2-05): the presented canvas is copied once (`createImageBitmap`, taken right after the present),
 * shrunk to `SCOPE_LONG` on a reused 2D canvas, and the maths and the two trace images are made here, never on the UI thread. Answers `null` when no
 * frame is presented within a second. Only asked while the scopes panel is open: nothing runs otherwise.
 */
async function scopeFrame(): Promise<ScopeFrame | null> {
  if (!player || !canvas) return null;
  const t0 = performance.now();
  const bmp = await new Promise<ImageBitmap | null>((resolve) => {
    const timer = setTimeout(() => { pendingCapture = undefined; resolve(null); }, 1000);
    pendingCapture = (p) => void p.then((b) => { clearTimeout(timer); resolve(b); }, () => { clearTimeout(timer); resolve(null); });
    if (player && !player.isPlaying) player.seek(player.frame);
  });
  if (!bmp) return null;
  try {
    const k = Math.min(1, SCOPE_LONG / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
    if (!scopeCanvas || scopeCanvas.width !== w || scopeCanvas.height !== h) scopeCanvas = new OffscreenCanvas(w, h);
    const g = scopeCanvas.getContext("2d", { willReadFrequently: true })!;
    g.clearRect(0, 0, w, h);
    g.imageSmoothingQuality = "medium";
    g.drawImage(bmp, 0, 0, w, h);
    const px = g.getImageData(0, 0, w, h).data;
    const d = computeScopes(px, w, h);
    if (!scopeWave || scopeWave.length !== w * LEVELS * 4) scopeWave = new Uint8ClampedArray(w * LEVELS * 4);
    if (!scopeVec) scopeVec = new Uint8ClampedArray(VEC * VEC * 4);
    renderDensity(d.waveform, w, LEVELS, scopeWave);
    renderDensity(d.vector, VEC, VEC, scopeVec, vectorTint);
    if (!scopeParade || scopeParade.length !== 3 * w * LEVELS * 4) scopeParade = new Uint8ClampedArray(3 * w * LEVELS * 4);
    renderDensity(d.parade, 3 * w, LEVELS, scopeParade, paradeTint(3 * w));
    return {
      source: { width: bmp.width, height: bmp.height },
      waveform: { width: w, height: LEVELS, rgba: scopeWave },
      vector: { width: VEC, height: VEC, rgba: scopeVec },
      parade: { width: 3 * w, height: LEVELS, rgba: scopeParade },
      hist: d.hist, stats: d.stats, ms: performance.now() - t0,
    };
  } finally {
    bmp.close();
  }
}

/**
 * Compositor frame time (test and measurement only): three full-size RGBA layers (upload included, as for decoded CPU frames) composited at
 * `width` x `height`, handed to an encoder-style consumer two ways (the export capture modes). Headless runs use a software rasteriser: not a device number.
 */
async function bench(width: number, height: number, frames: number): Promise<unknown> {
  const px = new Uint8Array(width * height * 4);
  for (let i = 0; i < px.length; i += 4) { px[i] = i % 251; px[i + 1] = (i >> 8) % 241; px[i + 2] = 128; px[i + 3] = 255; }
  const layers: GpuLayer[] = [0, 1, 2].map((i) => ({ source: { rgba: px }, width, height, rotation: 0, center: [width / 2 + i * 20, height / 2], scale: [1 - i * 0.2, 1 - i * 0.2], angle: i * 0.1, opacity: i === 0 ? 1 : 0.6 }));
  const seq = { width, height };
  const out: Record<string, unknown> = { width, height, frames, backend: gpu?.info.backend };
  for (const mode of ["readback", "canvas"] as const) {
    const c = new OffscreenCanvas(width, height);
    const r = await openRenderer(c, gpu!.info.backend);
    r.resize(width, height);
    const t: number[] = [];
    try {
      for (let i = -3; i < frames; i++) {
        const t0 = performance.now();
        const vf = await renderExportFrame(r, c, mode, layers, seq, { timestamp: i * 33333, duration: 33333 });
        vf.close();
        if (i >= 0) t.push(performance.now() - t0);
      }
    } finally {
      r.dispose();
    }
    t.sort((a, b) => a - b);
    out[mode] = { p50: t[t.length >> 1], p95: t[Math.floor(t.length * 0.95)], mean: t.reduce((a, b) => a + b, 0) / t.length };
  }
  return out;
}

/** Random-access decode that waits out the player's own scrub requests (the handle keeps only the latest request: the older one is cancelled). Test only. */
async function still(h: MediaHandle, index: number) {
  for (let i = 0; ; i++) {
    try {
      return await h.videoFrame(index);
    } catch (e) {
      if (i > 20 || (e as { kind?: string }).kind !== "cancelled") throw e;
      await new Promise((r) => setTimeout(r, 25));
    }
  }
}

/** Pixels of the presented canvas (test only): the composited frame as the user sees it. */
async function capture(): Promise<ImageData> {
  const bmp = await createImageBitmap(canvas!);
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.drawImage(bmp, 0, 0);
  bmp.close();
  return g.getImageData(0, 0, c.width, c.height);
}

let pendingCapture: ((bmp: Promise<ImageBitmap>) => void) | undefined;

/** What the preview presents (test only): the player draws the current frame again and the canvas is read the moment it is presented. */
async function presented(): Promise<ImageData> {
  // Bounded: a probe runs on the message chain, so one whose draw never presents (a failed decode, a draw superseded and dropped) would hold up every
  // message behind it (media, config, the next probe) for good. After 2 s it gives up with an error and the caller asks again.
  const bmp = await new Promise<ImageBitmap>((resolve, reject) => {
    const timer = setTimeout(() => { pendingCapture = undefined; reject(new Error("the preview presented no frame within 2 s")); }, 2000);
    pendingCapture = (p) => void p.then((b) => { clearTimeout(timer); resolve(b); }, (e) => { clearTimeout(timer); reject(e); });
    if (player && !player.isPlaying) player.seek(player.frame);
  });
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.drawImage(bmp, 0, 0);
  bmp.close();
  return g.getImageData(0, 0, c.width, c.height);
}

let settled: { last?: Promise<ImageBitmap> } | undefined;

/**
 * The picture the preview settles on (test only): the player draws the current frame again (stand-ins first where an exact frame is not cached, as when
 * two layers read one media), and the canvas is read after the LAST present of that draw, the exact frame, which `scrubMs` reports done.
 */
async function settledShot(): Promise<ImageData> {
  if (!player) throw new Error("open a project first");
  const n = player.stats.scrubMs.length;
  const mine: { last?: Promise<ImageBitmap> } = {};
  settled = mine;
  try {
    player.seek(player.frame);
    const until = performance.now() + 10_000;
    while (player.stats.scrubMs.length <= n && performance.now() < until) await new Promise((r) => setTimeout(r, 20));
    await new Promise((r) => setTimeout(r, 50)); // the exact present is the last one: let it land
    const bmp = await mine.last;
    if (!bmp) throw new Error("the preview presented no frame");
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const g = c.getContext("2d", { willReadFrequently: true })!;
    g.drawImage(bmp, 0, 0);
    bmp.close();
    return g.getImageData(0, 0, c.width, c.height);
  } finally {
    if (settled === mine) settled = undefined;
  }
}

/** Pixel of what the preview presents (test only). */
function probe2(d: ImageData, u: number, v: number): number[] {
  const x = Math.min(d.width - 1, Math.max(0, Math.round(u * (d.width - 1))));
  const y = Math.min(d.height - 1, Math.max(0, Math.round(v * (d.height - 1))));
  const i = (y * d.width + x) * 4;
  return [d.data[i]!, d.data[i + 1]!, d.data[i + 2]!];
}

async function probe(x: number, y: number): Promise<number[]> {
  const d = await presented();
  const i = (Math.min(d.height - 1, y) * d.width + Math.min(d.width - 1, x)) * 4;
  return [d.data[i]!, d.data[i + 1]!, d.data[i + 2]!];
}

/**
 * Preview path vs export path on one project frame (test only): the same layers go through `present` (canvas, what the user sees) and through
 * `renderExportFrame` in both modes (readback bytes, canvas snapshot, what the encoder gets). Returns the largest per-channel differences.
 */
async function parity(frame: number): Promise<unknown> {
  if (!ev || !cfg || !gpu || !canvas) throw new Error("open a project first");
  const a = cfg;
  const desc = ev.evaluate(a.sequence, frameStartTicks(frame, a.rate), 0);
  const held: { release(): void }[] = [];
  try {
    const layers: GpuLayer[] = [];
    const exportLayers: GpuLayer[] = [];
    // Titles: the preview's painter vs the exporters' own (`createTextLayers`, fonts loaded before the first frame), at this canvas size.
    await painterReady;
    const exportTexts = createTextLayers(JSON.parse(projectJson) as Parameters<typeof createTextLayers>[0], FONTS);
    for (const c of texts.values()) await painter?.ready(c);
    for (const l of desc.layers) {
      if (l.text) {
        const p = textLayer(l);
        const x = await exportTexts.layer(l, a.size, { width: canvas.width });
        if (p) layers.push(p);
        if (x) exportLayers.push(x);
        continue;
      }
      const synthetic = syntheticLayerOf(l, a.size);
      if (synthetic) { layers.push(synthetic); exportLayers.push(synthetic); continue; }
      const h = handles.get(l.media);
      if (!h?.info.video) continue;
      const f = await still(h, h.frameIndexAt(l.source_time));
      held.push(f);
      const g = layerOf(l, { source: f.kind === "gpu" ? f.frame : { rgba: f.rgba }, width: f.width, height: f.height, rotation: h.info.video.rotation, display: uprightSize(h.info.video) }, a.size);
      layers.push(g);
      exportLayers.push(g);
    }
    exportTexts.dispose();
    const times = { timestamp: 0, duration: 1 };
    gpu.present(layers, a.size, desc.background);
    const shown = (await capture()).data;
    // The exporter has its own compositor on its own canvas (a worker of its own in the app); a renderer that has presented cannot read back on
    // WebGPU in Chromium, so each export mode gets a fresh one here too.
    const read = async (mode: "readback" | "canvas"): Promise<Uint8Array> => {
      const c = new OffscreenCanvas(canvas!.width, canvas!.height);
      const r = await openRenderer(c, gpu!.info.backend);
      try {
        r.resize(c.width, c.height);
        const vf = await renderExportFrame(r, c, mode, exportLayers, a.size, times, desc.background);
        const out = new Uint8Array(vf.allocationSize({ format: "RGBA" }));
        await vf.copyTo(out, { format: "RGBA" });
        vf.close();
        return out;
      } finally {
        r.dispose();
      }
    };
    const exported = await read("readback");
    const snapshot = await read("canvas");
    const maxDiff = (p: ArrayLike<number>, q: ArrayLike<number>): number => {
      let m = 0;
      for (let i = 0; i < p.length; i++) if (i % 4 !== 3) m = Math.max(m, Math.abs(p[i]! - q[i]!));
      return m;
    };
    const titles = desc.layers.filter((l) => l.text).length;
    return { width: canvas.width, height: canvas.height, layers: layers.length, texts: titles, bench: titles ? await textBench(desc, a.size) : undefined, previewVsReadback: maxDiff(shown, exported), previewVsCanvasCapture: maxDiff(shown, snapshot), lit: shown.some((v, i) => i % 4 !== 3 && v > 16) };
  } finally {
    for (const h of held) h.release();
  }
}

/**
 * The cost of this frame's titles at the sequence size (test only, with `parity`): drawing them once (a fresh painter, fonts already loaded:
 * shaping + raster), and one composite + readback per frame with only the titles vs with nothing (the steady state: the bitmaps are cached).
 */
async function textBench(desc: FrameDescription, size: { width: number; height: number }): Promise<unknown> {
  const fresh = await openTextPainter(FONTS);
  const list = desc.layers.filter((l) => l.text);
  for (const l of list) { const c = texts.get(l.clip); if (c) await fresh.ready(c); }
  let t = performance.now();
  const layers: GpuLayer[] = [];
  for (const l of list) { const c = texts.get(l.clip); const r = c && fresh.draw(c, size, 1); if (r) layers.push(textLayerOf(l, r, size)); }
  const rasterMs = performance.now() - t;
  const c = new OffscreenCanvas(size.width, size.height);
  const r = await openRenderer(c, gpu!.info.backend);
  const N = 60;
  let uploads = 0;
  const run = async (ls: GpuLayer[]): Promise<number> => {
    await r.readback(ls, size, size); // warm: textures and targets exist (and the titles are uploaded) before timing
    const u0 = r.uploads();
    const t0 = performance.now();
    for (let i = 0; i < N; i++) await r.readback(ls, size, size);
    const ms = (performance.now() - t0) / N;
    uploads = r.uploads() - u0;
    return ms;
  };
  try {
    r.resize(size.width, size.height);
    const none = await run([]);
    const withText = await run(layers);
    const titleUploads = uploads;
    // The same with a full-frame picture under the titles (the usual case: a 1080p frame resident in its slot, like an imported video frame).
    const pic: GpuLayer = { source: { rgba: new Uint8Array(size.width * size.height * 4).fill(128), key: 2 ** 52 }, width: size.width, height: size.height, rotation: 0, center: [size.width / 2, size.height / 2], scale: [1, 1], angle: 0, opacity: 1 };
    const picture = await run([pic]);
    const pictureWithText = await run([pic, ...layers]);
    t = performance.now();
    for (let i = 0; i < N; i++) for (const l of list) { const c2 = texts.get(l.clip); if (c2) fresh.draw(c2, size, 1); }
    const cachedMs = (performance.now() - t) / N;
    return { size: `${size.width}x${size.height}`, titles: layers.length, bitmaps: layers.map((l) => `${l.width}x${l.height}`), rasterMs, cachedLookupMs: cachedMs, frameMsNoText: none, frameMsWithText: withText, frameMsPicture: picture, frameMsPictureWithText: pictureWithText, uploadsWhileTimed: titleUploads + uploads, frames: N };
  } finally {
    r.dispose();
    fresh.dispose();
  }
}

scope.addEventListener("message", (e) => {
  const m = e.data;
  // A reply answers a request this worker is already waiting on (upload path, audio resume, native call): resolve it at once. Queued behind
  // the chain it could deadlock: an rpc that waits for a present (probe) holds the chain while the draw it waits for needs this reply.
  if (m.type === "reply") {
    pending.get(m.id)?.(m.value);
    pending.delete(m.id);
    return;
  }
  chain = chain.then(() => handle(m)).catch((err) => { if (isFatalGpuError(err)) gpuLost(err); else post({ type: "error", message: err instanceof Error ? err.message : String(err) }); });
});
let chain: Promise<void> = Promise.resolve();

async function handle(m: ToPreview): Promise<void> {
  switch (m.type) {
    case "init":
      try {
        canvas = m.canvas;
        mediaApi = await openMediaApi();
        try {
          gpu = await openRenderer(m.canvas, m.prefer);
        } catch (err) {
          // Fail soft: a WebGPU renderer that cannot be set up falls back to WebGL2 rather than leaving the preview dead.
          if (m.prefer === "webgl2") throw err;
          gpu = await openRenderer(m.canvas, "webgl2");
        }
        backing = { width: m.canvas.width, height: m.canvas.height };
        post({ type: "ready", info: gpu.info });
      } catch (err) {
        post({ type: "fail", message: err instanceof Error ? err.message : String(err) });
      }
      return;
    case "config":
      if (!gpu) return;
      await configure(m);
      return;
    case "media":
      await addMedia(m.id, m.file, m.fp);
      return;
    case "media-native":
      await addMedia(m.id, { path: m.path }, m.fp, m.size);
      return;
    case "unmedia":
      removeMedia(m.id);
      return;
    case "proxy-config":
      proxies.configure(m.modes, m.capBytes);
      return;
    case "transparent-preview":
      gpu?.setTransparentPreview(m.on);
      player?.reconfigure({}); // redraw the paused frame
      break;
    case "quality":
      if (m.full !== quality.full || m.ladder !== quality.ladder) {
        const ladderChanged = m.ladder !== quality.ladder;
        quality = { full: m.full, ladder: m.ladder };
        if (ladderChanged && player && cfg) { player.dispose(); player = undefined; startPlayer(cfg); }
        else player?.reconfigure({}); // redraw the paused frame from the other source
      }
      break;
    case "memory":
      if (m.tier) setMemoryTier(m.tier);
      if (m.shed) shedMemory(m.shed, "page");
      return;
    case "proxy-clear":
      void proxies.clear();
      return;
    case "proxy-retry":
      proxies.retry(m.id);
      return;
    case "strip-config":
      strips.setCap(m.capBytes);
      strips.setEnabled(m.enabled);
      return;
    case "thumb":
      thumbs.add(m.media, m.seconds, m.bitmap, m.bitmap.width, m.bitmap.height);
      return;
    case "resize":
      if (!gpu || gpuDown) return;
      backing = { width: Math.max(1, Math.round(m.width)), height: Math.max(1, Math.round(m.height)) };
      gpu.resize(backing.width, backing.height);
      if (player && !player.isPlaying) player.seek(player.frame);
      return;
    case "cmd": {
      const p = player;
      if (!p) return;
      const c = m.cmd;
      if (c.name === "seek") p.seek(c.frame);
      else if (c.name === "step") p.step(c.delta);
      else if (c.name === "toggle") p.toggle();
      else if (c.name === "key") p.key(c.key);
      else if (c.name === "play") void p.play(c.rate);
      else p.pause();
      return;
    }
    case "clock":
      anchor = { audio: m.audio, epoch: m.epoch };
      return;
    case "reply": // handled in the message listener, outside the chain
      return;
    case "rpc":
      try {
        post({ type: "reply", id: m.id, value: await rpc(m.rpc) });
      } catch (err) {
        noteError(err);
        post({ type: "reply", id: m.id, value: { error: err instanceof Error ? err.message : String(err) } });
      }
      return;
    case "dispose":
      player?.dispose();
      player = undefined;
      strips.dispose();
      proxies.dispose();
      for (const h of handles.values()) void h.close();
      handles = new Map();
      ev?.free();
      ev = undefined;
      gpu?.dispose();
      gpu = undefined;
      return;
  }
}
