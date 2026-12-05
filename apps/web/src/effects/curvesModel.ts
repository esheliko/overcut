/**
 * Curves (M4 T1-03b, `crates/fx/effects/curves`): four tone curves (master, red, green, blue), each through four points at input 0, 1/3, 2/3 and
 * 1. The points are ordinary effect values, so they keyframe and undo like any other. Pure maths shared with the editor's drawing; tested in
 * `tests/unit/curves-model.test.ts`. Keep `curveAt` in step with `curve()` in `effect.wgsl`.
 */
export const CURVES_EFFECT = "overcut.curves";
export const CURVE_CHANNELS = ["m", "r", "g", "b"] as const;
export type CurveChannel = (typeof CURVE_CHANNELS)[number];
/** Input position of each of a curve's four points. */
export const CURVE_X = [0, 1 / 3, 2 / 3, 1] as const;
/** Flat-list slot of channel `c`'s point `i` (the manifest lists master, red, green, blue, four points each). */
export const curveSlot = (c: CurveChannel, i: number): number => CURVE_CHANNELS.indexOf(c) * 4 + i;
/** A straight line: the neutral values of one curve. */
export const IDENTITY_CURVE: readonly number[] = [0, 1 / 3, 2 / 3, 1];

const tangent = (a: number, b: number): number => (a * b > 1e-9 ? (2 * a * b) / (a + b) : 0);

/** Output of the monotone cubic through `y` (four values) at input `x` 0..1. */
export function curveAt(y: readonly number[], x: number): number {
  const [y0, y1, y2, y3] = [y[0] ?? 0, y[1] ?? 1 / 3, y[2] ?? 2 / 3, y[3] ?? 1];
  const h = 1 / 3;
  const d0 = (y1 - y0) / h;
  const d1 = (y2 - y1) / h;
  const d2 = (y3 - y2) / h;
  const m = [d0, tangent(d0, d1), tangent(d1, d2), d2];
  const xc = Math.min(1, Math.max(0, x));
  const seg = Math.min(Math.floor(xc * 3), 2);
  const t = xc * 3 - seg;
  const t2 = t * t;
  const t3 = t2 * t;
  const ya = [y0, y1, y2][seg]!;
  const yb = [y1, y2, y3][seg]!;
  return (2 * t3 - 3 * t2 + 1) * ya + (t3 - 2 * t2 + t) * h * m[seg]! + (-2 * t3 + 3 * t2) * yb + (t3 - t2) * h * m[seg + 1]!;
}

/** SVG path of a curve drawn in a `size` x `size` box (y up), through `steps` segments. */
export function curvePath(y: readonly number[], size: number, steps = 48): string {
  let d = "";
  for (let i = 0; i <= steps; i++) {
    const x = i / steps;
    const v = Math.min(1, Math.max(0, curveAt(y, x)));
    d += `${i === 0 ? "M" : "L"}${(x * size).toFixed(2)} ${((1 - v) * size).toFixed(2)}`;
  }
  return d;
}

/** True when every point of the curve is where a straight line puts it (within half a percent). */
export const isIdentityCurve = (y: readonly number[]): boolean => IDENTITY_CURVE.every((v, i) => Math.abs((y[i] ?? v) - v) < 0.005);
