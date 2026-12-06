/** Pure logic of speed ramps (M4 T3-03, `docs/features/speed-ramps.md`): presets, point edits and the ops that carry a ramp.
 *  The engine owns the time map (`crates/model/src/ramp.rs`, integers only); this file only builds and shows ramps. */
import type { Clip, Op, RampPoint, SpeedRamp } from "@app/engine-client";

export const MIN_POINTS = 2;
export const MAX_POINTS = 4;
export const AT_ONE = 1000;
export const MIN_PACE = 10;
export const MAX_PACE = 8000;

const p = (at: number, speed: number, smooth = false): RampPoint => (smooth ? { at, speed, smooth } : { at, speed });

/** The presets, as pace relative to the clip's own average (1000 = average). Ids match `ramp.preset.<id>` in the strings. */
export const RAMP_PRESETS: readonly { id: string; points: RampPoint[] }[] = [
  { id: "easeIn", points: [p(0, 200, true), p(1000, 1800)] },
  { id: "easeOut", points: [p(0, 1800, true), p(1000, 200)] },
  { id: "bullet", points: [p(0, 3000, true), p(300, 80), p(700, 80, true), p(1000, 3000)] },
  { id: "montage", points: [p(0, 500, true), p(330, 2500, true), p(660, 500, true), p(1000, 2500)] },
  { id: "hero", points: [p(0, 1200, true), p(500, 150, true), p(1000, 1200)] },
];

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

/** The pace (relative, 1 = average) the ramp has `u` of the way through the clip (`0..=1`); the same easing the engine integrates. */
export function paceAt(r: SpeedRamp, u: number): number {
  const at = clamp(u, 0, 1) * AT_ONE;
  const pts = r.points;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]!, b = pts[i + 1]!;
    if (at <= b.at || i === pts.length - 2) {
      const x = clamp((at - a.at) / (b.at - a.at), 0, 1);
      const k = a.smooth ? x * x * (3 - 2 * x) : x;
      return (a.speed + (b.speed - a.speed) * k) / 1000;
    }
  }
  return 1;
}

/** The ramp the engine accepts: 2 to 4 points, the ends at 0 and 1000, in order, pace in range, no easing after the last point. */
export function isValidRamp(r: SpeedRamp): boolean {
  const q = r.points;
  if (q.length < MIN_POINTS || q.length > MAX_POINTS) return false;
  if (q[0]!.at !== 0 || q[q.length - 1]!.at !== AT_ONE || q[q.length - 1]!.smooth) return false;
  return q.every((x, i) => Number.isInteger(x.at) && Number.isInteger(x.speed) && x.speed >= MIN_PACE && x.speed <= MAX_PACE && (i === 0 || x.at > q[i - 1]!.at));
}

/** Change point `i`: its pace, easing and (for a middle point) its place, kept between its neighbours. The ends keep their place. */
export function setPoint(r: SpeedRamp, i: number, patch: Partial<RampPoint>): SpeedRamp {
  const pts = r.points.map((x) => ({ ...x }));
  const cur = pts[i];
  if (!cur) return r;
  const last = pts.length - 1;
  if (patch.speed !== undefined) cur.speed = clamp(Math.round(patch.speed), MIN_PACE, MAX_PACE);
  if (patch.at !== undefined && i > 0 && i < last) cur.at = clamp(Math.round(patch.at), pts[i - 1]!.at + 1, pts[i + 1]!.at - 1);
  if (patch.smooth !== undefined && i < last) cur.smooth = patch.smooth;
  if (!cur.smooth) delete cur.smooth;
  return { points: pts };
}

/** A new point in the middle of the widest gap, at the pace the curve has there (so adding changes nothing you see). Null at 4 points. */
export function addPoint(r: SpeedRamp): SpeedRamp | null {
  if (r.points.length >= MAX_POINTS) return null;
  let gap = 0;
  let best = 0, at = 0;
  for (let i = 1; i < r.points.length; i++) {
    const w = r.points[i]!.at - r.points[i - 1]!.at;
    if (w > best) { best = w; gap = i - 1; at = Math.round((r.points[i]!.at + r.points[i - 1]!.at) / 2); }
  }
  if (best < 2) return null;
  const speed = clamp(Math.round(paceAt(r, at / AT_ONE) * 1000), MIN_PACE, MAX_PACE);
  const pts = r.points.map((x) => ({ ...x }));
  pts.splice(gap + 1, 0, { at, speed, ...(pts[gap]!.smooth ? { smooth: true } : {}) });
  return { points: pts };
}

/** Take a middle point out (the ends stay). Null when `i` is an end. */
export function removePoint(r: SpeedRamp, i: number): SpeedRamp | null {
  if (i <= 0 || i >= r.points.length - 1) return null;
  return { points: r.points.filter((_, k) => k !== i).map((x) => ({ ...x })) };
}

/** The preset a ramp equals, or null for an edited ("custom") one. */
export function presetOf(r: SpeedRamp | null | undefined): string | null {
  if (!r) return null;
  const same = (a: RampPoint[], b: RampPoint[]): boolean => a.length === b.length && a.every((x, i) => x.at === b[i]!.at && x.speed === b[i]!.speed && !!x.smooth === !!b[i]!.smooth);
  return RAMP_PRESETS.find((x) => same(x.points, r.points))?.id ?? null;
}

/** One `set_clip_ramp` per member of the group (picture and its sound: the sound goes silent while a ramp is set, so the two stay in step).
 *  `null` takes the ramp off. */
export const rampOps = (group: readonly Clip[], ramp: SpeedRamp | null): Op[] =>
  group.map((c) => ({ op: "set_clip_ramp", clip: c.id, ...(ramp ? { ramp } : {}) }));
