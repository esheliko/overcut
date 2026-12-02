/**
 * The E3 exit project and its pass bars, for the in-app check (`e3.ts`). Mirrors `tests/perf/projects.mjs` (`projectOps('e3', ...)`) and the `e3.*`
 * rows of `tests/perf/metrics.mjs`; `tests/unit/e3-inapp.test.ts` checks that both stay the same. Pure: no DOM, no engine.
 */
import type { Op } from "@app/engine-client";

export const TICKS = 705_600_000;
const id = (n: number): string => n.toString(16).padStart(32, "0");

/** E3: V1 = 180 cuts of 10 s of the 4K source (30 min), V2 = a 5 s overlay every minute, A1 = the sound under V1. */
export const E3 = { name: "e3-30min-4k", clipSeconds: 10, clips: 180, overlayEvery: 60, overlaySeconds: 5 } as const;

export interface E3Ids { seq: string; media: string; v1: string; a1: string; remove?: string[] }

/**
 * Edit ops that turn a sequence with tracks V1 and A1 into the E3 project (the same ops `tests/perf/e3.mjs` sends through the store).
 * `clips` shortens it (the container smoke uses 6 = 1 min); `size` is the sequence size (the E3 project is 3840x2160).
 */
export function e3Ops(ids: E3Ids, clips: number = E3.clips, size = { width: 3840, height: 2160 }): Op[] {
  const len = E3.clipSeconds * TICKS;
  const ops: Record<string, unknown>[] = (ids.remove ?? []).map((clip) => ({ op: "delete", clip }));
  ops.push({ op: "set_canvas", sequence: ids.seq, frame_rate: { num: 30, den: 1 }, resolution: size, size_fixed: true, rate_fixed: true });
  for (let i = 0; i < clips; i++) {
    ops.push({ op: "insert_clip", track: ids.v1, clip: { id: id(0x10000 + i), media: ids.media, start: i * len, source_in: 0, duration: len } });
    ops.push({ op: "insert_clip", track: ids.a1, clip: { id: id(0x20000 + i), media: ids.media, start: i * len, source_in: 0, duration: len } });
  }
  const v2 = id(0x30000);
  ops.push({ op: "add_track", sequence: ids.seq, index: 1, track: { id: v2, kind: "video", name: "V2", muted: false, locked: false, clips: [] } });
  for (let i = 0; i * E3.overlayEvery < clips * E3.clipSeconds; i++) {
    ops.push({ op: "insert_clip", track: v2, clip: { id: id(0x30001 + i), media: ids.media, start: i * E3.overlayEvery * TICKS, source_in: 2 * TICKS, duration: E3.overlaySeconds * TICKS } });
  }
  return ops as unknown as Op[];
}

export type Tier = "low" | "mid" | "laptop" | "desktop";
export const TIERS: Tier[] = ["low", "mid", "laptop", "desktop"];

export interface Bar { key: string; label: string; unit: string; better: "lower" | "higher"; budgets: Record<Tier, number | null>; note: string }

/** The `e3.*` rows of tests/perf/metrics.mjs (labels, units, direction, budget per tier). */
export const E3_BARS: Bar[] = [
  { key: "e3.dropped_pct", label: "E3: dropped frames, 30 min 4K project, scripted scrub-and-play", unit: "%", better: "lower", budgets: { low: null, mid: 1, laptop: 1, desktop: 1 }, note: "E3 bar: < 1 %" },
  { key: "e3.late_p95_ms", label: "E3: frame lateness p95 while playing", unit: "ms", better: "lower", budgets: { low: null, mid: null, laptop: null, desktop: null }, note: "reported" },
  { key: "e3.scrub_first_p50_ms", label: "E3: scrub, first picture after a seek p50", unit: "ms", better: "lower", budgets: { low: 120, mid: 80, laptop: 50, desktop: 33 }, note: "E3 bar: <= 50 ms laptop" },
  { key: "e3.op_latency_p95_ms", label: "E3: edit op latency p95 on the 30 min project (apply to answer)", unit: "ms", better: "lower", budgets: { low: 33, mid: 20, laptop: 16, desktop: 16 }, note: "E3 bar: drag <= 16 ms" },
  { key: "e3.peak_js_heap_mb", label: "E3: peak JS heap of the page (decoders and GPU memory not included)", unit: "MB", better: "lower", budgets: { low: null, mid: null, laptop: 3072, desktop: 3072 }, note: "E3 bar: total <= 3 GB laptop (read the process total in the OS task manager)" },
];

