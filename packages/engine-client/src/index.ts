import type { Engine, MediaApi } from "./types";
import type { SpeechApi } from "./speech";
import { BeatError, type BeatResult, type BeatsApi } from "./beats";
import type { BeatsWorkerIn, BeatsWorkerOut } from "./beats-worker";
import { AnalysisError, type AnalysisApi, type AnalysisOptions } from "./analysis";
import type { AnalysisWorkerIn, AnalysisWorkerOut } from "./analysis-worker";
import { createSpeechApi, type SpeechWorkerLike } from "./speech-api";
import { currentShell, hasNativeEngine, stampShell } from "./platform";

export * from "./types";
export { NETWORK_CHANNEL, reportWorkerNetwork, type NetReport } from "./net-report";
export * from "./export/types";
export { H264Error, PathFile, baseName, h264Percent, mimeOfPath, parseH264Failure, type DesktopApi, type DesktopCodecs, type H264FailureCode, type H264Progress } from "./desktop";
export { ModelFailure, parseModelFailure, type ModelFailureCode, type NativeModelFile, type NativeModelState, type NativeModelStore } from "./model-native";
export { createExportApi, exportNotYet, type ExportHost, type WorkerLike } from "./export/job";
import type { WorkerLike } from "./export/job";
import type { GpuRenderer } from "./render";
import type { Evaluator } from "./wasm";
import type { Denoiser, FxProcessor, Stretcher } from "./audio-stretch";
import type { ProxyPlanner } from "./proxy";
export { probeTransparentExport, probeExportFormats, type ExportFormatId, type ExportFormatOption, type ExportFormats } from "./export/options";
export { AUDIO_FORMATS, probeAudioFormats, sequenceHasPicture, audioOnlyBitrate, type AudioFormatInfo } from "./export/audio-formats";
export { probeImageFormats, estimateImageBytes, imageWarnings, IMAGE_LIMITS, type ImageFormatId, type ImageFormatOption } from "./export/image-formats";
export { defaultVideoBitrate } from "./export/presets";
export { chaptersText, chaptersVtt, chapterClock, chaptersFitVideoSites, firstChapterStretch, exportChapters, type ExportChapter } from "./export/chapters";
export { cleanupStaleExports, opfsStorage, type ExportStorage } from "./export/storage";
export { createExportQueue, type ExportQueue, type QueueItem, type QueueItemState } from "./export/queue";
// Loudness meter, master limiter and export normalization (T1-09 / T1-07, docs/features/loudness.md).
export { toStereo, stereoWeights } from "./decode/downmix";
export { LoudnessMeter, measure as measureLoudness, toDb, fromDb } from "./audio-loudness";
export { Limiter, DEFAULT_CEILING_DB, type LimiterState } from "./audio-limiter";
export { LOUDNESS_TARGETS, DEFAULT_LOUDNESS_TARGET, type LoudnessTargetId, type LoudnessSettings, type LoudnessReport } from "./export/loudness";
export { registerMediaResolver, type MediaResolver, type OpenedMedia, type MediaVideo, type MediaAudio, type DrawableFrame } from "./export/media";
export { setLutLoader, type LutLoader } from "./render";
export { attachFx, containScale, fitScale, layerOf, NO_PICTURE, placeLayer, renderExportFrame, syntheticLayerOf, uprightSize, widened, type GpuLayer, type GpuRenderer, type LayerEffect, type LayerSource, type LayerTransition, type LutInfo, type LutSource, type RendererInfo } from "./render";
export { createTextLayers, fetchFonts, openTextPainter, textLayerOf, textScale, textsOf, TextPainter, type FontLoader, type RawTextEngine, type TextAt, type TextLook, type TextModule, type TextRaster } from "./text";
export type { Evaluator };
export { BEAT_RATE, BeatError, type BeatErrorCode, type BeatInput, type BeatResult, type BeatsApi } from "./beats";
export { soloClip, type BeatsWorkerIn, type BeatsWorkerOut } from "./beats-worker";
export { AnalysisError, MAX_ANALYSIS_SECONDS, type AnalysisApi, type AnalysisErrorCode, type AnalysisInput, type AnalysisOptions, type LevelResult, type SceneInput, type SceneResult } from "./analysis";
export { type AnalysisWorkerIn, type AnalysisWorkerOut } from "./analysis-worker";
export { findSceneCuts, frameDistance, sceneFeatures, yuvToTiny, SCENE_H, SCENE_W, type SceneCut, type SceneFeature, type SceneOptions } from "./scenes";
export { levelEnvelope, quietSpans, suggestQuietDb, LEVEL_FLOOR_DB, LEVEL_STEP_SEC, QUIET_MAX_DB, QUIET_MIN_DB, type QuietOptions } from "./silence";
export { addMarkerOp, addTrackOp, createEditing, deleteMarkerOp, moveMarkerOp, moveTrackOp, newMarker, newTrack, parseEditOutcome, removeTrackOp, setMarkerPropsOp, setRangeOp, setTrackPropsOp, type RawEditing } from "./editing";
export { probeHost } from "./probe";
export { applyEditPatch, type ClipSplice, type EditPatch, type SequencePatch, type TrackPatch } from "./patch";

