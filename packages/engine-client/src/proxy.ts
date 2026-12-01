/**
 * Proxies (ADR 0016, docs/features/proxies.md): a lighter editing copy of heavy media, made in the background, read by the preview only.
 * The job logic (policy, shape, resume rule, state machine) is Rust (`app_media::proxy`), reached through `ProxyPlanner` on every platform.
 * `createProxyHandle` turns finished segments into a `MediaHandle` for the player; export never sees it (it opens the originals itself).
 */
import { BufferTarget, CanvasSource, EncodedPacket, EncodedVideoPacketSource, Mp4OutputFormat, Output, canEncodeVideo } from "mediabunny";
import { MediaDecodeError } from "./decode/errors";
import type { DecodedFrame, FrameStream, MediaHandle } from "./types";

export type ProxyMode = "auto" | "on" | "off";
export type ProxyTier = "low" | "mid" | "high";

export interface ProxyInput {
  width: number;
  height: number;
  fpsNum: number;
  fpsDen: number;
  frames: number;
  /** Source video bitrate (bits/s), 0 = unknown. */
  bitrate?: number;
  /** Estimated or measured seek p95 (ms) of the original on this device. */
  seekP95Ms?: number | null;
  tier?: ProxyTier;
  memoryGb?: number | null;
  mode?: ProxyMode;
  /** Content fingerprint of the media (the cache key: the same file in another project reuses the proxy). */
  fingerprint: string;
}

export interface ProxyShape {
  width: number;
  height: number;
  fpsNum: number;
  fpsDen: number;
  gop: number;
  segFrames: number;
  segments: number;
  frames: number;
  bitrate: number;
}

export type ProxyReason = "none" | "off" | "forced" | "resolution" | "decode-cost" | "fast-enough";

export interface ProxyPlan {
  build: boolean;
  reason: ProxyReason;
  shape: ProxyShape;
  /** Storage key prefix; segment `n` is `<key>/<n>`, the manifest `<key>/m`. */
  key: string;
}

export type ProxyJobState =
  | { kind: "idle" }
  | { kind: "queued" }
  | { kind: "building"; segment: number }
  | { kind: "waiting"; segment: number }
  | { kind: "ready" }
  | { kind: "failed"; reason: string }
  | { kind: "cancelled" };

export type ProxyEvent =
  | { kind: "queue" }
  | { kind: "begin" }
  | { kind: "yield" }
  | { kind: "done"; segment: number }
  | { kind: "evicted"; segment: number }
  | { kind: "interrupted" }
  | { kind: "cancel" }
  | { kind: "fail" };

/** A proxy build; stored as the manifest (`done` = finished segments). */
export interface ProxyJob {
  v: number;
  segments: number;
  segFrames: number;
  frames: number;
  done: number[];
  state: ProxyJobState;
  /** The segment the playhead is in: the build goes on from there (then wraps to the start). Absent = front to back. */
  focus?: number;
}

export interface ProxyResumed {
  job: ProxyJob;
  /** Segment files to delete (cut short, unlisted, or of another shape). */
  drop: number[];
}

/** The Rust job logic, the same on the web (wasm) and on desktop (Tauri commands). */
export interface ProxyPlanner {
  plan(input: ProxyInput): Promise<ProxyPlan>;
  /** `manifest` = the stored manifest text ("" = none), `files` = segment numbers whose files exist. */
  resume(shape: ProxyShape, manifest: string, files: readonly number[]): Promise<ProxyResumed>;
  /** Rejects on an invalid transition (a host bug), leaving `job` unchanged. */
  step(job: ProxyJob, event: ProxyEvent): Promise<ProxyJob>;
}

/** The wasm exports behind the planner (`crates/wasm/src/media.rs`). */
export interface WasmProxyFns {
  proxy_plan(input: string): string;
  proxy_resume(shape: string, manifest: string, files: Uint32Array): string;
  proxy_step(job: string, event: string): string;
}

export function wasmProxyPlanner(w: WasmProxyFns): ProxyPlanner {
  return {
    plan: async (input) => JSON.parse(w.proxy_plan(JSON.stringify(input))) as ProxyPlan,
    resume: async (shape, manifest, files) => JSON.parse(w.proxy_resume(JSON.stringify(shape), manifest, Uint32Array.from(files))) as ProxyResumed,
    step: async (job, event) => JSON.parse(w.proxy_step(JSON.stringify(job), JSON.stringify(event))) as ProxyJob,
  };
}

