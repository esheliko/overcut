import type { MediaRef, Project } from "../model.generated";
import { LOSSY_CEILING_DB } from "./loudness";
import type { FrameDescription, MediaApi } from "../types";
import { openBlobMedia } from "./blob-media";
import { AudioMixer } from "./audio-mix";
import type { Denoiser, FxProcessor, Stretcher } from "../audio-stretch";
import { layerOf, renderExportFrame, syntheticLayerOf, type GpuLayer, type GpuRenderer } from "../render";
import { createTextLayers } from "../text";
import { openMedia, type DrawableFrame, type MediaAudio, type MediaVideo, type OpenedMedia } from "./media";
import { outputFrameTimes, type ExportEnv } from "./pipeline";
import { planExport, type ExportPlan } from "./plan";
import { describeAudioConfig, describeVideoConfig, resolvePreset, webCodecsProbe, type CodecProbe, type ResolvedPreset } from "./presets";
import type { ExportStorage } from "./storage";
import { createWebOutput, type WebOutput } from "./web-output";
import { createSegmentedOutput, type Journal } from "./segmented-output";
import type { JobStore } from "./job-store";
import { newRecord, resumeProblem, sampleSources } from "./resume";
import { ExportError, type ExportSettings } from "./types";

/**
 * How the composited frame reaches the encoder: `canvas` (a VideoFrame of the compositor's canvas: no readback, and a hardware encoder can take it from
 * the GPU; the default since M2 W7) or `readback` (GPU -> RGBA bytes -> VideoFrame: byte-deterministic, independent of the canvas; the fallback when
 * a canvas frame cannot be made, and what the determinism tests pin). docs/features/export.md.
 */
const DEFAULT_CAPTURE: "readback" | "canvas" = "canvas";

export interface WebEnvInput {
  jobId: string;
  project: Project;
  settings: ExportSettings;
  signal: AbortSignal;
  storage: ExportStorage;
  /** The engine's `evaluate` for the snapshotted project (a wasm `Editor` in the worker). */
  evaluate(sequence: string, ticks: number, audioSamples: number): FrameDescription;
  /** Pitch-keeping audio stretch for clips whose speed is not 1 (the wasm module in the worker). */
  stretch?: Stretcher;
  /** Noise reduction for clips that have some (the wasm module in the worker). */
  denoise?: Denoiser;
  fx?: FxProcessor;
  /** The production decoder, used for media whose file is in `settings.sources`. */
  media?: MediaApi;
  /** Creates the GPU compositor (the same Rust one the preview uses) on the export's own canvas. */
  openRenderer(canvas: OffscreenCanvas): Promise<GpuRenderer>;
  probe?: CodecProbe;
  /** Called as each step of the start-up begins (`ExportFailureDetail.stage`), so a crash can say where it happened. */
  onStage?(stage: string, info?: { video?: string; audio?: string }): void;
  /** Persisted jobs (ADR 0018): with a store the export is resumable (segments, chunk logs, a record); without one it streams straight into the muxer. */
  jobs?: JobStore;
  /** Continue the stored job `jobId` from its last safe segment (it starts over, with a warning, when the record no longer fits). */
  resume?: boolean;
  /** A name for the job in the resume prompt. */
  label?: string;
}

export interface WebEnv {
  env: ExportEnv<VideoFrame>;
  plan: ExportPlan;
  preset: ResolvedPreset;
  fileName: string;
  path: string;
  /** Known after `env.finish()`. */
  mime(): string;
  /** The capture mode the frames actually used (a failed `canvas` capture switches to `readback`). */
  capture(): "readback" | "canvas";
  /** Releases decoders; call once the job is over, success or not. */
  dispose(): void;
  /** Set for a resumable job: its persisted state. */
  journal?: Journal;
  /** Why a resume had to start over (shown as a warning), if it did. */
  restarted?: string;
}

/** Media a plan uses, opened up front. */
export interface UsedMedia {
  videoOf(id: string): MediaVideo | undefined;
  audioOf(id: string): Promise<MediaAudio | undefined>;
  /** Lets every still that is not in `active` give back the picture it keeps (a repeat of the same frame needs it; a clip that is over does not). */
  idleExcept(active: ReadonlySet<string>): void;
  /** Releases every decoder; call once the job is over, success or not. */
  dispose(): void;
}

/**
 * Every clip's source must be readable before the file exists: opening them all up front turns "frame 9000 of 9000 has no decoder" into an
 * immediate `media_unavailable`. Shared by the browser export and the native one (`native.ts`).
 */
