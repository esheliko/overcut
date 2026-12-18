/**
 * Quiet-part finding for "Remove silent parts" (AI-07, silence only; `docs/features/scenes-silence.md`). Pure: the analysis Worker mixes the
 * clip alone to mono (`mixClipMono`, the export mixer) and turns it into a level envelope (`levelEnvelope`); the editor then finds the quiet
 * stretches for whatever "how quiet" the person picks (`quietSpans`), live, without decoding again.
 */

/** Length of one envelope step, seconds. */
export const LEVEL_STEP_SEC = 0.02;
/** Quietest level the envelope reports (dBFS): digital silence reads this, not minus infinity. */
export const LEVEL_FLOOR_DB = -100;

/** RMS level of each `LEVEL_STEP_SEC` step of `mono`, dBFS (a full-scale sine reads -3). The last partial step counts as a step. */
export function levelEnvelope(mono: Float32Array, rate: number): Float32Array {
  const step = Math.max(1, Math.round(rate * LEVEL_STEP_SEC));
  const n = Math.ceil(mono.length / step);
  const out = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const a = k * step, b = Math.min(mono.length, a + step);
    let s = 0;
    for (let i = a; i < b; i++) s += mono[i]! * mono[i]!;
    const rms = Math.sqrt(s / Math.max(1, b - a));
    out[k] = rms > 0 ? Math.max(LEVEL_FLOOR_DB, 20 * Math.log10(rms)) : LEVEL_FLOOR_DB;
  }
  return out;
}

const percentile = (sorted: Float32Array, p: number): number => sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(p * (sorted.length - 1))))]!;

/** Slider range of "how quiet" (dBFS). */
export const QUIET_MIN_DB = -60;
export const QUIET_MAX_DB = -20;

/**
 * A sensible "quiet" level for this clip: a little above its background noise (the quiet tenth), and well below its talking (the loud
 * tenth). A phone video in a room has noise near -50 dB and talk near -20 dB, so this lands near -40 dB. Clamped to the slider's range.
 */
export function suggestQuietDb(env: Float32Array): number {
  if (env.length === 0) return -40;
  const s = Float32Array.from(env).sort();
  const floor = percentile(s, 0.1), loud = percentile(s, 0.9);
  const gap = loud - floor;
  const at = gap < 12 ? floor + gap / 2 : floor + Math.min(14, Math.max(6, gap * 0.3));
  return Math.round(Math.min(QUIET_MAX_DB - 4, Math.max(QUIET_MIN_DB + 5, at)));
}

export interface QuietOptions {
  /** Steps below this level (dBFS) are quiet. */
  thresholdDb: number;
  /** Shortest quiet stretch that counts, seconds. Default 0.7. */
  minSec?: number;
  /** Sound kept on each side of a cut next to sound, seconds, so words are not clipped. Default 0.15. */
  padSec?: number;
  /** Louder steps inside a quiet stretch that are ignored (a click, a breath), seconds. Default 0.06. */
  blipSec?: number;
}

/**
 * Quiet stretches of the envelope as `[from, to)` in seconds from its start, ascending, already shrunk by `padSec` where they meet sound
 * (a stretch at the very start or end keeps its edge there). Stretches shorter than `minSec` before padding are left out.
 */
export function quietSpans(env: Float32Array, opts: QuietOptions): [number, number][] {
  const minSteps = Math.max(1, Math.round((opts.minSec ?? 0.7) / LEVEL_STEP_SEC));
  const pad = opts.padSec ?? 0.15;
  const blip = Math.max(0, Math.round((opts.blipSec ?? 0.06) / LEVEL_STEP_SEC));
  const n = env.length;
  const out: [number, number][] = [];
  let i = 0;
  while (i < n) {
    if (env[i]! >= opts.thresholdDb) { i++; continue; }
    let j = i;
    // Extend while quiet, stepping over short loud blips that have quiet after them.
    for (;;) {
      while (j < n && env[j]! < opts.thresholdDb) j++;
      let k = j;
      while (k < n && k - j < blip && env[k]! >= opts.thresholdDb) k++;
      if (k > j && k < n && k - j <= blip && env[k]! < opts.thresholdDb) { j = k; continue; }
      break;
    }
    if (j - i >= minSteps) {
      const a = i === 0 ? 0 : i * LEVEL_STEP_SEC + pad;
      const b = j >= n ? n * LEVEL_STEP_SEC : j * LEVEL_STEP_SEC - pad;
      if (b - a > 0.05) out.push([a, b]);
    }
    i = j;
  }
  return out;
}
