/** Pure parts of the Effects check on /diagnostics (M4 lane G, docs/features/effects-check.md): frame statistics, the verdicts and the plain-text report. */
import { summarize } from "./stats";

/** What the device must reach with four stacked effects on 1080p: 60 fps on a laptop or desktop, 30 fps on a phone (`pointer: coarse`). */
export const FX_BAR = { laptopFps: 60, phoneFps: 30, /** fps may be this share under the bar (display rounding). */ slack: 0.95, tolerance: 2 } as const;

export interface PerfRun {
  backend: string;
  adapter: string;
  accum: string;
  width: number;
  height: number;
  seconds: number;
  frames: number;
  fps: number;
  p50: number;
  p95: number;
  max: number;
  /** Frames that took more than 1.5 display intervals. */
  dropped: number;
  /** CPU time in `present` (command recording and submit), p95 ms. */
  submitP95: number;
  errors: number;
  targetFps: number;
  coarse: boolean;
  /** The same stack plus a feathered ellipse mask and a polygon mask (M4 T2-02). */
  masked: boolean;
}

/** `times`: rAF timestamps in ms (one per presented frame); `submit`: ms spent in each `present` call. */
export function perfStats(times: readonly number[], submit: readonly number[]): Pick<PerfRun, "frames" | "seconds" | "fps" | "p50" | "p95" | "max" | "dropped" | "submitP95"> {
  const gaps = times.slice(1).map((t, i) => t - times[i]!);
  const s = summarize(gaps);
  const span = times.length > 1 ? (times[times.length - 1]! - times[0]!) / 1000 : 0;
  return {
    frames: times.length,
    seconds: Math.round(span * 10) / 10,
    fps: span > 0 ? Math.round((gaps.length / span) * 10) / 10 : 0,
    p50: s.p50,
    p95: s.p95,
    max: s.max,
    dropped: gaps.filter((g) => g > 1.5 * (s.p50 || 16.7)).length,
    submitP95: summarize(submit).p95,
  };
}

export type Verdict = "pass" | "fail";
/** A golden backend's verdict: "skip" when the device has no adapter for it (nothing to judge), never for a run that started and failed. */
export type GoldVerdict = Verdict | "skip";
export const judgePerf = (r: Pick<PerfRun, "fps" | "targetFps" | "errors">): Verdict => (r.errors === 0 && r.fps >= r.targetFps * FX_BAR.slack ? "pass" : "fail");

export interface GoldScene { name: string; max: number }
export interface GoldRun {
  backend: string;
  adapter: string;
  accum: string;
  scenes: GoldScene[];
  errors: number;
  firstMs: number;
  steadyMs: number;
  /** Set when the backend could not run at all. */
  error?: string;
  /** Set when the device has no adapter for this backend (e.g. a phone whose GPU Chrome keeps off WebGPU): reported, not a failure. */
  skipped?: string;
}
export const worstScene = (g: GoldRun): GoldScene | null => g.scenes.reduce<GoldScene | null>((w, s) => (!w || s.max > w.max ? s : w), null);
export const judgeGold = (g: GoldRun): GoldVerdict =>
  g.skipped ? "skip" : !g.error && g.errors === 0 && g.scenes.length > 0 && g.scenes.every((s) => s.max <= FX_BAR.tolerance) ? "pass" : "fail";

/** True for the engine's "no adapter" errors (wgpu: "No suitable graphics adapter found; ... webgpu found no adapters"): the backend never started. */
export const isNoAdapter = (error: string): boolean => /no suitable graphics adapter|found no adapters|no adapter/i.test(error);

/** Largest per-channel difference between two RGBA8 buffers; a size mismatch is 255. */
export function maxDiff(a: Uint8Array, b: Uint8Array): number {
  if (a.length !== b.length) return 255;
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i]! - b[i]!));
  return m;
}

