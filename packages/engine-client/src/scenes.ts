/**
 * Scene detection for "Split into scenes" (AI-11, `docs/features/scenes-silence.md`). Pure: no DOM, no decoder. The analysis Worker
 * (`analysis-worker.ts`) draws each analysed frame to a tiny RGBA picture (`SCENE_W` x `SCENE_H`) and hands it to `sceneFeatures`; the
 * features of the whole clip go to `findSceneCuts`, which returns the frames where a new scene starts.
 *
 * Three kinds of scene change are found:
 * - hard cuts: one frame differs from the one before much more than its neighbours do (an adaptive threshold, so a pan or a shaky walk,
 *   which change every frame a little, do not count), and the frames after it still differ from the frames before it (a camera flash or a
 *   one-frame glitch does not count);
 * - dissolves: a frame half a second on differs from one half a second back, and the frame between is their blend (a pan is not a blend);
 * - fades through black (or white): a short run of flat dark frames between two lit stretches; the cut goes in the middle of the run.
 * A night scene that stays dark is never cut: a dip has to be short and have light on both sides.
 */

/** The tiny picture each analysed frame is drawn to. */
export const SCENE_W = 32;
export const SCENE_H = 18;
const GW = 16;
const GH = 9;
const YB = 16;
const CB = 8;

/** One analysed frame: a 16x9 luma grid (0..255), a luma/chroma histogram (16 + 8 + 8 bins, each part summing to 1), mean luma (0..1) and how flat it is. */
export interface SceneFeature {
  grid: Uint8Array;
  hist: Float32Array;
  luma: number;
  /** Standard deviation of the grid's luma, 0..1. */
  spread: number;
}

/** The features of an RGBA picture of `SCENE_W` x `SCENE_H` (straight alpha ignored). */
export function sceneFeatures(rgba: Uint8Array | Uint8ClampedArray, w = SCENE_W, h = SCENE_H): SceneFeature {
  const grid = new Uint8Array(GW * GH);
  const sum = new Float32Array(GW * GH);
  const cnt = new Uint16Array(GW * GH);
  const hist = new Float32Array(YB + CB + CB);
  const n = w * h;
  let total = 0;
  for (let y = 0; y < h; y++) {
    const gy = Math.min(GH - 1, Math.floor((y * GH) / h));
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const r = rgba[p]!, g = rgba[p + 1]!, b = rgba[p + 2]!;
      const Y = 0.299 * r + 0.587 * g + 0.114 * b;
      const U = -0.169 * r - 0.331 * g + 0.5 * b + 128;
      const V = 0.5 * r - 0.419 * g - 0.081 * b + 128;
      hist[Math.min(YB - 1, Math.floor(Y / (256 / YB)))]! += 1;
      hist[YB + Math.min(CB - 1, Math.max(0, Math.floor(U / (256 / CB))))]! += 1;
      hist[YB + CB + Math.min(CB - 1, Math.max(0, Math.floor(V / (256 / CB))))]! += 1;
      const gi = gy * GW + Math.min(GW - 1, Math.floor((x * GW) / w));
      sum[gi]! += Y;
      cnt[gi]! += 1;
      total += Y;
    }
  }
  for (let i = 0; i < hist.length; i++) hist[i]! /= n;
  let mean = 0;
  for (let i = 0; i < grid.length; i++) { grid[i] = Math.round(sum[i]! / Math.max(1, cnt[i]!)); mean += grid[i]!; }
  mean /= grid.length;
  let v = 0;
  for (let i = 0; i < grid.length; i++) v += (grid[i]! - mean) ** 2;
  return { grid, hist, luma: total / n / 255, spread: Math.sqrt(v / grid.length) / 255 };
}

/**
 * Histogram distance, 0 (same) .. 1: the earth mover's distance of each part (luma, then the two chroma parts), so a fade or a light change,
 * which slides every pixel a little, reads small, and a new place, which moves the mass far, reads large.
 */
function histDist(a: Float32Array, b: Float32Array): number {
  const emd = (from: number, bins: number) => {
    let ca = 0, cb = 0, s = 0;
    for (let i = from; i < from + bins - 1; i++) { ca += a[i]!; cb += b[i]!; s += Math.abs(ca - cb); }
    return s / (bins - 1);
  };
  return Math.min(1, (emd(0, YB) + emd(YB, CB) + emd(YB + CB, CB)) * 1.5);
}

/** Mean absolute luma difference of two grids, scaled so a big change reads ~1. */
function gridDist(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < GW * GH; i++) s += Math.abs(a[i]! - b[i]!);
  return Math.min(1, s / (GW * GH) / 64);
}

/** How different two frames are, 0..1: half colour make-up, half where the light is. */
export function frameDistance(a: SceneFeature, b: SceneFeature): number {
  return 0.5 * histDist(a.hist, b.hist) + 0.5 * gridDist(a.grid, b.grid);
}

