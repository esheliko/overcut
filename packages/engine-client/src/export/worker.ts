import type { FrameDescription, MediaApi } from "../types";
import type { GpuRenderer } from "../render";
import type { Denoiser, FxProcessor, Stretcher } from "../audio-stretch";
import { runExport, type ExportEnv } from "./pipeline";
import { opfsStorage, type ExportStorage } from "./storage";
import { EXPORT_PICTURE_WIDTH, ExportError, type ExportFailureDetail, type ExportProgress, type FromWorker, type ToWorker } from "./types";
import { createWebEnv, type WebEnv } from "./web-env";
import { createImageEnv, type ImageCodec, type ImageEnv } from "./image-env";
import { createAudioEnv, type AudioEnv } from "./audio-export";
import type { JobStore } from "./job-store";

/** The slice of a worker global this file uses (so tests can pass a fake). */
export interface WorkerScope {
  postMessage(m: FromWorker, transfer?: Transferable[]): void;
  addEventListener(type: "message", l: (e: { data: ToWorker }) => void): void;
  /** Optional so test fakes need not provide them: a real worker scope reports uncaught errors and rejections here. */
  addEventListener(type: "error", l: (e: { message?: string; filename?: string; lineno?: number; colno?: number; error?: unknown }) => void): void;
  addEventListener(type: "unhandledrejection", l: (e: { reason?: unknown }) => void): void;
}

const detailOf = (e: unknown): Pick<ExportFailureDetail, "name" | "message" | "stack"> =>
  e instanceof Error ? { name: e.name, message: e.message, stack: e.stack?.slice(0, 1500) } : { message: String(e).slice(0, 300) };

/** Loads the engine inside the worker and opens the snapshotted project (the wasm backend's `openWasmEvaluator`; tests pass a fake). */
export type OpenEvaluator = (projectJson: string) => Promise<{ evaluate(sequence: string, ticks: number, samples: number): FrameDescription; stretch?: Stretcher; denoise?: Denoiser; fx?: FxProcessor; media: MediaApi; free(): void }>;

/** Creates the GPU compositor on the export's own `OffscreenCanvas` (the wasm backend's `openWasmRenderer`). */
/** `prefer`: the GPU backend (default `auto`: WebGPU when its self-test passes, else WebGL2). */
export type OpenRenderer = (canvas: OffscreenCanvas, prefer?: "auto" | "webgpu" | "webgl2") => Promise<GpuRenderer>;

/** A worker built without the image encoders: picture exports fail at 0% with a plain message. */
const noImageCodec = (): never => {
  throw new ExportError("unsupported", "This build cannot export pictures.");
};

/** Gap after each exported frame while the person is interacting (R-04): about two display frames. */
export const YIELD_GAP_MS = 32;