export async function openUsedMedia(plan: ExportPlan, project: Project, settings: ExportSettings, media: MediaApi | undefined): Promise<UsedMedia> {
  const refs = new Map<string, MediaRef>(project.media.map((m) => [m.id, m]));
  const opened = new Map<string, OpenedMedia>();
  const dispose = (): void => {
    for (const m of opened.values()) {
      m.video?.close();
      m.audio?.close();
    }
  };
  const used = new Set<string>();
  // a title has no media (M3 T1-03), nor do an adjustment layer and a nested clip (M4 T2-03), whose sequence's media count instead
  const seen = new Set<string>();
  const collect = (seq: Pick<Project["sequences"][number], "id" | "tracks">): void => {
    if (seen.has(seq.id)) return;
    seen.add(seq.id);
    for (const t of seq.tracks) {
      for (const c of t.clips) {
        if (c.nested) {
          const inner = project.sequences.find((x) => x.id === c.nested);
          if (inner) collect(inner);
        } else if (!c.text && !c.adjustment) used.add(c.media);
      }
    }
  };
  collect(plan.sequence);
  // The image background (T3-02) is media like a clip's: it must be readable too, or the export would quietly differ from the preview.
  const bg = plan.sequence.background;
  if (bg?.mode === "image" && bg.image) used.add(bg.image);
  for (const id of used) {
    const ref = refs.get(id);
    const blob = settings.sources?.[id];
    let m: OpenedMedia | null;
    try {
      m = ref && blob && media ? await openBlobMedia(media, blob, plan.sampleRate, ref.name) : ref ? await openMedia(ref, plan.sampleRate) : null;
    } catch (err) {
      dispose();
      const gone = err instanceof DOMException && ["NotFoundError", "NotReadableError", "SecurityError"].includes(err.name);
      const message = err instanceof Error ? err.message : String(err);
      const kind = err instanceof Error ? `${err.name}${"kind" in err ? `(${String(err.kind)})` : ""}` : "Error";
      throw new ExportError(gone ? "media_unavailable" : "media_failed", `"${ref?.name ?? id}" cannot be opened: ${message}`, { name: kind, message, clip: ref?.name ?? id, at: `opening the file (${blob?.size ?? "?"} bytes)`, stack: err instanceof Error ? err.stack?.slice(0, 1500) : undefined });
    }
    if (!m) {
      dispose();
      throw new ExportError("media_unavailable", `"${ref?.name ?? id}" cannot be read for export yet.`);
    }
    opened.set(id, m);
  }
  return { videoOf: (id) => opened.get(id)?.video, audioOf: async (id) => opened.get(id)?.audio, idleExcept: (active) => { for (const [id, m] of opened) if (!active.has(id)) m.video?.idle?.(); }, dispose };
}