/** The mean of frames `[from, to)` as one feature (for the before/after check of a hard cut). */
function meanOf(f: readonly SceneFeature[], from: number, to: number): { grid: Float32Array; hist: Float32Array } {
  const grid = new Float32Array(GW * GH);
  const hist = new Float32Array(YB + 2 * CB);
  const n = Math.max(1, to - from);
  for (let i = from; i < to; i++) {
    const x = f[i]!;
    for (let k = 0; k < grid.length; k++) grid[k]! += x.grid[k]! / n;
    for (let k = 0; k < hist.length; k++) hist[k]! += x.hist[k]! / n;
  }
  return { grid, hist };
}

export interface SceneOptions {
  /** Analysed frames per second (the sequence's frame rate). */
  fps: number;
  /** Shortest scene kept, seconds (closer cuts keep the stronger one). Default 0.6. */
  minSceneSec?: number;
  /** 0.5 (fewer cuts) .. 2 (more cuts); scales every threshold. Default 1. */
  sensitivity?: number;
}

export interface SceneCut {
  /** Index of the first frame of the new scene. */
  frame: number;
  kind: "cut" | "dissolve" | "fade";
  /** 0..1, how sure. */
  strength: number;
}

const HARD_MIN = 0.3;
const HARD_RATIO = 2.6;
const DISSOLVE_MIN = 0.32;
const DARK = 0.09;
const FLAT = 0.06;
const LIT = 0.16;

/** The frames where a new scene starts, ascending. Frame 0 is never one (it starts the first scene). */
export function findSceneCuts(f: readonly SceneFeature[], opts: SceneOptions): SceneCut[] {
  const n = f.length;
  if (n < 3) return [];
  const fps = Math.max(1, opts.fps);
  const sens = Math.min(2, Math.max(0.5, opts.sensitivity ?? 1));
  const hardMin = HARD_MIN / sens, hardRatio = 1 + (HARD_RATIO - 1) / sens, dissolveMin = DISSOLVE_MIN / sens;
  const d = new Float32Array(n);
  for (let i = 1; i < n; i++) d[i] = frameDistance(f[i - 1]!, f[i]!);
  const cuts: SceneCut[] = [];
  const W = Math.max(4, Math.round(fps * 0.5));
  const K = Math.max(2, Math.min(6, Math.round(fps / 5)));
  // Hard cuts.
  for (let i = 1; i < n; i++) {
    const di = d[i]!;
    if (di < hardMin) continue;
    if ((i > 1 && d[i - 1]! > di) || (i + 1 < n && d[i + 1]! >= di)) continue;
    let s = 0, c = 0;
    for (let j = Math.max(1, i - W); j <= Math.min(n - 1, i + W); j++) if (Math.abs(j - i) > 1) { s += d[j]!; c++; }
    const local = c ? s / c : 0;
    if (di < hardRatio * local + 0.02) continue;
    // Frames after differ from frames before (not a flash or a one-frame glitch).
    const a = meanOf(f, Math.max(0, i - K), i), b = meanOf(f, i, Math.min(n, i + K));
    const v = 0.5 * histDist(a.hist, b.hist) + 0.5 * gridDist(a.grid, b.grid);
    if (v < Math.max(0.5 * di, 0.7 * hardMin)) continue;
    cuts.push({ frame: i, kind: "cut", strength: Math.min(1, di) });
  }
  const nearHard = (i: number, r: number) => cuts.some((c) => c.kind === "cut" && Math.abs(c.frame - i) <= r);
  // Dissolves: a large change across +-H frames whose middle frame is the blend of its ends.
  const H = Math.max(3, Math.round(fps * 0.4));
  const L = new Float32Array(n);
  const blendErr = new Float32Array(n).fill(1);
  for (let i = H; i + H < n; i++) {
    const p = f[i - H]!, q = f[i + H]!, m = f[i]!;
    L[i] = frameDistance(p, q);
    let e = 0, span = 0;
    for (let k = 0; k < GW * GH; k++) { const mid = (p.grid[k]! + q.grid[k]!) / 2; e += Math.abs(m.grid[k]! - mid); span += Math.abs(p.grid[k]! - q.grid[k]!); }
    blendErr[i] = span > 0 ? e / span : 1;
  }
  for (let i = H; i + H < n; i++) {
    const li = L[i]!;
    if (li < dissolveMin || blendErr[i]! > 0.3) continue;
    let peak = true;
    for (let j = i - H; j <= i + H && peak; j++) if (j !== i && (L[j]! > li || (L[j] === li && j < i))) peak = false;
    if (!peak || nearHard(i, 2 * H)) continue;
    // Every frame step inside is small (it is gradual), the ends themselves are steady.
    let maxStep = 0;
    for (let j = i - H + 1; j <= i + H; j++) maxStep = Math.max(maxStep, d[j]!);
    if (maxStep >= hardMin) continue;
    // A fade from or to black (or white) is a blend with a flat picture: the dip rule below places it, and a fade in or out at the clip's ends is no cut.
    const flat = (x: SceneFeature) => x.spread < FLAT && (x.luma < DARK || x.luma > 0.94);
    if (flat(f[i]!) || flat(f[i - H]!) || flat(f[i + H]!)) continue;
    cuts.push({ frame: i, kind: "dissolve", strength: Math.min(1, li) });
  }
  // Fades through black (or white): a short run of flat frames, dark (or bright), with light on both sides.
  const flatDark = (x: SceneFeature) => x.luma < DARK && x.spread < FLAT;
  const flatWhite = (x: SceneFeature) => x.luma > 0.94 && x.spread < FLAT;
  const maxRun = Math.round(fps * 4), minRun = Math.max(2, Math.round(fps * 0.1)), look = Math.round(fps * 1.5);
  for (const isFlat of [flatDark, flatWhite]) {
    for (let i = 0; i < n; ) {
      if (!isFlat(f[i]!)) { i++; continue; }
      let j = i;
      while (j < n && isFlat(f[j]!)) j++;
      // [i, j) is the run. Skip one touching the clip's ends (a fade in at the start, a fade out at the end) or too long (a dark scene).
      if (i > 0 && j < n && j - i >= minRun && j - i <= maxRun) {
        let before = false, after = false;
        for (let k = Math.max(0, i - look); k < i; k++) if (isFlat === flatDark ? f[k]!.luma >= LIT : f[k]!.luma <= 0.8) before = true;
        for (let k = j; k < Math.min(n, j + look); k++) if (isFlat === flatDark ? f[k]!.luma >= LIT : f[k]!.luma <= 0.8) after = true;
        const mid = Math.floor((i + j) / 2);
        if (before && after && !cuts.some((c) => c.frame >= i - 2 && c.frame <= j + 2)) cuts.push({ frame: Math.max(1, mid), kind: "fade", strength: 0.6 });
      }
      i = j;
    }
  }
  // Shortest scene: of two cuts closer than that, the stronger stays.
  cuts.sort((a, b) => a.frame - b.frame);
  const minGap = Math.max(1, Math.round((opts.minSceneSec ?? 0.6) * fps));
  const kept: SceneCut[] = [];
  for (const c of cuts) {
    const last = kept[kept.length - 1];
    if (last && c.frame - last.frame < minGap) { if (c.strength > last.strength) kept[kept.length - 1] = c; continue; }
    kept.push(c);
  }
  return kept.filter((c) => c.frame > 0 && c.frame < n);
}

