/**
 * Beat detection for a music clip (M3 T3-03, `docs/features/markers.md` "Beat markers"): `openBeats().detect(...)` mixes the one clip to
 * 11 025 Hz mono in a Worker (`beats-worker.ts`, the export mixer: speed and trims as they play) and runs the Rust detector
 * (`app_audio::beats`) there, so nothing heavy runs on the UI thread. The desktop webview runs the same Worker and wasm module, like every
 * other audio DSP (stretch, noise reduction, presets): the PCM never crosses IPC.
 */

/** The clip to analyse: the project as JSON, its sequence, the clip, and the files of the media it plays. */
export interface BeatInput {
  projectJson: string;
  sequence: string;
  clip: string;
  sources: Record<string, Blob>;
}

/** Tempo and beats of the clip. `beats`: timeline ticks inside the clip, ascending. */
export interface BeatResult {
  bpm: number;
  beats: number[];
  /** Seconds of sound analysed, the mix time and the detection time (ms). */
  seconds: number;
  mixMs: number;
  detectMs: number;
}

export type BeatErrorCode = "no_audio" | "no_beat" | "cancelled" | "failed";

export class BeatError extends Error {
  constructor(readonly code: BeatErrorCode, message: string) {
    super(message);
    this.name = "BeatError";
  }
}

export interface BeatsApi {
  detect(input: BeatInput, opts?: { signal?: AbortSignal }): Promise<BeatResult>;
}

/** Rate the clip is mixed down to (Hz): `app_audio::beats::BEAT_RATE`. */
export const BEAT_RATE = 11_025;
