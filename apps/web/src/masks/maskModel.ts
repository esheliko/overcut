/**
 * Pure helpers for masks (M4 T2-02, `docs/features/masks.md`): ops, presets, the numbers of a mask at the playhead, and the geometry the
 * on-canvas handles need. No React here; tested in `tests/unit/masks-model.test.ts`.
 */
import type { Animated, Clip, Mask, MaskShape, Op } from "@app/engine-client";
import { placeLayer } from "@app/engine-client";
import { editedValue, toggledKey, valueAt } from "../effects/effectsModel";
import { valuesOf } from "../inspector/transformModel";

/** The limits of the engine (`app_model::MAX_MASKS`, `MAX_POLYGON_POINTS`). */
export const MAX_MASKS = 8;
export const MAX_POINTS = 10;
export const MIN_POINTS = 3;

export type NumKey = "x" | "y" | "width" | "height" | "rotation" | "feather" | "opacity";
export const NUM_KEYS: readonly NumKey[] = ["x", "y", "width", "height", "rotation", "feather", "opacity"];
export const NUM_DEFAULT: Record<NumKey, number> = { x: 0.5, y: 0.5, width: 0.5, height: 0.5, rotation: 0, feather: 0, opacity: 1 };

/** The shapes the "Add mask" row offers. `triangle` and `star` are polygons made here; the engine has only rectangle, ellipse and polygon. */
export type MaskPreset = "rectangle" | "ellipse" | "triangle" | "star";
export const PRESETS: readonly MaskPreset[] = ["rectangle", "ellipse", "triangle", "star"];

/** A five-pointed star in the shape's own box (-0.5..0.5), ten corners alternating outer and inner. */
export const STAR: number[][] = Array.from({ length: 10 }, (_, i) => {
  const r = i % 2 === 0 ? 0.5 : 0.21;
  const a = -Math.PI / 2 + (i * Math.PI) / 5;
  return [Number((r * Math.cos(a)).toFixed(4)), Number((r * Math.sin(a)).toFixed(4))];
});
export const TRIANGLE: number[][] = [[0, -0.5], [0.5, 0.5], [-0.5, 0.5]];

export function shapeOf(p: MaskPreset): MaskShape {
  if (p === "rectangle" || p === "ellipse") return { kind: p };
  return { kind: "polygon", points: (p === "star" ? STAR : TRIANGLE).map((q) => [...q]) };
}

/** A fresh mask over the middle half of the picture. */
export const newMask = (id: string, shape: MaskShape): Mask => ({ id, shape });

/** After the last: the engine clamps (`usize`, 32 bits in WebAssembly). */
const END = 1_000_000;
export const addMaskOp = (clip: string, mask: Mask, at = END): Op => ({ op: "add_mask", clip, at, mask });
export const removeMaskOp = (clip: string, mask: string): Op => ({ op: "remove_mask", clip, mask });
export const moveMaskOp = (clip: string, mask: string, to: number): Op => ({ op: "move_mask", clip, mask, to });
export const setMaskOp = (clip: string, mask: Mask): Op => ({ op: "set_mask", clip, mask });

/** The animated value of one number (an absent one is the default). */
export const animatedOf = (m: Mask, k: NumKey): Animated => m[k] ?? { value: NUM_DEFAULT[k] };
export const numberOf = (m: Mask, k: NumKey, rel: number): number => valueAt(animatedOf(m, k), rel);

/** `m` with number `k` set to `v` at the playhead (a key when it is animated, else the plain value). */
export const withNumber = (m: Mask, k: NumKey, v: number, rel: number, tol: number): Mask => ({ ...m, [k]: editedValue(animatedOf(m, k), v, rel, tol) });
/** `m` with the key diamond of number `k` toggled at the playhead. */
export const withToggledKey = (m: Mask, k: NumKey, rel: number, tol: number): Mask => ({ ...m, [k]: toggledKey(animatedOf(m, k), rel, tol) });
export const isAnimated = (m: Mask, k: NumKey): boolean => (m[k]?.keys?.length ?? 0) > 0;

/** Allowed range of each number in the UI (the engine clamps what it draws; sizes and feather never go negative). */
export const RANGE: Record<NumKey, { min: number; max: number; step: number; scale: number; unit: string }> = {
  x: { min: -0.5, max: 1.5, step: 0.005, scale: 100, unit: "%" },
  y: { min: -0.5, max: 1.5, step: 0.005, scale: 100, unit: "%" },
  width: { min: 0.01, max: 2, step: 0.005, scale: 100, unit: "%" },
  height: { min: 0.01, max: 2, step: 0.005, scale: 100, unit: "%" },
  rotation: { min: -180, max: 180, step: 1, scale: 1, unit: "°" },
  feather: { min: 0, max: 0.5, step: 0.002, scale: 100, unit: "%" },
  opacity: { min: 0, max: 1, step: 0.01, scale: 100, unit: "%" },
};
export const clampNum = (k: NumKey, v: number): number => Math.min(RANGE[k].max, Math.max(RANGE[k].min, v));

