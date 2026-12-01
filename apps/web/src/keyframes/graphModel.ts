/**
 * Pure math of the keyframe graph editor (M2-048 rest, `docs/features/keyframes.md`): the view (time and value to pixels and back, fit, zoom),
 * the curve as an SVG path, the bezier handles of a segment and their inverse, and hit testing. No DOM, no React: unit-tested in
 * `tests/unit/keyframe-graph.test.ts`. Times are clip-relative integer ticks (ADR 0010), values the engine's units (fractions, degrees).
 *
 * A segment's CSS `cubic-bezier(x1, y1, x2, y2)` maps progress in time to progress in value, so in (time, value) space the segment is the cubic
 * from (t0, v0) to (t1, v1) with control points (t0 + x1 dt, v0 + y1 dv) and (t0 + x2 dt, v0 + y2 dv). The view is affine, so the same cubic in
 * pixels is exactly the drawn curve (one SVG `C` per segment, no sampling) and dragging a control point is the inverse map.
 */
import type { Easing, Keyframe } from "@app/engine-client";

export interface View {
  /** Visible time range (ticks) and value range (engine units, v0 at the bottom). */
  t0: number;
  t1: number;
  v0: number;
  v1: number;
  /** Size of the drawing in px; `pad` keeps keys at the edges fully visible (and their touch targets inside). */
  w: number;
  h: number;
  pad: number;
}

export const toX = (vw: View, t: number): number => vw.pad + ((t - vw.t0) / (vw.t1 - vw.t0)) * (vw.w - 2 * vw.pad);
export const toY = (vw: View, v: number): number => vw.h - vw.pad - ((v - vw.v0) / (vw.v1 - vw.v0)) * (vw.h - 2 * vw.pad);
export const fromX = (vw: View, x: number): number => vw.t0 + ((x - vw.pad) / (vw.w - 2 * vw.pad)) * (vw.t1 - vw.t0);
export const fromY = (vw: View, y: number): number => vw.v0 + ((vw.h - vw.pad - y) / (vw.h - 2 * vw.pad)) * (vw.v1 - vw.v0);

/** Point of the cubic with end points 0 and 1 and control values `a`, `b` at parameter `s`. */
const cubic = (a: number, b: number, s: number): number => 3 * a * s * (1 - s) * (1 - s) + 3 * b * s * s * (1 - s) + s * s * s;

/** Eased progress at time progress `x` (0..1) for one easing; bisection on x(s) (monotonic because x1, x2 are in [0, 1]). Display only. */
export function ease(e: Easing | undefined, x: number): number {
  if (!e || e.kind === "linear") return x;
  if (e.kind === "hold") return x >= 1 ? 1 : 0;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 48; i++) {
    const mid = (lo + hi) / 2;
    if (cubic(e.x1, e.x2, mid) < x) lo = mid;
    else hi = mid;
  }
  return cubic(e.y1, e.y2, (lo + hi) / 2);
}

/** Lowest and highest value the curve reaches between its keys (bezier overshoot included; the engine clamps it on evaluation, the graph shows it). */
export function curveRange(keys: readonly Keyframe[]): [number, number] | null {
  if (keys.length === 0) return null;
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i]!;
    lo = Math.min(lo, k.v);
    hi = Math.max(hi, k.v);
    const n = keys[i + 1];
    if (!n || k.easing?.kind !== "bezier") continue;
    for (let j = 1; j < 16; j++) {
      const v = k.v + (n.v - k.v) * cubic(k.easing.y1, k.easing.y2, j / 16);
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
  }
  return [lo, hi];
}

/**
 * The view that shows the whole clip (`duration` ticks) and every value of the curve with a margin. A flat curve (or a property with no keys)
 * gets `minSpan` of value range around it, so a key dragged up or down has room to go.
 */
