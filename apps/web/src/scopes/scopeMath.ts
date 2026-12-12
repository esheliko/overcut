/**
 * The maths of the video scopes (M4 T2-05, `docs/features/scopes.md`). Pure, no DOM: it runs in the preview Worker on a small downsampled copy of the
 * presented frame (long side <= 256) and is unit tested on known frames (`tests/unit/scope-math.test.ts`).
 *
 * Values are the display-referred 8-bit codes the preview shows (what a person sees), not linear light. Luma is Rec. 709 (the project's colour
 * space); chroma is Cb/Cr from the same matrix, full range.
 */

/** Waveform columns are the picture's columns (at most 256), rows are the 256 luma codes. */
export const LEVELS = 256;
/** The vectorscope grid is VEC x VEC cells over Cb, Cr in -0.5..0.5. */
export const VEC = 128;

export interface ScopeStats {
  /** Pixels counted. */
  pixels: number;
  /** Share of pixels (0..1) whose luma is at or above `CLIP_HIGH` / at or below `CLIP_LOW`. */
  highlightsClipped: number;
  shadowsCrushed: number;
  /** Mean luma 0..1. */
  meanLuma: number;
  /** Mean saturation 0..1 (chroma length over its maximum at that luma, HSV style): 0 = grey. */
  meanSaturation: number;
  /** Darkest and brightest luma code seen. */
  minLuma: number;
  maxLuma: number;
}

export interface ScopeData {
  width: number;
  height: number;
  /** `width x 256` counts, row 0 = luma 255 at the top (as drawn), column = picture column. */
  waveform: Uint16Array;
  /** RGB parade (M5 CI-01): `3 * width x 256` counts, the red, green and blue waveforms side by side (column `c * width + x`), row 0 = code 255. */
  parade: Uint16Array;
  /** `VEC x VEC` counts, x = Cb, y = Cr (up = more red). */
  vector: Uint32Array;
  /** 256 bins each. */
  hist: { r: Uint32Array; g: Uint32Array; b: Uint32Array; luma: Uint32Array };
  stats: ScopeStats;
}

/** Greys must land on the centre cell however the float sums round. */
const EPS = 1e-6;
export const CLIP_HIGH = 253;
export const CLIP_LOW = 2;

export const luma709 = (r: number, g: number, b: number): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Cb and Cr in -0.5..0.5 (BT.709, full range) from 0..255 codes. */
export function chroma709(r: number, g: number, b: number): { cb: number; cr: number } {
  const y = luma709(r, g, b);
  return { cb: (b - y) / 255 / 1.8556, cr: (r - y) / 255 / 1.5748 };
}

/** Reads `rgba` (width x height, 4 bytes a pixel) once and builds every scope. Transparent pixels count as black. */
export function computeScopes(rgba: ArrayLike<number>, width: number, height: number): ScopeData {
  const waveform = new Uint16Array(width * LEVELS);
  const parade = new Uint16Array(3 * width * LEVELS), pw = 3 * width;
  const vector = new Uint32Array(VEC * VEC);
  const hr = new Uint32Array(LEVELS), hg = new Uint32Array(LEVELS), hb = new Uint32Array(LEVELS), hy = new Uint32Array(LEVELS);
  let hi = 0, lo = 0, sumY = 0, sumS = 0, minY = 255, maxY = 0;
  const n = width * height;
  for (let p = 0; p < n; p++) {
    const o = p * 4;
    const a = rgba[o + 3]! / 255;
    const r = rgba[o]! * a, g = rgba[o + 1]! * a, b = rgba[o + 2]! * a;
    const y = luma709(r, g, b);
    const yc = Math.min(255, Math.round(y));
    const x = p % width;
    waveform[(255 - yc) * width + x]!++;
    const rr = Math.min(255, Math.round(r)), gg = Math.min(255, Math.round(g)), bb = Math.min(255, Math.round(b));
    parade[(255 - rr) * pw + x]!++; parade[(255 - gg) * pw + width + x]!++; parade[(255 - bb) * pw + 2 * width + x]!++;
    hr[Math.round(r)]!++; hg[Math.round(g)]!++; hb[Math.round(b)]!++; hy[yc]!++;
    const cb = (b - y) / 255 / 1.8556, cr = (r - y) / 255 / 1.5748;
    const vx = Math.min(VEC - 1, Math.max(0, Math.floor((cb + 0.5) * VEC + EPS)));
    const vy = Math.min(VEC - 1, Math.max(0, Math.floor((0.5 - cr) * VEC + EPS)));
    vector[vy * VEC + vx]!++;
    if (yc >= CLIP_HIGH) hi++;
    if (yc <= CLIP_LOW) lo++;
    sumY += y;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    sumS += mx > 0 ? (mx - mn) / mx : 0;
    if (yc < minY) minY = yc;
    if (yc > maxY) maxY = yc;
  }
  const d = Math.max(1, n);
  return {
    width, height, waveform, parade, vector, hist: { r: hr, g: hg, b: hb, luma: hy },
    stats: { pixels: n, highlightsClipped: hi / d, shadowsCrushed: lo / d, meanLuma: sumY / d / 255, meanSaturation: sumS / d, minLuma: n ? minY : 0, maxLuma: n ? maxY : 0 },
  };
}

