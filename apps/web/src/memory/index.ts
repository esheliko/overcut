/**
 * Memory runtime (docs/features/memory.md). Every rebuildable cache registers here: it is told its caps for the device tier, and told to let go
 * when memory is short. Works the same in the page and in a Worker; the page forwards its signals (hidden, tier override) to the preview Worker.
 *
 * Signals, none of them polled: `visibilitychange` to hidden and `pagehide` (soft shed), a failed allocation (`reportAllocationFailure`, hard shed),
 * and `checkHeap()` (Chromium's `performance.memory`, read when a cache grows, at most once per `HEAP_CHECK_MS`; hard shed over `HEAP_PRESSURE`).
 */
import { CAPS, capsFor as tierCaps, forDecoders, heapPressure, tierOf, type Caps, type ShedLevel, type Tier } from "./policy";

export type { Caps, ShedLevel, Tier };

export interface MemoryClient {
  name: string;
  /** New caps (the tier changed, or first registration): shrink now if over. */
  apply(caps: Caps): void;
  /** Let go of rebuildable data. `keep` is the fraction that may stay (0..1). Never throws; never touches project state. */
  shed(level: ShedLevel, keep: number): void;
}

const HEAP_CHECK_MS = 2000;

let tier: Tier | undefined;
const clients = new Set<MemoryClient>();
const stats = { sheds: 0, soft: 0, hard: 0, lastReason: "", failures: 0 };

function detect(): Tier {
  if (typeof location !== "undefined") { const q = tierFromQuery(location.search); if (q) return q; }
  const n = (typeof navigator === "undefined" ? {} : navigator) as Partial<Navigator> & { deviceMemory?: number };
  return tierOf({ cores: n.hardwareConcurrency, memoryGb: n.deviceMemory, userAgent: n.userAgent, touchPoints: n.maxTouchPoints });
}

const userAgent = (): string | undefined => (typeof navigator === "undefined" ? undefined : navigator.userAgent);
/** The tier's caps for this platform (Android decoders hold few frames: `forDecoders`). */
export function capsFor(t: Tier): Caps { return forDecoders(tierCaps(t), userAgent()); }

export function memoryTier(): Tier { return (tier ??= detect()); }
export function memoryCaps(): Caps { return capsFor(memoryTier()); }

/** Force a tier (the `?mem=low|mid|high` query flag, a test, a setting). Every registered cache applies its new caps. */
export function setMemoryTier(next: Tier | undefined): void {
  tier = next ?? detect();
  const caps = capsFor(tier);
  for (const c of clients) safely(() => c.apply(caps));
}

export function registerMemoryClient(c: MemoryClient): () => void {
  clients.add(c);
  safely(() => c.apply(memoryCaps()));
  return () => { clients.delete(c); };
}

/** Drop rebuildable data. Safe to call at any time and as often as wanted. */
export function shedMemory(level: ShedLevel, reason = ""): void {
  const keep = level === "soft" ? 0.25 : 0;
  stats.sheds++; stats[level]++; stats.lastReason = reason;
  for (const c of [...clients]) safely(() => c.shed(level, keep));
}

/** A cache failed to allocate (a bitmap, a frame, a canvas): let go of everything rebuildable, once per burst. */
let lastFailure = 0;
export function reportAllocationFailure(where: string): void {
  stats.failures++;
  const now = Date.now();
  if (now - lastFailure < 1000) return;
  lastFailure = now;
  shedMemory("hard", `allocation:${where}`);
}

let lastHeap = 0;
/** Cheap pressure probe for a cache that just grew. No-op where the engine does not expose heap sizes. Returns true when it shed. */
export function checkHeap(now = Date.now()): boolean {
  if (now - lastHeap < HEAP_CHECK_MS) return false;
  lastHeap = now;
  const m = (typeof performance === "undefined" ? undefined : (performance as Performance & { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } }).memory);
  if (!m || !heapPressure(m.usedJSHeapSize, m.jsHeapSizeLimit)) return false;
  shedMemory("hard", "heap");
  return true;
}

export function memoryStats() {
  const m = (typeof performance === "undefined" ? undefined : (performance as Performance & { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } }).memory);
  return { tier: memoryTier(), clients: clients.size, ...stats, jsHeapBytes: m?.usedJSHeapSize ?? null };
}

/** Page only: shed softly when the page is hidden or going away, and tell `onChange` (the preview host forwards it to its Worker). Returns the cleanup. */
export function installPageSignals(onShed: (level: ShedLevel) => void = () => undefined): () => void {
  if (typeof document === "undefined") return () => undefined;
  const hide = () => { shedMemory("soft", "hidden"); onShed("soft"); };
  const vis = () => { if (document.visibilityState === "hidden") hide(); };
  document.addEventListener("visibilitychange", vis);
  addEventListener("pagehide", hide);
  return () => { document.removeEventListener("visibilitychange", vis); removeEventListener("pagehide", hide); };
}

/** The `?mem=` query flag (test hook and a way to try the low tier on a laptop). */
export function tierFromQuery(search: string): Tier | undefined {
  const v = new URLSearchParams(search).get("mem");
  return v === "low" || v === "mid" || v === "high" ? v : undefined;
}

function safely(f: () => void): void { try { f(); } catch { /* a cache that cannot shrink must not stop the others */ } }

export { CAPS };

/** True for the errors a failed allocation throws (out of memory, quota, a bitmap or buffer too large). */
export function isAllocationFailure(err: unknown): boolean {
  const e = err as { name?: string; message?: string } | undefined;
  return e?.name === "QuotaExceededError" || e?.name === "RangeError" || /out of memory|allocation|too large|memory/i.test(e?.message ?? "");
}