/** Everything in the real export that needs a browser: media, canvas compositing, WebCodecs, OPFS. Fails fast (before the file exists) on anything it cannot do. */
export async function createWebEnv(input: WebEnvInput): Promise<WebEnv> {
  const { project, settings, signal } = input;
  const stage = input.onStage ?? (() => undefined);
  const plan = planExport(project, settings);
  stage("preset");
  const preset = await resolvePreset(plan, settings, input.probe ?? webCodecsProbe);
  const configs = { video: describeVideoConfig(preset.video), audio: describeAudioConfig(preset.audio) };

  stage("media", configs);
  const { videoOf, audioOf, idleExcept, dispose } = await openUsedMedia(plan, project, settings, input.media);

  // The compositor is opened before the file exists, so "no GPU" fails at 0% with a plain message.
  stage("renderer");
  const canvas = new OffscreenCanvas(plan.width, plan.height);
  let renderer: GpuRenderer;
  try {
    renderer = await input.openRenderer(canvas);
    renderer.resize(plan.width, plan.height);
    renderer.setTransparent(settings.transparent === true);
  } catch (e) {
    dispose();
    throw new ExportError("unsupported", `This device cannot composite video on the GPU (${e instanceof Error ? e.message : String(e)}).`);
  }
  const closeAll = (): void => {
    renderer.dispose();
    dispose();
  };
  const seq = plan.sequence.resolution;
  // A transparent export always reads the straight-alpha pixels back: a canvas snapshot is premultiplied and the browser may flatten it.
  let capture = settings.transparent ? "readback" : settings.capture ?? DEFAULT_CAPTURE;
  const spent = { decode: 0, composite: 0 };

  const ext = preset.container;
  const fileName = `${input.jobId}.${ext}`;
  stage("file");
  const file = await input.storage.create(fileName);
  stage("encoders");
  let output: WebOutput;
  let journal: Journal | undefined;
  let restarted: string | undefined;
  try {
    if (input.jobs && !settings.transparent) { // the chunk log has no room for the alpha side data: transparent jobs are not stored
      const codecs = `${preset.video.codec} + ${preset.audio.codec}`;
      const jobs = input.jobs;
      const samples = await sampleSources(settings.sources);
      let record = input.resume ? await jobs.readRecord(input.jobId) : null;
      if (record) {
        restarted = resumeProblem(record, project, plan, codecs, settings.sources, samples) ?? undefined;
        if (restarted) record = { ...newRecord(input.jobId, project, { ...settings, creationTime: record.settings.creationTime }, plan, codecs, Date.now(), input.label, samples), seq: record.seq };
      } else {
        record = newRecord(input.jobId, project, settings, plan, codecs, Date.now(), input.label, samples);
        await jobs.writeProject(input.jobId, JSON.stringify(project));
      }
      const [video, audio] = await Promise.all([jobs.openLog(input.jobId, "video"), jobs.openLog(input.jobId, "audio")]);
      video.truncate(record.videoBytes); // a segment the killed tab did not finish
      audio.truncate(0); // the sound is redone whole
      record = await jobs.writeRecord(record);
      journal = { store: jobs, record, video, audio };
      output = await createSegmentedOutput(plan, preset, file, signal, journal);
    } else output = await createWebOutput(plan, preset, file, signal, settings.creationTime);
  } catch (e) {
    journal?.video.close();
    journal?.audio.close();
    await file.abort();
    closeAll();
    throw e instanceof ExportError ? e : new ExportError("encode_failed", `Could not start encoding: ${e instanceof Error ? e.message : String(e)}`);
  }
  stage("encoding");

  const mixer = new AudioMixer(plan.sampleRate, audioOf, input.stretch, input.denoise, input.fx);
  let mime = "";
  const texts = createTextLayers(project);
  const env: ExportEnv<VideoFrame> = {
    plan,
    evaluate: (ticks, samples) => input.evaluate(settings.sequence, ticks, samples),
    render: async (desc, index) => {
      if (index % 30 === 0) idleExcept(new Set(desc.layers.map((l) => l.media))); // stills whose clip is over give their picture back (about 48 MB each at 12 MP)
      const drawn: DrawableFrame[] = [];
      try {
        const layers: GpuLayer[] = [];
        for (const layer of desc.layers) {
          if (layer.text) { const g = await texts.layer(layer, seq, plan); if (g) layers.push(g); continue; } // a title (M3 T1-03): the preview's raster
          const synthetic = syntheticLayerOf(layer, seq); // an adjustment layer or a nested clip (M4 T2-03): no media
          if (synthetic) { layers.push(synthetic); continue; }
          const v = videoOf(layer.media);
          if (!v) continue;
          const t = performance.now();
          const frame = await v.frame(layer.source_time);
          spent.decode += performance.now() - t;
          drawn.push(frame);
          layers.push(layerOf(layer, frame, seq));
        }
        const t = performance.now();
        const times = outputFrameTimes(plan, index);
        try {
          return await renderExportFrame(renderer, canvas, capture, layers, seq, times, desc.background, preset.alpha === "side");
        } catch (e) {
          if (capture !== "canvas") throw e;
          capture = "readback"; // this browser cannot snapshot the canvas as a VideoFrame: the readback route always works
          return await renderExportFrame(renderer, canvas, capture, layers, seq, times, desc.background, preset.alpha === "side");
        } finally {
          spent.composite += performance.now() - t;
        }
      } finally {
        for (const d of drawn) d.close();
      }
    },
    mix: (desc, frames, out) => mixer.mix(desc, frames, out),
    master: { limiter: settings.limiter, loudness: settings.loudness, ceilingDb: LOSSY_CEILING_DB },
    video: output.video,
    audio: output.audio,
    finish: async (beat) => {
      const r = await output.finish(beat);
      mime = r.mime;
      return { fileBytes: r.fileBytes };
    },
    abort: () => output.abort(),
    now: () => performance.now(),
    peakQueue: () => output.peakQueue(),
    timing: () => ({ decode: spent.decode, composite: spent.composite }),
    segments: journal ? { from: journal.record.safeFrames, size: journal.record.segmentFrames } : undefined,
  };
  return { env, plan, preset, fileName, path: file.path, mime: () => mime, capture: () => capture, dispose: () => { journal?.video.close(); journal?.audio.close(); closeAll(); }, journal, restarted };
}