/** Luma samples averaged per tiny pixel in each direction (a plain nearest pick flickers on fine detail). */
const YUV_SUB = 3;

/**
 * 8-bit 4:2:0 planes (I420: Y, U, V; NV12: Y, interleaved UV) of a `w` x `h` picture, as `VideoFrame.copyTo` lays them out, to RGBA of
 * `SCENE_W` x `SCENE_H` in `out`: each tiny pixel averages a 3 x 3 grid of samples, BT.601 limited range to RGB. Close enough for the scene
 * features (the same conversion for every frame of a clip); the analysis Worker uses it instead of drawing each frame through a canvas.
 */
export function yuvToTiny<T extends Uint8Array | Uint8ClampedArray>(buf: Uint8Array, layout: readonly { offset: number; stride: number }[], nv12: boolean, w: number, h: number, out: T): T {
  const yL = layout[0]!, uL = layout[1]!, vL = nv12 ? layout[1]! : layout[2]!;
  const n = YUV_SUB * YUV_SUB;
  for (let ty = 0; ty < SCENE_H; ty++) {
    for (let tx = 0; tx < SCENE_W; tx++) {
      let ys = 0, us = 0, vs = 0;
      for (let j = 0; j < YUV_SUB; j++) {
        const sy = Math.min(h - 1, Math.floor(((ty * YUV_SUB + j + 0.5) * h) / (SCENE_H * YUV_SUB)));
        const cy = sy >> 1;
        for (let i = 0; i < YUV_SUB; i++) {
          const sx = Math.min(w - 1, Math.floor(((tx * YUV_SUB + i + 0.5) * w) / (SCENE_W * YUV_SUB)));
          const cx = sx >> 1;
          ys += buf[yL.offset + sy * yL.stride + sx]!;
          if (nv12) {
            const o = uL.offset + cy * uL.stride + cx * 2;
            us += buf[o]!; vs += buf[o + 1]!;
          } else {
            us += buf[uL.offset + cy * uL.stride + cx]!;
            vs += buf[vL.offset + cy * vL.stride + cx]!;
          }
        }
      }
      const Y = 1.164 * (ys / n - 16), U = us / n - 128, V = vs / n - 128;
      const q = (ty * SCENE_W + tx) * 4;
      out[q] = clamp8(Y + 1.596 * V);
      out[q + 1] = clamp8(Y - 0.392 * U - 0.813 * V);
      out[q + 2] = clamp8(Y + 2.017 * U);
      out[q + 3] = 255;
    }
  }
  return out;
}
const clamp8 = (x: number) => (x < 0 ? 0 : x > 255 ? 255 : Math.round(x));