export function fitView(keys: readonly Keyframe[], duration: number, staticValue: number, minSpan: number, w: number, h: number, pad: number): View {
  const r = curveRange(keys) ?? [staticValue, staticValue];
  let [lo, hi] = r;
  if (hi - lo < minSpan) {
    const mid = (lo + hi) / 2;
    lo = mid - minSpan / 2;
    hi = mid + minSpan / 2;
  } else {
    const m = (hi - lo) * 0.1;
    lo -= m;
    hi += m;
  }
  return { t0: 0, t1: Math.max(1, duration), v0: lo, v1: hi, w, h, pad };
}

/** Zoom the time axis by `factor` (> 1 = closer) around time `at`, never wider than [0, `duration`] and never closer than `minSpan` ticks. */
export function zoomTime(vw: View, factor: number, at: number, duration: number, minSpan: number): View {
  const full = Math.max(1, duration);
  const span = Math.min(full, Math.max(minSpan, (vw.t1 - vw.t0) / factor));
  const k = (at - vw.t0) / (vw.t1 - vw.t0);
  let t0 = at - k * span;
  t0 = Math.min(full - span, Math.max(0, t0));
  return { ...vw, t0, t1: t0 + span };
}

/** Pan the time axis by `dt` ticks within [0, `duration`]. */
export function panTime(vw: View, dt: number, duration: number): View {
  const span = vw.t1 - vw.t0;
  const t0 = Math.min(Math.max(1, duration) - span, Math.max(0, vw.t0 + dt));
  return { ...vw, t0, t1: t0 + span };
}

const f = (n: number): string => (Math.round(n * 100) / 100).toString();

/** The whole curve as one SVG path in view pixels: flat before the first key and after the last, then one piece per segment (exact cubics). */
export function curvePath(vw: View, keys: readonly Keyframe[], staticValue: number): string {
  const left = Math.min(vw.t0, 0);
  const right = vw.t1;
  if (keys.length === 0) return `M${f(toX(vw, left))} ${f(toY(vw, staticValue))}H${f(toX(vw, right))}`;
  const k0 = keys[0]!;
  let d = `M${f(toX(vw, left))} ${f(toY(vw, k0.v))}H${f(toX(vw, k0.t))}`;
  for (let i = 0; i + 1 < keys.length; i++) {
    const a = keys[i]!;
    const b = keys[i + 1]!;
    const e = a.easing;
    if (e?.kind === "hold") d += `H${f(toX(vw, b.t))}V${f(toY(vw, b.v))}`;
    else if (e?.kind === "bezier") {
      const dt = b.t - a.t;
      const dv = b.v - a.v;
      d += `C${f(toX(vw, a.t + e.x1 * dt))} ${f(toY(vw, a.v + e.y1 * dv))} ${f(toX(vw, a.t + e.x2 * dt))} ${f(toY(vw, a.v + e.y2 * dv))} ${f(toX(vw, b.t))} ${f(toY(vw, b.v))}`;
    } else d += `L${f(toX(vw, b.t))} ${f(toY(vw, b.v))}`;
  }
  const last = keys[keys.length - 1]!;
  return `${d}H${f(toX(vw, Math.max(right, last.t)))}`;
}

/** A segment's easing as bezier numbers: linear is the straight cubic (1/3, 2/3); hold has no handles (null). */
export function asBezier(e: Easing | undefined): { x1: number; y1: number; x2: number; y2: number } | null {
  if (!e || e.kind === "linear") return { x1: 1 / 3, y1: 1 / 3, x2: 2 / 3, y2: 2 / 3 };
  if (e.kind === "hold") return null;
  return { x1: e.x1, y1: e.y1, x2: e.x2, y2: e.y2 };
}

/** Value span a handle's `y` is measured against: the segment's change, or (flat segment) a share of the view so the handle can still be seen and dragged. */
export const segmentSpan = (vw: View, dv: number): number => (dv !== 0 ? dv : (vw.v1 - vw.v0) / 4);

