import type { AudioSegment, DuckSpan } from "./types";

/** The part of a segment the envelope needs (`out_start` and the duck fields only for a music track's ducking). */
export type GainSegment = Pick<AudioSegment, "gain" | "fade_in" | "fade_out" | "clip_len" | "clip_offset"> &
  Partial<Pick<AudioSegment, "out_start" | "duck" | "duck_attack" | "duck_release">>;

/**
 * How far down (`0..=1`) music is at window sample `o`: 1 inside a voice span, a straight ramp from 0 over the `attack` samples before it and
 * back to 0 over the `release` samples after it, the largest over all spans. The twin of `app_timeline::duck_depth` (M3 T2-02, `docs/features/mixer.md`).
 */
export function duckDepth(spans: readonly DuckSpan[], attack: number, release: number, o: number): number {
  let d = 0;
  for (const s of spans) {
    let v: number;
    if (o < s.start) {
      const before = s.start - o;
      v = before >= attack ? 0 : Math.fround(1 - Math.fround(before / attack));
    } else if (o < s.end) {
      return 1;
    } else {
      const after = o - s.end + 1;
      v = after >= release ? 0 : Math.fround(1 - Math.fround(after / release));
    }
    if (v > d) d = v;
  }
  return d;
}

/**
 * The gain of output sample `i` of a segment: the clip's volume times a **linear** fade envelope (0 to 1 over `fade_in` samples from the
 * clip's first sample, 1 to 0 over `fade_out` samples ending at its last). The twin of `AudioSegment::gain_at` in `crates/timeline`
 * (`docs/features/clip-audio.md`); preview and export both call this, and `tests/unit/audio-gain.test.ts` checks it against the engine's values.
 */
export function segmentGain(seg: GainSegment, i: number, spans?: readonly DuckSpan[]): number {
  const g = envelope(seg, i);
  const duck = seg.duck ?? 1;
  if (duck === 1 || !spans || spans.length === 0) return g;
  // A music track under the voice (`AudioSegment::gain_ducked`): `duck^depth`, linear in dB.
  const d = duckDepth(spans, seg.duck_attack ?? 0, seg.duck_release ?? 0, (seg.out_start ?? 0) + i);
  if (d <= 0) return g;
  return Math.fround(g * (d >= 1 ? duck : Math.fround(Math.pow(duck, d))));
}

function envelope(seg: GainSegment, i: number): number {
  const fi = seg.fade_in;
  const fo = seg.fade_out;
  if (fi === 0 && fo === 0) return seg.gain;
  const k = seg.clip_offset + i;
  let e = 1;
  if (k < fi) e = k / fi;
  const left = Math.max(0, seg.clip_len - 1 - k);
  if (left < fo) e = Math.min(e, left / fo);
  return seg.gain * Math.fround(e);
}

/** Bounds of a track's mixer gain (`Track.gain_db`, `docs/features/mixer.md`); the bottom is "-inf" (silent). Twins of `app_model`'s. */
export const MIN_TRACK_GAIN_DB = -60;
export const MAX_TRACK_GAIN_DB = 12;

/**
 * The linear factor of a mixer gain: `10^(db/20)`, 0 at or under `MIN_TRACK_GAIN_DB`. The twin of `app_model::track_gain_linear`; the engine
 * already multiplies it into every `AudioSegment.gain`, so the mixers never apply it again (this is for meters and readouts).
 */
export function trackGainLinear(db: number): number {
  return db <= MIN_TRACK_GAIN_DB ? 0 : Math.fround(Math.pow(10, db / 20));
}
