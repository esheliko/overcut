import type { ImageCodec } from "./export/image-env";
import { createEditing } from "./editing";
import { probeHost } from "./probe";
import { createExportApi, type WorkerLike } from "./export/job";
import { opfsJobStore } from "./export/job-store";
import { opfsStorage } from "./export/storage";
import { createWebMedia, type WasmMediaClass } from "./decode/media";
import type { Denoiser, FxProcessor, Stretcher } from "./audio-stretch";
import type { TextModule } from "./text";
import { attachFx, wrapRenderer, type GpuRenderer } from "./render";
import { wasmProxyPlanner, type ProxyPlanner } from "./proxy";
import { createSpeechApi, type SpeechWorkerLike } from "./speech-api";
import type { SpeechSteps } from "./speech";
import { newId } from "./project";
import { parseCapabilities, parseEngineInfo, parseOpenedProject, toProjectFileError, toSubtitleError, type CapcutImport, type Cue, type EffectManifest, type Engine, type FrameDescription, type MediaApi } from "./types";

/** Browser backend: loads the UI-thread WebAssembly build once (no GPU code: the compositing Workers load `@app/wasm-pkg-gpu` below). Run the engine inside a Web Worker when it starts doing real work (see docs). */
export async function createWasmEngine(opts: { spawnExportWorker: () => WorkerLike; spawnSpeechWorker: () => SpeechWorkerLike }): Promise<Engine> {
  const wasm = await import("@app/wasm-pkg");
  await wasm.default();
  let editor: InstanceType<typeof wasm.Editor> | undefined;
  const open = () => {
    if (!editor) throw new Error("no project is open");
    return editor;
  };
  const editing = createEditing({
    open: (projectJson) => {
      const next = new wasm.Editor(projectJson); // throws on an invalid project, keeping the old one
      editor?.free();
      editor = next;
    },
    apply: (opsJson, coalesce) => open().apply(opsJson, coalesce),
    undo: () => open().undo(),
    redo: () => open().redo(),
    setUndoLimit: (limit) => open().set_undo_limit(limit),
    project: () => open().project(),
    journal: () => open().journal(),
    evaluate: (sequence, ticks, audioSamples) => open().evaluate(sequence, ticks, audioSamples),
    snap: (sequence, paramsJson) => open().snap(sequence, paramsJson),
    takeLog: () => open().take_log(),
    checkpoint: () => open().checkpoint(),
    recover: (baseJson, checkpointJson, log) => {
      const next = wasm.Editor.recover(baseJson ?? undefined, checkpointJson ?? undefined, log); // throws, keeping the old editor
      editor?.free();
      editor = next;
      return next.recovery() ?? "{}";
    },
  });
  return {
    backend: "wasm",
    media: createWebMedia(wasm.MediaFile as unknown as WasmMediaClass),
    proxies: wasmProxyPlanner(wasm),
    info: async () => parseEngineInfo(wasm.engine_info()),
    openProject: async (bytes) => {
      try {
        return parseOpenedProject(wasm.project_open(bytes));
      } catch (e) {
        throw toProjectFileError(e);
      }
    },
    saveProject: async (project, previous) => {
      try {
        return wasm.project_save(JSON.stringify(project), previous ?? new Uint8Array());
      } catch (e) {
        throw toProjectFileError(e);
      }
    },
    fingerprintMedia: async (size, first, last) => {
      try {
        return wasm.media_fingerprint(size, first, last);
      } catch (e) {
        throw toProjectFileError(e);
      }
    },
    importCapcut: async (input) => {
      try {
        return JSON.parse(wasm.capcut_import(input, newId())) as CapcutImport;
      } catch (e) {
        throw toProjectFileError(e);
      }
    },
    speech: createSpeechApi("web", opts.spawnSpeechWorker),
    effects: { catalog: async () => JSON.parse(wasm.effects_catalog()) as EffectManifest[] },
    subtitles: {
      parse: async (text, fileName) => {
        try {
          return JSON.parse(wasm.subtitles_parse(text, fileName)) as Cue[];
        } catch (e) {
          throw toSubtitleError(e);
        }
      },
      write: async (cues, format) => wasm.subtitles_write(JSON.stringify(cues), format),
    },
    peaks: {
      begin: async (sampleRate, channels, resume) => {
        const job = new wasm.PeaksJob(sampleRate, channels, resume ?? new Uint8Array());
        const nextFrame = job.next_frame();
        let live = true;
        return {
          nextFrame,
          push: async (pcm) => job.push(pcm),
          snapshot: async () => job.snapshot(),
          finish: async () => {
            const out = job.finish();
            live = false;
            job.free();
            return out;
          },
          dispose: async () => {
            if (live) job.free();
            live = false;
          },
        };
      },
      open: async (file) => {
        const view = new wasm.PeaksView(file);
        const sampleRate = view.sample_rate(), frames = view.frames(), complete = view.complete();
        return { sampleRate, frames, complete, columns: async (a, b, n) => view.columns(a, b, n), close: async () => view.free() };
      },
    },
    editing,
    export: createExportApi({
      spawn: opts.spawnExportWorker,
      project: () => editing.project(),
      storage: opfsStorage,
      jobs: opfsJobStore,
    }),
    capabilities: async () => parseCapabilities(wasm.capabilities(await probeHost())),
  };
}