/**
 * Turns counts into RGBA pixels (a phosphor-like glow, brighter for more pixels, a square-root curve so faint traces still show) in `out`
 * (`w x h x 4`, written in place: the caller keeps one buffer). `tint(x, y)` picks the trace colour for a cell (default a light green).
 */
export function renderDensity(counts: ArrayLike<number>, w: number, h: number, out: Uint8ClampedArray, tint?: (x: number, y: number) => readonly [number, number, number]): void {
  let max = 1;
  for (let i = 0; i < counts.length; i++) if (counts[i]! > max) max = counts[i]!;
  const k = 1 / Math.sqrt(Math.min(max, 64)); // saturate at 64 hits so one bright line is not dimmed by one dense cell
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = counts[y * w + x]!;
      const o = (y * w + x) * 4;
      if (c === 0) { out[o] = out[o + 1] = out[o + 2] = 0; out[o + 3] = 0; continue; }
      const v = Math.min(1, Math.sqrt(c) * k);
      const [r, g, b] = tint ? tint(x, y) : [120, 255, 150];
      out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = Math.round(70 + 185 * v);
    }
  }
}

/** The parade's trace colour: the left third is red, the middle green, the right blue. `w` is the whole image width (3 x the picture's columns). */
export const paradeTint = (w: number) => (x: number): readonly [number, number, number] => (x < w / 3 ? [255, 90, 90] : x < (2 * w) / 3 ? [76, 217, 100] : [90, 150, 255]);

/** The vectorscope's cell colour: the hue that cell stands for, so the trace reads as colour. */
export function vectorTint(x: number, y: number): readonly [number, number, number] {
  const cb = (x + 0.5) / VEC - 0.5, cr = 0.5 - (y + 0.5) / VEC;
  const yy = 0.6;
  const r = yy + 1.5748 * cr, b = yy + 1.8556 * cb;
  const g = (yy - 0.2126 * r - 0.0722 * b) / 0.7152;
  const c = (v: number) => Math.round(Math.min(1, Math.max(0, v * 0.6 + 0.4)) * 255);
  return [c(r), c(g), c(b)];
}

export interface ScopeSummary {
  /** Percent, whole numbers. */
  highlights: number;
  shadows: number;
  brightness: number;
  saturation: number;
}

/** The numbers the screen-reader text and the panel's caption use ("highlights clipped 2%"). Anything above 0 but below 1% shows as 1 so it is not hidden. */
export function summarise(s: ScopeStats): ScopeSummary {
  const pct = (v: number) => (v > 0 && v < 0.005 ? 1 : Math.round(v * 100));
  return { highlights: pct(s.highlightsClipped), shadows: pct(s.shadowsCrushed), brightness: Math.round(s.meanLuma * 100), saturation: Math.round(s.meanSaturation * 100) };
}

/** What the worker sends back for one frame (rendered images are RGBA, drawn as they are). */
export interface ScopeFrame {
  /** The picture the scopes were made from (sequence frame size, for the caption). */
  source: { width: number; height: number };
  waveform: { width: number; height: number; rgba: Uint8ClampedArray<ArrayBuffer> };
  vector: { width: number; height: number; rgba: Uint8ClampedArray<ArrayBuffer> };
  parade: { width: number; height: number; rgba: Uint8ClampedArray<ArrayBuffer> };
  hist: { r: Uint32Array; g: Uint32Array; b: Uint32Array; luma: Uint32Array };
  stats: ScopeStats;
  /** Milliseconds the Worker spent from capture to result (measurement). */
  ms: number;
}