/** Same rule as `judge` in metrics.mjs. */
export function judge(bar: Bar, value: unknown, tier: Tier): "pass" | "fail" | "none" {
  const b = bar.budgets[tier];
  if (b === null || typeof value !== "number" || !Number.isFinite(value)) return "none";
  return bar.better === "lower" ? (value <= b ? "pass" : "fail") : value >= b ? "pass" : "fail";
}

/** The tier `npm run perf:device` guesses from a user agent (phone = mid, else laptop). */
export const guessTier = (ua: string): Tier => (/Mobile|iPhone|Android/.test(ua) ? "mid" : "laptop");

/** p-th percentile, the same index rule as e3.mjs. */
export function pct(a: readonly number[], p: number): number | undefined {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : undefined;
}

/** The scripted seek targets of e3.mjs (20 spread over the project). */
export const seekTargets = (endFrame: number): number[] => Array.from({ length: 20 }, (_, i) => Math.floor((((i * 7919) % 997) / 997) * endFrame));

/** Where the timed play reads its pictures from: the lighter copy (what E3 asks for) or the original file (the worst case, for comparison). */
export type E3Source = "proxy" | "original";
export const SOURCE_LABEL: Record<E3Source, string> = { proxy: "proxy", original: "original (no lighter copy)" };

export interface E3Steps {
  /** Makes the preview read from `source`: for "proxy", builds (or reuses) the lighter copy and resolves once the preview plays from it. */
  use(source: E3Source): Promise<void>;
  /** The timed part (play, seeks, play, edits) with the preview reading from `source`. */
  measure(source: E3Source): Promise<Record<string, number | string>>;
  now(): number;
}

/**
 * The order of the in-app check: the proxy run first (the E3 condition), then the original when asked. Each run first switches the preview to
 * its source and waits until it reads from it, so nothing is timed before the copy is ready; the source and the copy's build time
 * (`t_proxy_ms`) are recorded in its numbers. Pure, so its order is unit-tested (tests/unit/e3-proxy.test.ts).
 */
export async function runSources(steps: E3Steps, withOriginal: boolean): Promise<Record<E3Source, Record<string, number | string> | undefined>> {
  const out: Record<E3Source, Record<string, number | string> | undefined> = { proxy: undefined, original: undefined };
  for (const source of (withOriginal ? ["proxy", "original"] : ["proxy"]) as E3Source[]) {
    const t0 = steps.now();
    await steps.use(source);
    const t_proxy_ms = Math.round(steps.now() - t0);
    const m = await steps.measure(source);
    out[source] = { ...m, source: SOURCE_LABEL[source], ...(source === "proxy" ? { t_proxy_ms } : {}) };
  }
  return out;
}

/** E3 as worded in the M2.1 exit criteria (docs/m2.1/LEDGER.md): a 30 min 4K project with proxies on the Windows laptop plays at 30 fps with 0 dropped frames, and a trim or move answers in <= 100 ms. */
export const E3_EXIT = { fps: 30, maxDropped: 0, maxOpLatencyMs: 100 } as const;

export interface ExitVerdict {
  /** "info" off the laptop tier (E3 is a laptop criterion) and for the original-file run (E3 asks for proxies). */
  verdict: "pass" | "fail" | "info";
  frames: boolean;
  latency: boolean;
}

export function judgeExit(e3: Record<string, number | string>, tier: Tier): ExitVerdict {
  const presented = Number(e3.presented), dropped = Number(e3.dropped), lat = Number(e3.op_latency_p95_ms);
  const frames = presented > 0 && dropped <= E3_EXIT.maxDropped;
  const latency = Number.isFinite(lat) && lat >= 0 && lat <= E3_EXIT.maxOpLatencyMs;
  const judged = e3.source === SOURCE_LABEL.proxy && (tier === "laptop" || tier === "desktop");
  return { verdict: judged ? (frames && latency ? "pass" : "fail") : "info", frames, latency };
}