/**
 * For the export Worker (`export/worker-entry.ts`): loads the engine inside the worker and opens the project snapshot. Lives here because this file is the
 * only one allowed to import the wasm package (`npm run check:boundaries`). Must not reference the worker URL (that would make the worker bundle itself).
 */
/** Wraps the wasm `stretch_audio` / `stretch_audio_ramped` (planar in, planar out). */
const stretcherOf = (wasm: {
  stretch_audio(p: Float32Array, c: number, r: number, n: number, d: number): Float32Array;
  stretch_audio_ramped(p: Float32Array, c: number, r: number, n: number, d: number, ramp: string, duration: number): Float32Array;
}): Stretcher => (planar, rate, num, den, ramp) => {
  const len = planar[0]?.length ?? 0;
  const flat = new Float32Array(len * planar.length);
  planar.forEach((c, i) => flat.set(c, i * len));
  const out = ramp
    ? wasm.stretch_audio_ramped(flat, planar.length, rate, num, den, JSON.stringify(ramp.ramp), ramp.duration)
    : wasm.stretch_audio(flat, planar.length, rate, num, den);
  const n = planar.length ? out.length / planar.length : 0;
  return planar.map((_, i) => out.slice(i * n, (i + 1) * n));
};

/** Wraps the wasm `denoise_audio` (planar in, planar out, same length). */
const denoiserOf = (wasm: { denoise_audio(p: Float32Array, c: number, r: number, s: number): Float32Array }): Denoiser => (planar, rate, strength) => {
  const len = planar[0]?.length ?? 0;
  const flat = new Float32Array(len * planar.length);
  planar.forEach((c, i) => flat.set(c, i * len));
  const out = wasm.denoise_audio(flat, planar.length, rate, strength);
  return planar.map((_, i) => out.slice(i * len, (i + 1) * len));
};

/** Wraps the wasm `audio_fx` (planar in, planar out, same length; the presets as JSON). */
const fxOf = (wasm: { audio_fx(p: Float32Array, c: number, r: number, fx: string): Float32Array }): FxProcessor => (planar, rate, fx) => {
  const len = planar[0]?.length ?? 0;
  const flat = new Float32Array(len * planar.length);
  planar.forEach((c, i) => flat.set(c, i * len));
  const out = wasm.audio_fx(flat, planar.length, rate, JSON.stringify(fx));
  return planar.map((_, i) => out.slice(i * len, (i + 1) * len));
};

/** Sound presets (Rust EQ / dynamics in the wasm module; the desktop webview runs the same module, so PCM never crosses IPC). */
export async function openWasmFx(): Promise<FxProcessor> {
  const wasm = await import("@app/wasm-pkg-gpu");
  await wasm.default();
  return fxOf(wasm);
}

