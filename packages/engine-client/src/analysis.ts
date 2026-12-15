/**
 * Clip analysis for "Split into scenes" (AI-11) and "Remove silent parts" (AI-07, silence only), `docs/features/scenes-silence.md`.
 * `openAnalysis()` runs each job in a Worker of its own (`analysis-worker.ts`): the clip's pictures are decoded there (the production decoder,
 * WebCodecs) and its sound is mixed there (the export mixer), so nothing heavy runs on the UI thread. No model, no network: it works offline on
 * every platform (the desktop webview runs the same Worker, like beat detection).
 */

/** The clip to analyse: the project as JSON, its sequence, the clip, and the file of the media it plays. */
export interface AnalysisInput {
  projectJson: string;
  sequence: string;
  clip: string;
  sources: Record<string, Blob>;
}

export interface SceneInput extends AnalysisInput {
  /** Ticks per sequence frame: one picture is analysed per frame of the timeline, so every cut lands on a frame. */
  frameTicks: number;
}

/** Where new scenes start: timeline ticks inside the clip, ascending, on the sequence's frame grid. */
export interface SceneResult {
  cuts: number[];
  kinds: ("cut" | "dissolve" | "fade")[];
  /** Pictures analysed and how long it took (ms). */
  frames: number;
  ms: number;
  /** Of `ms`: waiting for decoded pictures, and drawing them small plus features (diagnostics). */
  decodeMs?: number;
  drawMs?: number;
}

/** The clip's sound level: one dBFS value per `stepTicks` from `startTick` (timeline ticks), as it plays (speed, trims, volume). */
export interface LevelResult {
  env: Float32Array;
  startTick: number;
  stepTicks: number;
  ms: number;
}

export type AnalysisErrorCode = "no_picture" | "no_audio" | "unsupported" | "too_long" | "cancelled" | "offline" | "failed";

export class AnalysisError extends Error {
  constructor(readonly code: AnalysisErrorCode, message: string) {
    super(message);
    this.name = "AnalysisError";
  }
}

export interface AnalysisOptions {
  signal?: AbortSignal;
  /** 0..1 as the job goes. */
  onProgress?: (done: number) => void;
}

export interface AnalysisApi {
  scenes(input: SceneInput, opts?: AnalysisOptions): Promise<SceneResult>;
  levels(input: AnalysisInput, opts?: AnalysisOptions): Promise<LevelResult>;
}

/** Longest clip analysed, seconds (20 minutes, like beat detection). */
export const MAX_ANALYSIS_SECONDS = 20 * 60;