/** True inside a Tauri shell (desktop or mobile app), false in a plain browser. Which backend answers is `platform.ts`'s call, not this. */
export const isTauri = (): boolean => currentShell().kind !== "browser";
export { appUpdater, parseState as parseUpdateState, UPDATE_EVENT, type AppUpdater, type UpdateBridge, type UpdateState, type UpdatePhase, type UpdateGlobals } from "./app-update";
export { mobileDoors, hasAndroidDoors, INCOMING_EVENT, NOTIFY_PERMISSION_EVENT, type MobileDoors, type AndroidBridge, type DoorsGlobals } from "./mobile-doors";
export { currentShell, detectShell, hasNativeEngine, hasNativeStorage, type ShellGlobals, type ShellInfo, type ShellKind } from "./platform";

/** A fresh captions Worker per job (M3 T1-02): mixes the sequence's sound, then runs Whisper (web) or hands the audio to the shell (desktop). */
const spawnSpeechWorker = (): SpeechWorkerLike => new Worker(new URL("./speech-worker-entry.ts", import.meta.url), { type: "module" }) as unknown as SpeechWorkerLike;

/** Auto captions without opening an engine (the captions panel): the same `Engine.speech` the engine carries. */
export async function openSpeech(): Promise<SpeechApi> {
  if (hasNativeEngine()) return (await import("./tauri")).openTauriSpeech(spawnSpeechWorker);
  return createSpeechApi("web", spawnSpeechWorker);
}

export interface BeatsWorkerLike {
  postMessage(msg: BeatsWorkerIn): void;
  onmessage: ((e: { data: BeatsWorkerOut }) => void) | null;
  onerror: ((e: unknown) => void) | null;
  terminate(): void;
}

/** Runs one detection in `spawn()`'s Worker; cancel through `signal`. Exported for tests (a fake Worker). */
export function createBeatsApi(spawn: () => BeatsWorkerLike): BeatsApi {
  return {
    detect: (input, opts = {}) =>
      new Promise<BeatResult>((resolve, reject) => {
        const w = spawn();
        const end = () => {
          opts.signal?.removeEventListener("abort", abort);
          w.terminate();
        };
        const abort = () => {
          w.postMessage({ type: "cancel" });
          end();
          reject(new BeatError("cancelled", "Beat detection was cancelled."));
        };
        if (opts.signal?.aborted) return abort();
        opts.signal?.addEventListener("abort", abort);
        w.onerror = (e) => {
          end();
          reject(new BeatError("failed", `The beat worker stopped: ${e instanceof ErrorEvent ? e.message : String(e)}`));
        };
        w.onmessage = ({ data }) => {
          end();
          if (data.type === "error") return reject(new BeatError(data.code, data.message));
          resolve({ bpm: data.bpm, beats: data.beats, seconds: data.seconds, mixMs: data.mixMs, detectMs: data.detectMs });
        };
        w.postMessage({ type: "start", ...input });
      }),
  };
}

/** Beat detection (M3 T3-03) on every platform: a Worker running the wasm detector (the desktop webview runs the same one). */
export function openBeats(): BeatsApi {
  return createBeatsApi(() => new Worker(new URL("./beats-worker-entry.ts", import.meta.url), { type: "module" }) as unknown as BeatsWorkerLike);
}