/** Decodes an 8-bit RGBA, non-interlaced PNG (what the `png` crate writes for the goldens) without the canvas: that would premultiply alpha and change pixels. */
export async function decodePng(bytes: Uint8Array): Promise<{ width: number; height: number; rgba: Uint8Array }> {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let i = 8, width = 0, height = 0;
  const idat: Uint8Array[] = [];
  while (i + 8 <= bytes.length) {
    const n = dv.getUint32(i), type = String.fromCharCode(...bytes.subarray(i + 4, i + 8)), body = bytes.subarray(i + 8, i + 8 + n);
    if (type === "IHDR") {
      width = dv.getUint32(i + 8);
      height = dv.getUint32(i + 12);
      if (body[8] !== 8 || body[9] !== 6 || body[12] !== 0) throw new Error("only 8-bit RGBA PNGs, not interlaced");
    } else if (type === "IDAT") idat.push(body);
    i += 12 + n;
  }
  const joined = new Uint8Array(idat.reduce((s, c) => s + c.length, 0));
  idat.reduce((o, c) => (joined.set(c, o), o + c.length), 0);
  const raw = new Uint8Array(await new Response(new Blob([joined]).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer());
  const stride = width * 4, out = new Uint8Array(stride * height);
  for (let y = 0, p = 0; y < height; y++) {
    const f = raw[p++]!, row = y * stride, up = row - stride;
    for (let x = 0; x < stride; x++, p++) {
      const a = x >= 4 ? out[row + x - 4]! : 0, b = y > 0 ? out[up + x]! : 0, c = x >= 4 && y > 0 ? out[up + x - 4]! : 0;
      const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
      const pred = f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : f === 4 ? (pa <= pb && pa <= pc ? a : pb <= pc ? b : c) : 0;
      out[row + x] = (raw[p]! + pred) & 255;
    }
  }
  return { width, height, rgba: out };
}

export interface FxDevice { ua: string; cores: number | null; webgpu: boolean }

/** The plain-text report the owner pastes back. */
export function fxReport(perf: PerfRun | null, golds: GoldRun[], d: FxDevice, app: { name: string; version: string }, masked: PerfRun | null = null): string {
  const L: string[] = [`${app.name} ${app.version} effects check`, `device: ${d.cores ?? "?"} cores, WebGPU ${d.webgpu ? "present" : "absent"}, ${d.ua}`];
  if (perf) {
    L.push(
      `PERF ${judgePerf(perf)}: ${perf.fps} fps (bar ${perf.targetFps}, ${perf.coarse ? "phone" : "laptop"}), p50 ${perf.p50} ms, p95 ${perf.p95} ms, max ${perf.max} ms, dropped ${perf.dropped}/${perf.frames}, submit p95 ${perf.submitP95} ms, GPU errors ${perf.errors}`,
      `  ${perf.width}x${perf.height}, 4 effects (blur, exposure, vignette, glow), ${perf.seconds} s, ${perf.backend} (${perf.accum}), adapter: ${perf.adapter || "unknown"}`,
    );
  }
  if (masked) {
    L.push(
      `PERF-MASKS ${judgePerf(masked)}: ${masked.fps} fps (bar ${masked.targetFps}), p50 ${masked.p50} ms, p95 ${masked.p95} ms, max ${masked.max} ms, dropped ${masked.dropped}/${masked.frames}, submit p95 ${masked.submitP95} ms, GPU errors ${masked.errors}`,
      `  same stack plus a feathered ellipse mask and a polygon mask, ${masked.seconds} s, ${masked.backend}`,
    );
    if (perf && perf.fps > 0) L.push(`  masks cost: ${Math.round((1 - masked.fps / perf.fps) * 100)} % of the fps, p95 ${perf.p95} -> ${masked.p95} ms`);
  }
  for (const g of golds) {
    if (g.skipped) { L.push(`GOLD ${g.backend} skip: ${g.skipped}`); continue; }
    if (g.error) { L.push(`GOLD ${g.backend} fail: ${g.error}`); continue; }
    const w = worstScene(g);
    const over = g.scenes.filter((s) => s.max > FX_BAR.tolerance);
    L.push(
      `GOLD ${g.backend} ${judgeGold(g)}: ${g.scenes.length} scenes, worst ${w ? `${w.name} ${w.max}/255` : "none"}, ${over.length} over ${FX_BAR.tolerance}/255, GPU errors ${g.errors}, adapter: ${g.adapter || "unknown"} (${g.accum}), first ${g.firstMs.toFixed(0)} ms, then ${g.steadyMs.toFixed(1)} ms per scene`,
    );
    if (over.length) L.push(`  over: ${over.map((s) => `${s.name} ${s.max}`).join(", ")}`);
  }
  return L.join("\n");
}