type Invoke = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

/** Desktop: the same Rust code through the shell's `proxy_plan` / `proxy_resume` / `proxy_step` commands. */
export function tauriProxyPlanner(invoke: Invoke): ProxyPlanner {
  return {
    plan: async (input) => JSON.parse(await invoke<string>("proxy_plan", { input: JSON.stringify(input) })) as ProxyPlan,
    resume: async (shape, manifest, files) => JSON.parse(await invoke<string>("proxy_resume", { shape: JSON.stringify(shape), manifest, files: [...files] })) as ProxyResumed,
    step: async (job, event) => JSON.parse(await invoke<string>("proxy_step", { job: JSON.stringify(job), event: JSON.stringify(event) })) as ProxyJob,
  };
}

// ---- reading a proxy ----------------------------------------------------------------------------------------------

/** Where a proxy's finished segments are. Segment `s` holds source frames `s * segFrames ..` (same indices as the original). */
export interface ProxySegments {
  readonly segFrames: number;
  readonly frames: number;
  /** True when segment `s` is finished (it can be opened). */
  has(s: number): boolean;
  /** Opens segment `s` as a media file (an MP4 of `segFrames` frames, timestamps from 0). */
  open(s: number): Promise<MediaHandle>;
  /** Called when a finished segment could not be opened (evicted, unreadable): the reader falls back to the original for it. */
  lost?(s: number): void;
}

export interface ProxyHandle extends MediaHandle {
  /** Always `"proxy"`: the player reports where its pictures come from. */
  readonly source: "proxy";
  /** Frames served from the proxy and from the original (segment missing). */
  served(): { proxy: number; original: number };
}

/** Segment handles kept open for random access (a scrub moves between neighbours). */
const KEEP_OPEN = 3;

/**
 * A `MediaHandle` that decodes pictures from the proxy's segments and everything else (info, timing, audio, GOP) from the original.
 * Frame indices are the original's; a segment that is missing or fails falls back to the original. The original stays owned by the caller.
 */