export function serveExportWorker(scope: WorkerScope, openEvaluator: OpenEvaluator, openRendererAs: OpenRenderer, storage: ExportStorage = opfsStorage, jobStore?: JobStore, openImageCodec?: () => Promise<ImageCodec>): void {
  const jobs = new Map<string, AbortController>();
  const pausing = new Set<string>();
  let interactiveUntil = 0;
  let current: { jobId: string; stage: string; video?: string; audio?: string } | undefined;
  // Anything thrown outside the job's try/catch (a wasm trap in a callback, a rejected promise nobody awaited) used to surface on the page as an
  // empty "worker crashed". Report it with the stage, file and line instead, then let the host decide (it retries with safer settings).
  const uncaught = (code: "encode_failed", why: ExportFailureDetail): void => {
    if (!current) return;
    scope.postMessage({ type: "error", jobId: current.jobId, code, message: `The export worker hit an unexpected error${why.message ? `: ${why.message}` : ""}`, detail: { stage: current.stage, video: current.video, audio: current.audio, ...why } });
  };
  try {
    scope.addEventListener("error", (e) => uncaught("encode_failed", { ...detailOf(e.error ?? e.message), message: e.message || (e.error instanceof Error ? e.error.message : undefined), filename: e.filename, lineno: e.lineno, colno: e.colno }));
    scope.addEventListener("unhandledrejection", (e) => uncaught("encode_failed", detailOf(e.reason)));
  } catch { /* a scope without these events (tests) */ }
  scope.addEventListener("message", ({ data }) => {
    if (data.type === "cancel") jobs.get(data.jobId)?.abort();
    else if (data.type === "pause") pausing.add(data.jobId);
    else if (data.type === "yield") interactiveUntil = Math.max(interactiveUntil, performance.now() + data.ms);
    else if (data.type === "start") void runJob(data);
  });

  /**
   * A small copy of the frame being exported (T2-06): a `VideoFrame` (video) or the RGBA readback (pictures), resized by the browser. W5-1: the
   * pipeline does not wait for it, so what it needs is taken before the first `await` (a `VideoFrame.clone()` shares the picture, no copy; the
   * readback bytes are copied because their buffer is reused), and the resize runs while the next frames are rendered and encoded.
   */
  function picture(jobId: string, f: unknown, plan: { width: number; height: number }): Promise<void> {
    const opts: ImageBitmapOptions = { resizeWidth: Math.min(EXPORT_PICTURE_WIDTH, plan.width), resizeQuality: "low" };
    let made: Promise<ImageBitmap> | undefined;
    if (typeof VideoFrame !== "undefined" && f instanceof VideoFrame) {
      const copy = f.clone();
      made = createImageBitmap(copy, opts).finally(() => copy.close());
    } else {
      const data = (f as { data?: Uint8Array }).data;
      if (data && data.byteLength === plan.width * plan.height * 4) made = createImageBitmap(new ImageData(new Uint8ClampedArray(data), plan.width, plan.height), opts);
    }
    return made ? made.then((bitmap) => scope.postMessage({ type: "picture", jobId, bitmap }, [bitmap])) : Promise.resolve();
  }

  async function runJob(msg: Extract<ToWorker, { type: "start" }>): Promise<void> {
    const { jobId } = msg;
    const ctl = new AbortController();
    jobs.set(jobId, ctl);
    let engine: Awaited<ReturnType<OpenEvaluator>> | undefined;
    let web: WebEnv | ImageEnv | AudioEnv | undefined;
    const cur = (current = { jobId, stage: "loading-engine" } as NonNullable<typeof current>);
    const stage = (name: string, info?: { video?: string; audio?: string }): void => {
      Object.assign(cur, { stage: name }, info);
      scope.postMessage({ type: "stage", jobId, stage: name, ...info });
    };
    try {
      stage("loading-engine");
      engine = await openEvaluator(JSON.stringify(msg.project));
      const image = msg.settings.image;
      // A compatibility retry (the last attempt crashed: a wgpu panic traps the whole instance) also leaves WebGPU for WebGL2 (render.md "Recovering from a GPU failure").
      const safeGpu = (msg.settings.safeLevel ?? 0) >= 1;
      const openRenderer = (canvas: OffscreenCanvas): Promise<GpuRenderer> => openRendererAs(canvas, safeGpu ? "webgl2" : "auto");
      // Pictures (GIF, WebP, APNG, stills, sequences: M2-032) take their own env; they are short and not stored, so no job store.
      // Sound only (T2-07): no picture, not stored (short, like pictures); the same mix, presets and loudness as a video export.
      web = msg.settings.audioOnly && !image
        ? await createAudioEnv({ jobId, project: msg.project, settings: msg.settings, signal: ctl.signal, storage, evaluate: engine.evaluate, stretch: engine.stretch, denoise: engine.denoise, fx: engine.fx, media: engine.media, onStage: stage })
        : image
        ? await createImageEnv({ jobId, project: msg.project, settings: { ...msg.settings, image }, storage, evaluate: engine.evaluate, media: engine.media, openRenderer, codec: openImageCodec ? await openImageCodec() : noImageCodec(), onStage: stage })
        : await createWebEnv({ jobId, project: msg.project, settings: msg.settings, signal: ctl.signal, storage, evaluate: engine.evaluate, stretch: engine.stretch, denoise: engine.denoise, fx: engine.fx, media: engine.media, openRenderer, onStage: stage, jobs: jobStore, resume: msg.resume, label: msg.label });
      stage("encoding");
      const env = web.env as { pace?: () => Promise<void>; pauseRequested?: () => boolean };
      if (web.journal) env.pauseRequested = () => pausing.has(jobId);
      // While the person uses the app, a gap after each frame leaves the cores and the GPU to the UI (R-04); full speed again once they stop.
      env.pace = () => (performance.now() < interactiveUntil ? new Promise((r) => setTimeout(r, YIELD_GAP_MS)) : Promise.resolve());
      if (typeof createImageBitmap === "function" && msg.settings.picture !== false && !(msg.settings.audioOnly && !image)) (web.env as { snapshot?: (f: unknown) => Promise<void> }).snapshot = (f) => picture(jobId, f, web!.plan);
      const onProgress = (progress: ExportProgress): void => scope.postMessage({ type: "progress", jobId, progress });
      const r = await runExport(web.env as ExportEnv<{ close(): void }>, ctl.signal, onProgress);
      const info = "preset" in web ? { warnings: web.preset.warnings, codecs: `${web.preset.video.codec} + ${web.preset.audio.codec}` } : { warnings: web.warnings, codecs: web.codecs };
      const seconds = (web.plan.totalFrames * web.plan.fpsDen) / web.plan.fpsNum;
      const done = {
        mime: web.mime(),
        path: web.path,
        fileName: web.fileName,
        fileBytes: r.fileBytes,
        warnings: web.restarted ? [...info.warnings, `The saved export could not be continued (${web.restarted}), so it started over.`] : info.warnings,
        stats: {
          frames: r.frames,
          encodedFrames: r.encodedFrames,
          durationSeconds: seconds,
          fileBytes: r.fileBytes,
          encodeMs: r.encodeMs,
          speedVsRealtime: seconds / (r.encodeMs / 1000),
          peakEncodeQueue: r.peakEncodeQueue,
          codecs: info.codecs,
          safeLevel: msg.settings.safeLevel ?? 0,
          timingMs: r.timingMs,
          ...(r.loudness ? { loudness: r.loudness } : null),
          capture: web.capture(),
          resumedFrom: "preset" in web && web.journal && !web.restarted && web.env.segments?.from ? web.env.segments.from : undefined,
        },
      };
      const j = web.journal;
      if (j) {
        // The file is complete: the logs are no longer needed, the record keeps where the file is (a reload before saving still finds it).
        j.video.truncate(0);
        j.audio.truncate(0);
        j.record = await j.store.writeRecord({ ...j.record, state: "done", videoBytes: 0, output: { path: done.path, fileName: done.fileName, mime: done.mime, fileBytes: done.fileBytes, warnings: done.warnings, stats: done.stats } });
      }
      scope.postMessage({ type: "done", jobId, ...done });
    } catch (e) {
      const err = e instanceof ExportError ? e : new ExportError("encode_failed", e instanceof Error ? e.message : String(e));
      if (jobStore) {
        web?.journal?.video.close();
        web?.journal?.audio.close();
        // A job that failed (or was cancelled) is not resumable; a paused one is kept as it is, at its last segment end.
        if (err.code !== "paused") await jobStore.remove(jobId).catch(() => undefined);
      }
      scope.postMessage({ type: "error", jobId, code: err.code, message: err.message, detail: { stage: cur.stage, video: cur.video, audio: cur.audio, ...detailOf(e), ...err.detail } });
    } finally {
      web?.dispose();
      engine?.free();
      jobs.delete(jobId);
      pausing.delete(jobId);
      if (current === cur) current = undefined;
    }
  }
}