export interface AnalysisWorkerLike {
  postMessage(msg: AnalysisWorkerIn): void;
  onmessage: ((e: { data: AnalysisWorkerOut }) => void) | null;
  onerror: ((e: unknown) => void) | null;
  terminate(): void;
}

/** Runs each analysis job in a fresh `spawn()` Worker; cancel through `signal`, progress through `onProgress`. Exported for tests (a fake Worker). */
export function createAnalysisApi(spawn: () => AnalysisWorkerLike): AnalysisApi {
  const run = <T>(msg: AnalysisWorkerIn, want: "scenes" | "levels", opts: AnalysisOptions, pick: (d: AnalysisWorkerOut) => T): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const w = spawn();
      const end = () => {
        opts.signal?.removeEventListener("abort", abort);
        w.terminate();
      };
      const abort = () => {
        w.postMessage({ type: "cancel" });
        end();
        reject(new AnalysisError("cancelled", "Cancelled."));
      };
      if (opts.signal?.aborted) return abort();
      opts.signal?.addEventListener("abort", abort);
      w.onerror = (e) => {
        end();
        reject(new AnalysisError("failed", `The analysis worker stopped: ${e instanceof ErrorEvent ? e.message : String(e)}`));
      };
      w.onmessage = ({ data }) => {
        if (data.type === "progress") return opts.onProgress?.(data.done);
        end();
        if (data.type === "error") return reject(new AnalysisError(data.code, data.message));
        if (data.type !== want) return reject(new AnalysisError("failed", `Unexpected answer: ${data.type}`));
        resolve(pick(data));
      };
      w.postMessage(msg);
    });
  return {
    scenes: (input, opts = {}) => run({ type: "scenes", ...input }, "scenes", opts, (d) => (d.type === "scenes" ? { cuts: d.cuts, kinds: d.kinds, frames: d.frames, ms: d.ms, decodeMs: d.decodeMs, drawMs: d.drawMs } : (undefined as never))),
    levels: (input, opts = {}) => run({ type: "levels", ...input }, "levels", opts, (d) => (d.type === "levels" ? { env: d.env, startTick: d.startTick, stepTicks: d.stepTicks, ms: d.ms } : (undefined as never))),
  };
}

/** Scene and silence analysis (AI-11, AI-07) on every platform: a Worker decoding and mixing with the wasm engine (the desktop webview runs the same one). */
export function openAnalysis(): AnalysisApi {
  return createAnalysisApi(() => new Worker(new URL("./analysis-worker-entry.ts", import.meta.url), { type: "module" }) as unknown as AnalysisWorkerLike);
}

/** One entry point for every platform: the native engine in the desktop shell, the WebAssembly engine in browsers and the phone apps (ADR 0023). */
export async function createEngine(): Promise<Engine> {
  const shell = currentShell();
  if (hasNativeEngine(shell)) return (await import("./tauri")).createTauriEngine(spawnSpeechWorker);
  // A fresh module Worker per export job: it loads its own copy of the engine, opens the project snapshot and streams the file to OPFS.
  const spawnExportWorker = (): WorkerLike => new Worker(new URL("./export/worker-entry.ts", import.meta.url), { type: "module" }) as unknown as WorkerLike;
  const engine = await (await import("./wasm")).createWasmEngine({ spawnExportWorker, spawnSpeechWorker });
  if (shell.kind === "browser") return engine;
  // Phone app: the same wasm engine; /diagnostics reports it as the app on its OS.
  return { ...engine, capabilities: async () => stampShell(await engine.capabilities(), shell) };
}

/** The GPU compositor for a canvas (a Worker's `OffscreenCanvas`): the same Rust compositor serves preview and export. Browser only. */
export async function openRenderer(canvas: OffscreenCanvas, prefer: "auto" | "webgpu" | "webgl2" = "auto"): Promise<GpuRenderer> {
  return (await import("./wasm")).openWasmRenderer(canvas, prefer);
}

/** The production decoder without a project (the preview Worker opens its own handles from the bin's files). Browser only. */
export async function openMediaApi(): Promise<MediaApi> {
  return (await import("./wasm")).openWasmMedia();
}