/** Noise reduction (Rust spectral gating in the wasm module; like the stretcher, the desktop webview runs the same module: PCM never crosses IPC). */
export async function openWasmDenoiser(): Promise<Denoiser> {
  const wasm = await import("@app/wasm-pkg-gpu");
  await wasm.default();
  return denoiserOf(wasm);
}

/** The pitch-keeping stretcher (Rust WSOLA in the wasm module; the desktop webview runs the same module, so PCM never crosses IPC). */
export async function openWasmStretcher(): Promise<Stretcher> {
  const wasm = await import("@app/wasm-pkg-gpu");
  await wasm.default();
  return stretcherOf(wasm);
}

/** The text engine's module (M3 T1-03, `text.ts`): the GPU package the compositing Workers already load. */
export async function openWasmTextModule(): Promise<TextModule> {
  const wasm = await import("@app/wasm-pkg-gpu");
  await wasm.default();
  return wasm;
}

export interface Evaluator {
  evaluate(sequence: string, ticks: number, samples: number): FrameDescription;
  stretch: Stretcher;
  denoise: Denoiser;
  fx: FxProcessor;
  media: MediaApi;
  free(): void;
}

export async function openWasmEvaluator(projectJson: string): Promise<Evaluator> {
  const wasm = await import("@app/wasm-pkg-gpu");
  await wasm.default();
  const editor = new wasm.Editor(projectJson);
  return {
    evaluate: (sequence, ticks, samples) => attachFx(JSON.parse(editor.evaluate(sequence, BigInt(ticks), samples)) as FrameDescription),
    stretch: stretcherOf(wasm),
    denoise: denoiserOf(wasm),
    fx: fxOf(wasm),
    media: createWebMedia(wasm.MediaFile as unknown as WasmMediaClass),
    free: () => editor.free(),
  };
}

/**
 * WebGPU is only trusted after it has done the two things the app depends on on a scratch canvas: import a WebCodecs `VideoFrame` into a layer and
 * read the composited frame back (browsers differ here, and a preview that silently shows black is worse than WebGL2). Runs only inside the probe
 * Worker (`webgpu-probe-entry.ts`): a browser that refuses the import (headless Chromium with a software adapter: "Failed to copy content from video
 * element") makes wgpu panic, which leaves this WebAssembly instance trapping on every later call.
 */
export async function webgpuSelfTest(): Promise<boolean> {
  if (typeof VideoFrame === "undefined" || typeof OffscreenCanvas === "undefined") return false;
  const wasm = await import("@app/wasm-pkg-gpu");
  await wasm.default();
  let r: GpuRenderer | undefined;
  let frame: VideoFrame | undefined;
  try {
    const probe = new OffscreenCanvas(8, 8);
    r = wrapRenderer(await wasm.GpuRenderer.create(probe, "webgpu"), probe);
    r.resize(8, 8);
    const src = new OffscreenCanvas(2, 2);
    const g = src.getContext("2d");
    if (!g) return false;
    g.fillStyle = "#ff0000";
    g.fillRect(0, 0, 2, 2);
    frame = new VideoFrame(src, { timestamp: 0 });
    const px = await r.readback([{ source: frame, width: 2, height: 2, rotation: 0, center: [4, 4], scale: [4, 4], angle: 0, opacity: 1 }], { width: 8, height: 8 }, { width: 8, height: 8 });
    const i = (4 * 8 + 4) * 4;
    return px[i]! > 200 && px[i + 1]! < 40 && px[i + 2]! < 40;
  } catch {
    return false;
  } finally {
    frame?.close();
    // A probe that failed mid-readback can leave the Rust object borrowed; freeing it then throws, and a throw from `finally` would replace the
    // "WebGPU does not work, use WebGL2" answer with an error that kills the preview and export (seen headless: "take ownership ... while it was borrowed").
    try { r?.dispose(); } catch { /* leaked probe, harmless */ }
  }
}

/** How long the self-test may take before WebGL2 is used instead (a panic inside an async wgpu call can leave its promise unsettled). */
const PROBE_TIMEOUT_MS = 15_000;
let probed: Promise<boolean> | null = null;

