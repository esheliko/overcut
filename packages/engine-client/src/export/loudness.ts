/**
 * Export loudness (T1-09) and the master limiter (T1-07), `docs/features/loudness.md`. The pipeline runs every exported sample through
 * `MasterStage` (normalization gain, then the limiter the preview also runs); with `ExportSettings.loudness` it first measures the mix
 * (BS.1770, `audio-loudness.ts`) to pick that gain. Stored in the export settings, never in the project.
 */
import { correctGainDb, fromDb, LoudnessMeter, normalizeGainDb, toDb } from "../audio-loudness";
import { DEFAULT_CEILING_DB, Limiter } from "../audio-limiter";

/** Integrated targets the export dialog offers, by platform family (LUFS). */
export const LOUDNESS_TARGETS = { web: -14, podcast: -16, broadcast: -23, /** M5P-19: US TV (ATSC A/85) */ ustv: -24 } as const;
export type LoudnessTargetId = keyof typeof LOUDNESS_TARGETS;
export const DEFAULT_LOUDNESS_TARGET = LOUDNESS_TARGETS.web;

/**
 * Limiter ceiling when the file's sound is AAC or Opus (lane AP). The limiter holds the mix at -1 dBTP *before* the encoder; a lossy encoder then
 * overshoots by a few tenths of a dB (measured on the built app: a WAV of the same mix peaks at -1.1 dBTP, its Opus file at -0.9). 0.5 dB of
 * headroom keeps the decoded file under -1 dBTP, the level streaming sites and phones expect. Lossless files keep the -1 dBTP ceiling.
 */
export const LOSSY_CEILING_DB = DEFAULT_CEILING_DB - 0.5;

export interface LoudnessSettings {
  /** Integrated loudness to land at, LUFS (-14 web, -16 podcasts, -23 broadcast). */
  target: number;
}

/** What normalization measured and did (in `ExportStats.loudness`). */
export interface LoudnessReport {
  target: number;
  /** Integrated loudness of the mix as made (LUFS; null for silence). */
  measured: number | null;
  /** True peak of the mix as made (dBTP; null for silence). */
  truePeakDb: number | null;
  /** Gain applied before the limiter (dB). */
  gainDb: number;
  /** Measuring passes run before encoding (1, or 2 when the limiter had to work and the gain was corrected). */
  passes: number;
}

/** Normalization gain, then the master limiter (or a hard clip at full scale when the limiter is off). Planar stereo, in place, delayed by `latency`. */
export class MasterStage {
  private readonly gain: number;
  private readonly limiter?: Limiter;

  constructor(rate: number, gainDb = 0, limiter = true, ceilingDb = DEFAULT_CEILING_DB) {
    this.gain = fromDb(gainDb);
    if (limiter) this.limiter = new Limiter(rate, ceilingDb);
  }

  get latency(): number { return this.limiter?.latency() ?? 0; }

  /** Smallest limiter gain since the last call (1 = untouched). */
  takeReduction(): number { return this.limiter?.takeReduction() ?? 1; }

  /** `planar` = `frames` left samples then `frames` right samples. */
  process(planar: Float32Array, frames: number): void {
    const g = this.gain;
    if (g !== 1) for (let i = 0; i < frames * 2; i++) planar[i] = planar[i]! * g;
    if (this.limiter) {
      this.limiter.process(planar.subarray(0, frames), planar.subarray(frames, frames * 2));
      return;
    }
    for (let i = 0; i < frames * 2; i++) {
      const v = planar[i]!;
      if (v > 1) planar[i] = 1;
      else if (v < -1) planar[i] = -1;
    }
  }
}

/** Reads `frames` samples of the raw mix starting at export sample `start` into planar `out` (silence past the end). */
export type MixRange = (start: number, frames: number, out: Float32Array) => Promise<void>;

const BLOCK = 2048 * 8;

/**
 * Measures the whole mix: pass 1 as made; when the gain that reaches `target` would push the true peak over the ceiling, pass 2 runs that gain
 * through the limiter and corrects for the loudness the limiter took off. `onProgress` gets 0..1 over all passes.
 */
export async function measureForTarget(total: number, rate: number, target: number, mix: MixRange, check: () => void, onProgress: (f: number) => void, ceilingDb = DEFAULT_CEILING_DB): Promise<LoudnessReport> {
  const buf = new Float32Array(BLOCK * 2);
  const pass = async (stage: MasterStage | null, part: number, parts: number): Promise<LoudnessMeter> => {
    const meter = new LoudnessMeter(rate);
    const lat = stage?.latency ?? 0;
    for (let at = 0; at < total + lat; at += BLOCK) {
      check();
      const n = Math.min(BLOCK, total + lat - at);
      const out = buf.subarray(0, n * 2);
      await mix(at, n, out);
      stage?.process(out, n);
      // The limiter's first `lat` output samples are its start-up silence: skip them.
      const from = Math.max(0, lat - at);
      if (from < n) meter.push(out.subarray(0, n), out.subarray(n, n * 2), from, n);
      onProgress((part + Math.min(1, (at + n) / (total + lat))) / parts);
    }
    return meter;
  };
  const first = await pass(null, 0, 1);
  const measured = first.integrated();
  const tp = toDb(first.truePeak());
  let gainDb = normalizeGainDb(measured, target);
  let passes = 1;
  if (Number.isFinite(measured) && tp + gainDb > ceilingDb) {
    const second = await pass(new MasterStage(rate, gainDb, true, ceilingDb), 1, 2);
    gainDb = correctGainDb(gainDb, second.integrated(), target);
    passes = 2;
  }
  onProgress(1);
  return { target, measured: Number.isFinite(measured) ? measured : null, truePeakDb: Number.isFinite(tp) ? tp : null, gainDb, passes };
}