export type HandleEnd = "out" | "in";
export interface Handle {
  /** Index of the key the segment starts at (the key whose easing it is). */
  seg: number;
  end: HandleEnd;
  /** Handle position (ticks, value) and the key it hangs from. */
  t: number;
  v: number;
  fromT: number;
  fromV: number;
}

/** The handles shown for key `i`: its outgoing segment's first handle and its incoming segment's second one (hold segments have none). */
export function handlesOf(vw: View, keys: readonly Keyframe[], i: number): Handle[] {
  const out: Handle[] = [];
  const k = keys[i];
  if (!k) return out;
  const n = keys[i + 1];
  const outB = n ? asBezier(k.easing) : null;
  if (n && outB) {
    const span = segmentSpan(vw, n.v - k.v);
    out.push({ seg: i, end: "out", t: k.t + outB.x1 * (n.t - k.t), v: k.v + outB.y1 * span, fromT: k.t, fromV: k.v });
  }
  const p = keys[i - 1];
  const inB = p ? asBezier(p.easing) : null;
  if (p && inB) {
    const span = segmentSpan(vw, k.v - p.v);
    out.push({ seg: i - 1, end: "in", t: p.t + inB.x2 * (k.t - p.t), v: p.v + inB.y2 * span, fromT: k.t, fromV: k.v });
  }
  return out;
}

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));
const round = (x: number): number => Math.round(x * 1e4) / 1e4; // stored numbers stay short and the preset names keep matching

/**
 * The easing of segment `seg` after its `end` handle is dragged to (`t`, `v`): x is clamped to [0, 1] (CSS rule, the engine refuses other
 * values), y is free (overshoot). The other handle keeps its place. Null when the segment does not exist or is a hold.
 */
export function dragHandle(vw: View, keys: readonly Keyframe[], seg: number, end: HandleEnd, t: number, v: number): Easing | null {
  const a = keys[seg];
  const b = keys[seg + 1];
  const cur = asBezier(a?.easing);
  if (!a || !b || !cur) return null;
  const x = round(clamp01((t - a.t) / (b.t - a.t)));
  const y = round((v - a.v) / segmentSpan(vw, b.v - a.v));
  return end === "out" ? { kind: "bezier", x1: x, y1: y, x2: cur.x2, y2: cur.y2 } : { kind: "bezier", x1: cur.x1, y1: cur.y1, x2: x, y2: y };
}

export type Hit = { kind: "key"; i: number } | { kind: "handle"; h: Handle } | null;

/** What is under (`px`, `py`): handles first (they sit on top), then the nearest key, each within `radius` px (22 = a 44 px touch target). */
export function hitTest(vw: View, keys: readonly Keyframe[], handles: readonly Handle[], px: number, py: number, radius: number): Hit {
  const d2 = (x: number, y: number) => (x - px) * (x - px) + (y - py) * (y - py);
  const r2 = radius * radius;
  let best: Hit = null;
  let bd = Infinity;
  for (const h of handles) {
    const d = d2(toX(vw, h.t), toY(vw, h.v));
    if (d <= r2 && d < bd) { bd = d; best = { kind: "handle", h }; }
  }
  if (best) return best;
  keys.forEach((k, i) => {
    const d = d2(toX(vw, k.t), toY(vw, k.v));
    if (d <= r2 && d < bd) { bd = d; best = { kind: "key", i }; }
  });
  return best;
}

/**
 * Where a dragged key may go: snapped to whole frames (`frame` ticks), at least one frame after the previous key and before the next one (keys
 * cannot pass or sit on each other, ADR 0015), inside [0, `duration`].
 */
export function clampKeyTime(keys: readonly Keyframe[], i: number, t: number, frame: number, duration: number): number {
  const lo = i > 0 ? keys[i - 1]!.t + frame : 0;
  const hi = i + 1 < keys.length ? keys[i + 1]!.t - frame : Math.max(0, duration);
  const snapped = Math.round(t / frame) * frame;
  return Math.round(Math.min(Math.max(snapped, lo), Math.max(lo, hi)));
}