/**
 * {@link webgpuSelfTest} in a short-lived Worker, once per JavaScript realm. Anything that goes wrong there (a panic, an uncaught error, no answer)
 * means "use WebGL2"; the caller's own WebAssembly instance is never touched by the test.
 */
function webgpuWorks(): Promise<boolean> {
  if (typeof Worker === "undefined" || typeof VideoFrame === "undefined" || !("gpu" in navigator)) return Promise.resolve(false);
  probed ??= new Promise<boolean>((resolve) => {
    let w: Worker;
    try {
      w = new Worker(new URL("./webgpu-probe-entry.ts", import.meta.url), { type: "module", name: "webgpu-probe" });
    } catch {
      resolve(false);
      return;
    }
    const done = (ok: boolean): void => {
      clearTimeout(timer);
      w.terminate();
      resolve(ok);
    };
    const timer = setTimeout(() => done(false), PROBE_TIMEOUT_MS);
    w.onmessage = (e: MessageEvent) => done(e.data === true);
    w.onerror = (e) => {
      e.preventDefault();
      done(false);
    };
    w.onmessageerror = () => done(false);
  });
  return probed;
}

/**
 * The GPU compositor on `canvas` (an `OffscreenCanvas` in a Worker): `prefer` "auto" (WebGPU when its self-test passes, else WebGL2), "webgpu" or
 * "webgl2" (both forced, no test). Rejects with a plain message when no GPU backend can be set up.
 */
export async function openWasmRenderer(canvas: OffscreenCanvas, prefer: "auto" | "webgpu" | "webgl2" = "auto"): Promise<GpuRenderer> {
  const wasm = await import("@app/wasm-pkg-gpu");
  await wasm.default();
  const backend = prefer === "auto" ? ((await webgpuWorks()) ? "webgpu" : "webgl2") : prefer;
  return wrapRenderer(await wasm.GpuRenderer.create(canvas, backend), canvas);
}

/** The production decoder (`Engine.media`) on its own, for a Worker that decodes but does not own a project. */
/** Auto captions' step machine (`app_ai::stt`) for the captions Worker (M3 T1-02). */
/** Beat detection (`app_audio::beats`, M3 T3-03): mono samples at `rate` in, the tempo and the beats (seconds from the first sample) out. */
export async function openWasmBeatDetector(): Promise<(mono: Float32Array, rate: number) => { bpm: number; beats: number[] }> {
  const wasm = await import("@app/wasm-pkg-gpu");
  await wasm.default();
  return (mono, rate) => JSON.parse(wasm.detect_beats(mono, rate)) as { bpm: number; beats: number[] };
}

export async function openWasmSpeechJob(audio: Float32Array, generationConfig: string, vocab: string, options: string): Promise<SpeechSteps> {
  const wasm = await import("@app/wasm-pkg-gpu");
  await wasm.default();
  return new wasm.SpeechJob(audio, generationConfig, vocab, options);
}

export async function openWasmMedia(): Promise<MediaApi> {
  const wasm = await import("@app/wasm-pkg-gpu");
  await wasm.default();
  return createWebMedia(wasm.MediaFile as unknown as WasmMediaClass);
}

/** The proxy job logic for a Worker (the preview Worker builds proxies). */
export async function openWasmProxyPlanner(): Promise<ProxyPlanner> {
  const wasm = await import("@app/wasm-pkg-gpu");
  await wasm.default();
  return wasmProxyPlanner(wasm);
}

/** The image export encoders (GIF, APNG, PNG, animated WebP container, ZIP; M2-032) for the export Worker, plus the browser's JPEG / WebP still encoder. */
export async function openWasmImageCodec(): Promise<ImageCodec> {
  const wasm = await import("@app/wasm-pkg-gpu");
  await wasm.default();
  const { canvasStill } = await import("./export/image-env");
  return { create: (...a) => new wasm.ImageEncoder(...a), encodePng: (rgba, w, h) => wasm.encodePng(rgba, w, h), encodeStill: canvasStill };
}