export function createProxyHandle(original: MediaHandle, segs: ProxySegments): ProxyHandle {
  const open = new Map<number, Promise<MediaHandle>>(); // insertion order = least recently used first
  let latest = 0;
  let received = 0;
  let closed = 0;
  let fromProxy = 0;
  let fromOriginal = 0;
  let disposed = false;
  const offsetTicks = (s: number): number => {
    const fps = original.info.video?.fps;
    const rate = fps && fps.num > 0 && fps.den > 0 ? fps.num / fps.den : 30;
    return Math.round(((s * segs.segFrames) / rate) * 705_600_000);
  };

  const segment = (s: number): Promise<MediaHandle> => {
    let p = open.get(s);
    if (p) { open.delete(s); open.set(s, p); return p; }
    p = segs.open(s);
    open.set(s, p);
    p.catch(() => { if (open.get(s) === p) open.delete(s); }); // the caller reports the loss once
    while (open.size > KEEP_OPEN) {
      const [k, old] = open.entries().next().value as [number, Promise<MediaHandle>];
      open.delete(k);
      void old.then((h) => h.close(), () => undefined);
    }
    return p;
  };

  /** Re-tags a segment frame with the original's index and counts its release. */
  const wrap = (f: DecodedFrame, s: number): DecodedFrame => {
    received++;
    let done = false;
    const release = () => { if (!done) { done = true; closed++; f.release(); } };
    return { ...f, index: f.index + s * segs.segFrames, ptsTicks: f.ptsTicks + offsetTicks(s), release } as DecodedFrame;
  };

  const handle: ProxyHandle = {
    source: "proxy",
    get info() { return original.info; },
    get frameKind() { return original.frameKind; },
    get audioRate() { return original.audioRate; },
    frameIndexAt: (ticks) => original.frameIndexAt(ticks),
    gop: original.gop ? () => original.gop!() : undefined,
    audio: (start, count) => original.audio(start, count),
    served: () => ({ proxy: fromProxy, original: fromOriginal }),

    async videoFrame(index) {
      const my = ++latest;
      const s = Math.floor(index / segs.segFrames);
      if (disposed || !segs.has(s)) { fromOriginal++; return original.videoFrame(index); }
      let f: DecodedFrame;
      try {
        const h = await segment(s);
        if (my !== latest) throw new MediaDecodeError("cancelled", "cancelled");
        f = await h.videoFrame(index - s * segs.segFrames);
      } catch (e) {
        if (e instanceof MediaDecodeError && e.kind === "cancelled") throw e;
        if (my !== latest) throw new MediaDecodeError("cancelled", "cancelled");
        segs.lost?.(s);
        fromOriginal++;
        return original.videoFrame(index);
      }
      if (my !== latest) { f.release(); throw new MediaDecodeError("cancelled", "cancelled"); }
      fromProxy++;
      return wrap(f, s);
    },

    stream(startIndex, maxBuffered = 3): FrameStream {
      let next = Math.max(0, startIndex);
      let cur: { inner: FrameStream; seg: number; own?: MediaHandle; end: number } | undefined;
      let ended = false;
      let gone = false;
      const close = () => { cur?.inner.close(); void cur?.own?.close(); cur = undefined; };
      const start = async (): Promise<void> => {
        const s = Math.floor(next / segs.segFrames);
        const end = Math.min(segs.frames, (s + 1) * segs.segFrames);
        if (segs.has(s)) {
          try {
            const own = await segs.open(s); // its own decoder: never disturbed by scrubbing
            if (gone) { void own.close(); return; }
            cur = { inner: own.stream(next - s * segs.segFrames, maxBuffered), seg: s, own, end };
            return;
          } catch { segs.lost?.(s); }
        }
        cur = { inner: original.stream(next, maxBuffered), seg: -1, end }; // missing segment: the original until the next boundary
      };
      return {
        async next() {
          while (!gone && !ended) {
            if (next >= segs.frames) { ended = true; break; }
            if (!cur) await start();
            if (!cur || gone) break;
            const f = await cur.inner.next();
            if (!f) {
              // The run ended: the original's end is the media's end; a segment that ended early skips to its boundary (never loops).
              const { seg, end } = cur;
              close();
              if (seg < 0 || next >= end) ended = seg < 0 || next >= segs.frames;
              if (next < end) next = end;
              continue;
            }
            const out = cur.seg >= 0 ? wrap(f, cur.seg) : f;
            if (cur.seg < 0) fromOriginal++; else fromProxy++;
            next = out.index + 1;
            if (next >= cur.end) close();
            return out;
          }
          return null;
        },
        buffered: () => cur?.inner.buffered() ?? 0,
        close: () => { gone = true; close(); },
      };
    },

    stats() {
      const o = original.stats();
      return { received: received + o.received, closed: closed + o.closed, open: received - closed + o.open };
    },

    async close() {
      disposed = true;
      const all = [...open.values()];
      open.clear();
      await Promise.all(all.map((p) => p.then((h) => h.close(), () => undefined)));
    },
  };
  return handle;
}

// ---- writing a proxy segment ----------------------------------------------------------------------------------------

/** True when this browser can encode the proxy (H.264 at the shape's size). No H.264 encoder = no proxy (ADR 0016: never another codec). */
export async function canEncodeProxy(shape: ProxyShape): Promise<boolean> {
  try {
    return await canEncodeVideo("avc", { width: shape.width, height: shape.height, bitrate: shape.bitrate });
  } catch {
    return false;
  }
}

export interface ProxySegmentWriter {
  /** Encodes what the canvas shows now as segment-local frame `k` (timestamps from 0, constant frame rate). Resolves when the encoder can take more. */
  add(k: number): Promise<void>;
  /** Flushes and returns the finished MP4 (fast start, video only). */
  finish(): Promise<Uint8Array>;
  cancel(): Promise<void>;
}

/**
 * One proxy segment as an independent MP4: H.264 from the platform encoder (WebCodecs through the container library), keyframe on the first
 * frame and every `shape.gop` frames, `shape.bitrate`, no audio. The caller draws each source frame, scaled, onto `canvas` and calls `add`.
 */
export async function createProxySegmentWriter(canvas: OffscreenCanvas, shape: ProxyShape): Promise<ProxySegmentWriter> {
  const fps = shape.fpsNum / Math.max(1, shape.fpsDen);
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target });
  const source = new CanvasSource(canvas, { codec: "avc", bitrate: shape.bitrate, keyFrameInterval: shape.gop / fps, latencyMode: "quality" });
  output.addVideoTrack(source, { frameRate: fps });
  await output.start();
  return {
    add: (k) => source.add(k / fps, 1 / fps, k % shape.gop === 0 ? { keyFrame: true } : undefined),
    async finish() {
      await output.finalize();
      const buf = target.buffer;
      if (!buf) throw new Error("proxy segment: no output");
      return new Uint8Array(buf);
    },
    cancel: () => output.cancel(),
  };
}

