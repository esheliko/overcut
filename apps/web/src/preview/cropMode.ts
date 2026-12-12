import { useSyncExternalStore } from "react";

/**
 * M5 B0-26: the on-picture crop tool. While a clip id is set here the preview's handles for that clip crop it (its edges and corners pull the crop
 * in and out) instead of moving, scaling and rotating it, and the phone's Edit sheet shows the short Crop panel. The phone strip's Crop sets it; the
 * Crop panel clears it when it closes (Done, the sheet closing, another clip selected).
 */
let current: string | null = null;
const subs = new Set<() => void>();
export function setCropMode(clip: string | null): void {
  if (current === clip) return;
  current = clip;
  for (const f of subs) f();
}
export const cropModeClip = (): string | null => current;
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export function useCropMode(): string | null { return useSyncExternalStore(subscribe, cropModeClip, () => null); }

/** One edge drag of the crop tool, in the picture's own axes: `ax`, `ay` are how far the pointer moved along the picture's width and height as a
 *  share of its shown size. Returns the new crop (left, top, right, bottom), each kept in 0..0.95 and leaving at least 5 % of the picture. Pure. */
export function cropDrag(start: { l: number; t: number; r: number; b: number }, edges: { l?: boolean; t?: boolean; r?: boolean; b?: boolean }, ax: number, ay: number): { l: number; t: number; r: number; b: number } {
  const MAX = 0.95;
  let { l, t, r, b } = start;
  if (edges.l) l = Math.min(Math.max(0, start.l + ax), MAX - r);
  if (edges.r) r = Math.min(Math.max(0, start.r - ax), MAX - l);
  if (edges.t) t = Math.min(Math.max(0, start.t + ay), MAX - b);
  if (edges.b) b = Math.min(Math.max(0, start.b - ay), MAX - t);
  return { l, t, r, b };
}

/** The shapes a crop can snap to in one tap, as width / height (null: free). */
export const CROP_RATIOS = [null, 16 / 9, 9 / 16, 1, 4 / 5] as const;
export const RATIO_NAME: Record<string, string> = { free: "crop.ratio.free", "1.778": "16:9", "0.563": "9:16", "1.000": "1:1", "0.800": "4:5" };
export const keyOf = (r: number | null) => (r === null ? "free" : r.toFixed(3));

/** The centred crop that gives a picture of `pic` (width / height) the shape `ratio`; free = no crop. Pure. */
export function cropToRatio(pic: number, ratio: number | null): { crop_left: number; crop_top: number; crop_right: number; crop_bottom: number } {
  if (ratio === null || !(pic > 0) || !(ratio > 0)) return { crop_left: 0, crop_top: 0, crop_right: 0, crop_bottom: 0 };
  if (pic > ratio) { const side = (1 - ratio / pic) / 2; return { crop_left: side, crop_top: 0, crop_right: side, crop_bottom: 0 }; }
  const side = (1 - pic / ratio) / 2;
  return { crop_left: 0, crop_top: side, crop_right: 0, crop_bottom: side };
}