/** A project snapshot's `evaluate` plus a media decoder, for a Worker (the preview player runs there). Browser only. */
export async function openEvaluator(projectJson: string): Promise<Evaluator> {
  return (await import("./wasm")).openWasmEvaluator(projectJson);
}
/** The pitch-keeping audio stretcher for clip speed (`docs/features/speed.md`). Browser and desktop webview (same wasm module). */
export async function openStretcher(): Promise<Stretcher> {
  return (await import("./wasm")).openWasmStretcher();
}
/** Noise reduction for clips (`docs/features/clip-audio.md`). Browser and desktop webview (same wasm module). */
export async function openDenoiser(): Promise<Denoiser> {
  return (await import("./wasm")).openWasmDenoiser();
}
/** Sound presets for clips and tracks (`docs/features/clip-audio.md`, M3 T2-03). Browser and desktop webview (same wasm module). */
export async function openFx(): Promise<FxProcessor> {
  return (await import("./wasm")).openWasmFx();
}
export { ClipStretchCache, MAX_STRETCH_SECONDS, needsClipProcessing, segmentFx, type Denoiser, type FxProcessor, type FxStep, type ReadPlanar, type Stretcher } from "./audio-stretch";
/** The proxy job logic (ADR 0016) for a Worker or the desktop webview (same wasm module). */
export async function openProxyPlanner(): Promise<ProxyPlanner> {
  return (await import("./wasm")).openWasmProxyPlanner();
}
export { canEncodeProxy, createProxyHandle, createProxySegmentWriter, tauriProxyPlanner, type ProxySegmentWriter, wasmProxyPlanner, type ProxyEvent, type ProxyHandle, type ProxyInput, type ProxyJob, type ProxyJobState, type ProxyMode, type ProxyPlan, type ProxyPlanner, type ProxyReason, type ProxyResumed, type ProxySegments, type ProxyShape, type ProxyTier } from "./proxy";
export { duckDepth, segmentGain, trackGainLinear, MIN_TRACK_GAIN_DB, MAX_TRACK_GAIN_DB, type GainSegment } from "./audio-gain";
export * from "./model.generated";
export { codecName } from "./decode/errors";
export { DecoderStallError, onDecoderStall, STALL_MS } from "./decode/stall";
export { FINGERPRINT_WINDOW, fingerprintFile, fingerprintSize, relinkMedia, type Candidate, type RelinkResult, type Sliceable } from "./media";
export { StorageError, toStorageError, type ProjectStorage, type StorageErrorCode } from "./persist/storage";
export { MAX_AUTO, SnapshotStore, retain, type SnapshotInfo, type SnapshotKind } from "./persist/snapshots";
export { memoryStorage } from "./persist/memory";
export { historyFlags, openProjectSession, ProjectSession, type OpenedSession, type RecoveryNote, type SaveStatus, type SessionOptions } from "./persist/session";
export { acquireProjectLock, openProjectStorage } from "./persist/open";
export { LEGACY_PROJECT_ID, ProjectRegistry, REGISTRY_ID, copyName, countClips, deleteProjectData, migrateSingleProject, newProjectId, summarize, summarizeExtra, type ProjectEntry, type RegistryData } from "./persist/registry";
export { PROJECT_FILE } from "./persist/session";
export { newId, newProject, PROJECT_SCHEMA_VERSION } from "./project";
export { frameAt as vfrFrameAt, vfrTolerance, VFR_TOLERANCE_CAP_TICKS, VFR_TOLERANCE_CAP_US } from "./decode/vfr";
export { E3_CLIP, makeTestClip, type TestClipOptions } from "./decode/testclip";
export { ReverseReader, reverseChunk, type ReverseStats } from "./decode/reverse";
export { createProxyFrameWriter, encoderScalesFrames, type ProxyFrameWriter } from "./proxy";
export { imageBytesPerPixel, type ImageSample } from "./export/image-formats";
// Auto captions (M3 T1-02, `docs/features/captions.md`) and the on-device model registry (ADR 0008).
export { SpeechError, runSpeech, type CaptionCue, type SpeechApi, type SpeechInput, type SpeechOptions, type SpeechPhase, type SpeechResult, type SpeechStats, type SpeechWord } from "./speech";
export { MODEL_REGISTRY, defaultSpeechModel, modelById, modelBytes, modelStore, modelUrl, setModelStore, type ModelEntry, type ModelFile, type ModelStatus, type ModelStore, type ModelTier } from "./models/store";
export { urlModelStore } from "./models/url-store";
export { scoreTranscript, wordErrorRate, type TranscriptScore } from "./speech-score";