// ---- the fast path: the encoder scales the decoded frame itself (W1-1) ----------------------------------------------------------------------------

export interface ProxyFrameWriter {
  /** Encodes decoded frame `frame` (any size: the encoder scales it to the proxy size) as segment-local frame `k`. The caller keeps and releases `frame`. */
  add(frame: VideoFrame, k: number): Promise<void>;
  finish(): Promise<Uint8Array>;
  cancel(): Promise<void>;
}

let scales: Promise<boolean> | undefined;
/**
 * True when this browser's H.264 encoder takes a frame larger than its configured size and scales it (Chromium does, in YUV, about 5x cheaper than
 * drawing the frame onto a canvas first: docs/features/proxies.md "Build speed"). Checked once with a tiny frame; any error = false (canvas path).
 */
export function encoderScalesFrames(): Promise<boolean> {
  return (scales ??= (async () => {
    if (typeof VideoEncoder === "undefined" || typeof VideoFrame === "undefined") return false;
    try {
      let chunks = 0;
      let failed = false;
      const enc = new VideoEncoder({ output: () => { chunks++; }, error: () => { failed = true; } });
      enc.configure({ codec: "avc1.42001f", width: 64, height: 64, bitrate: 200_000, framerate: 30 });
      const data = new Uint8Array(128 * 128 * 3 / 2).fill(128);
      const f = new VideoFrame(data, { format: "I420", codedWidth: 128, codedHeight: 128, timestamp: 0 });
      enc.encode(f, { keyFrame: true });
      f.close();
      await enc.flush();
      enc.close();
      return !failed && chunks > 0;
    } catch {
      return false;
    }
  })());
}

/** H.264 profile/level string for the proxy size (Main, level from the macroblock count). */
const avcCodec = (w: number, h: number, fps: number): string => {
  const mbs = Math.ceil(w / 16) * Math.ceil(h / 16) * fps;
  const level = mbs <= 108_000 ? "1f" : mbs <= 216_000 ? "20" : mbs <= 245_760 ? "28" : mbs <= 522_240 ? "32" : "33";
  return `avc1.4d00${level}`;
};

/** One proxy segment from decoded frames: own `VideoEncoder` at the proxy size (the encoder scales), packets muxed into an independent MP4. */
export async function createProxyFrameWriter(shape: ProxyShape): Promise<ProxyFrameWriter> {
  const fps = shape.fpsNum / Math.max(1, shape.fpsDen);
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target });
  const source = new EncodedVideoPacketSource("avc");
  output.addVideoTrack(source, { frameRate: fps });
  await output.start();
  let failure: Error | undefined;
  let writing = Promise.resolve();
  const enc = new VideoEncoder({
    output: (chunk, meta) => { const p = EncodedPacket.fromEncodedChunk(chunk); writing = writing.then(() => source.add(p, meta)); },
    error: (e) => { failure = e instanceof Error ? e : new Error(String(e)); },
  });
  enc.configure({ codec: avcCodec(shape.width, shape.height, fps), width: shape.width, height: shape.height, bitrate: shape.bitrate, framerate: fps, latencyMode: "quality", avc: { format: "avc" } });
  const us = (k: number) => Math.round((k * 1e6) / fps);
  return {
    async add(frame, k) {
      if (failure) throw failure;
      const f = new VideoFrame(frame, { timestamp: us(k), duration: us(k + 1) - us(k) });
      try { enc.encode(f, { keyFrame: k % shape.gop === 0 }); } finally { f.close(); }
      while (enc.encodeQueueSize > 2 && !failure) await new Promise<void>((r) => enc.addEventListener("dequeue", () => r(), { once: true }));
    },
    async finish() {
      await enc.flush();
      if (failure) throw failure;
      enc.close();
      await writing;
      source.close();
      await output.finalize();
      const buf = target.buffer;
      if (!buf) throw new Error("proxy segment: no output");
      return new Uint8Array(buf);
    },
    async cancel() {
      try { if (enc.state !== "closed") enc.close(); } catch { /* closed */ }
      await output.cancel().catch(() => undefined);
    },
  };
}