/** A polygon with a corner added after corner `after` (halfway to the next one), or `null` at the limit. Not a polygon: unchanged. */
export function withCorner(m: Mask, after: number): Mask | null {
  const s = m.shape;
  if (s.kind !== "polygon" || s.points.length >= MAX_POINTS) return null;
  const a = s.points[after % s.points.length]!, b = s.points[(after + 1) % s.points.length]!;
  const points = [...s.points.slice(0, after + 1), [(a[0]! + b[0]!) / 2, (a[1]! + b[1]!) / 2], ...s.points.slice(after + 1)];
  return { ...m, shape: { kind: "polygon", points } };
}
/** A polygon without corner `i`, or `null` when only three are left. */
export function withoutCorner(m: Mask, i: number): Mask | null {
  const s = m.shape;
  if (s.kind !== "polygon" || s.points.length <= MIN_POINTS) return null;
  return { ...m, shape: { kind: "polygon", points: s.points.filter((_, n) => n !== i) } };
}
export function withPoint(m: Mask, i: number, p: [number, number]): Mask {
  const s = m.shape;
  if (s.kind !== "polygon") return m;
  const lim = (v: number) => Math.min(4, Math.max(-4, v));
  return { ...m, shape: { kind: "polygon", points: s.points.map((q, n) => (n === i ? [lim(p[0]), lim(p[1])] : q)) } };
}

/** A freehand outline: the clicked points (0..1 of the picture) as a polygon over the whole picture. Needs 3 to 10 points. */
export function freehandMask(id: string, pts: readonly { x: number; y: number }[]): Mask | null {
  if (pts.length < MIN_POINTS || pts.length > MAX_POINTS) return null;
  return { id, shape: { kind: "polygon", points: pts.map((p) => [Number((p.x - 0.5).toFixed(4)), Number((p.y - 0.5).toFixed(4))]) }, width: { value: 1 }, height: { value: 1 } };
}

/** Where the clip's visible picture sits on the canvas, in canvas pixels: centre, size and turn (radians). What a mask's 0..1 coordinates refer to. */
export interface PictureBox { cx: number; cy: number; w: number; h: number; angle: number }
export function pictureBox(clip: Clip, rel: number, canvas: { width: number; height: number }, picture: { width: number; height: number } | undefined): PictureBox {
  const tr = clip.transform;
  const v = valuesOf(tr, rel);
  const display = picture ?? canvas;
  const p = placeLayer(
    { position: [v.position_x, v.position_y], scale: [v.scale_x, v.scale_y], rotation: v.rotation, anchor: [tr?.anchor_x?.value ?? 0, tr?.anchor_y?.value ?? 0], crop: [v.crop_left, v.crop_top, v.crop_right, v.crop_bottom], flip: [!!tr?.flip_h, !!tr?.flip_v], fit: tr?.fit ?? "contain" },
    display,
    canvas,
  );
  const w = display.width * p.scale[0], h = display.height * p.scale[1];
  const [l, t, r, b] = p.crop;
  const [s, c] = [Math.sin(p.angle), Math.cos(p.angle)];
  const [ox, oy] = [(l - r) * 0.5 * w, (t - b) * 0.5 * h];
  return { cx: p.center[0] + ox * c - oy * s, cy: p.center[1] + ox * s + oy * c, w: Math.max(0.001, w * (1 - l - r)), h: Math.max(0.001, h * (1 - t - b)), angle: p.angle };
}

/** A canvas-pixel point in the picture's own 0..1 coordinates (the inverse of the picture's placement). */
export function toPicture(box: PictureBox, px: number, py: number): { x: number; y: number } {
  const [s, c] = [Math.sin(box.angle), Math.cos(box.angle)];
  const dx = px - box.cx, dy = py - box.cy;
  return { x: 0.5 + (dx * c + dy * s) / box.w, y: 0.5 + (-dx * s + dy * c) / box.h };
}

/** A picture point (0..1) in the mask's own box (-0.5..0.5 each way, before its size): what a polygon corner stores. */
export function toMaskLocal(v: { x: number; y: number; width: number; height: number; rotation: number }, picture: { w: number; h: number }, p: { x: number; y: number }): [number, number] {
  const a = (v.rotation * Math.PI) / 180;
  const dx = (p.x - v.x) * picture.w, dy = (p.y - v.y) * picture.h;
  const lx = dx * Math.cos(a) + dy * Math.sin(a), ly = -dx * Math.sin(a) + dy * Math.cos(a);
  return [lx / Math.max(1e-6, v.width * picture.w), ly / Math.max(1e-6, v.height * picture.h)];
}
