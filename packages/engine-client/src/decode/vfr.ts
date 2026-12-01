/**
 * VFR policy (ADR 0017), the TypeScript twin of `app-media`'s `FrameTable` (crates/media/src/vfr.rs): the picture shown at source time `t` is the
 * last one whose timestamp is not after `t + tolerance`, the tolerance being a quarter of the median frame step capped at 4 ms. It absorbs container
 * timestamp rounding (1/30 s stored as 33, 67, 100 ms made frame step repeat a picture every third step, audit FMT-5) and never reaches a real
 * neighbouring picture. Both sides are checked against the same vectors (tests/fixtures/vfr-contract.json).
 */

/** 4 ms in ticks. */
export const VFR_TOLERANCE_CAP_TICKS = 2_822_400;
/** 4 ms in microseconds. */
export const VFR_TOLERANCE_CAP_US = 4_000;

/** A quarter of the median positive step of ascending timestamps, capped at `cap` (same unit); 0 with fewer than two. */
export function vfrTolerance(sorted: ArrayLike<number>, cap: number): number {
  const all = new Float64Array(Math.max(0, sorted.length - 1));
  let n = 0;
  for (let i = 1; i < sorted.length; i++) {
    const s = sorted[i]! - sorted[i - 1]!;
    if (s > 0) all[n++] = s;
  }
  if (n === 0) return 0;
  const steps = all.subarray(0, n).sort(); // typed-array sort is numeric
  return Math.min(Math.floor(steps[n >> 1]! / 4), cap);
}

/** Last index whose timestamp is not after `t + tolerance` (ascending `sorted`, same unit as `t`); 0 before the first. */
export function frameAt(sorted: ArrayLike<number>, t: number, tolerance: number): number {
  const limit = t + tolerance;
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid]! <= limit) lo = mid + 1;
    else hi = mid;
  }
  return Math.max(0, lo - 1);
}
