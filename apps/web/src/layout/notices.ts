/**
 * UX r17 L5a (M2.1-UX-30): ONE notice at a time. Every toast in the editor (the app's own, the canvas "Change" offer, "Trim to the video", the export
 * queue note) goes through this queue and is drawn by one host (`NoticeHost.tsx`), so two notices are never drawn on the same spot.
 * - A notice's time starts when it shows, not when it was posted, so a queued one still gets its full time.
 * - A notice with an action is never replaced by one without: the plain one waits its turn. Once one waits, the shown one keeps at most
 *   MIN_SHOWN_MS in all (so "Change" stays readable, and the next one is not held for long). Two plain ones: the newer replaces the older (a status
 *   like "Saved" is stale once the next one comes). Notices with actions queue in order, ahead of a waiting plain one.
 * - A notice posted again under the same key updates in place (no second copy); `dropNotice(key)` takes it away, shown or waiting.
 * Pure and framework free (a tiny external store for useSyncExternalStore); tests in tests/unit/notices.test.ts.
 */
export type NoticeAction = { label: string; run(): void; testid?: string };
export type Notice = {
  /** Who posted it: the same key updates in place. */
  key: string;
  text: string;
  action?: NoticeAction;
  /** How long it stays once shown. */
  ms: number;
  /** data-testid of the shown notice (kept per source so tests and tools find "canvas-toast", "tl-fit-toast"...). */
  testid?: string;
  /** An offer that is also somewhere else (the clip menu, the export dialog): with no free slot on screen it is dropped rather than drawn over the
   *  toolbar or the lanes (full UX pass: on a phone full of lanes "Trim to the video" covered Undo for its five seconds). */
  optional?: boolean;
  /** Called once when it leaves for any reason (time, action, replaced, dropped). */
  onEnd?: () => void;
};

type Timer = { set(fn: () => void, ms: number): unknown; clear(h: unknown): void; now(): number };
const browserTimer: Timer = { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>), now: () => Date.now() };
/** Once another notice waits, the shown one keeps at most this long in all (CR-4 asked that "Change" is not gone within about 2 s; a queue must not hold the next one 5 s either). */
export const MIN_SHOWN_MS = 3500;

export function createNotices(timer: Timer = browserTimer) {
  let current: Notice | null = null;
  let waiting: Notice[] = [];
  let handle: unknown = null;
  const subs = new Set<() => void>();
  const emit = () => { for (const s of subs) s(); };
  const end = (n: Notice | null | undefined) => { try { n?.onEnd?.(); } catch { /* a source's cleanup must not stop the queue */ } };
  const stop = () => { if (handle !== null) timer.clear(handle); handle = null; };
  const next = () => { show(waiting.shift() ?? null); emit(); };
  let shownAt = 0, endsAt = 0;
  const arm = (ms: number) => {
    stop();
    endsAt = timer.now() + ms;
    const h: unknown = timer.set(() => { if (handle !== h) return; handle = null; const old = current; current = null; end(old); next(); }, ms);
    handle = h;
  };
  function show(n: Notice | null) {
    stop();
    current = n;
    if (n) { shownAt = timer.now(); arm(n.ms); }
  }
  /** Something waits: the shown notice ends at MIN_SHOWN_MS after it appeared, if that is sooner than its own time. */
  const hurry = () => {
    if (!current || waiting.length === 0) return;
    const at = shownAt + MIN_SHOWN_MS;
    if (at < endsAt) arm(Math.max(0, at - timer.now()));
  };
  return {
    get: (): Notice | null => current,
    waitingCount: (): number => waiting.length,
    subscribe(fn: () => void): () => void { subs.add(fn); return () => { subs.delete(fn); }; },
    post(n: Notice): void {
      // The same source again: update in place (its time keeps running), no onEnd (the source superseded itself).
      if (current?.key === n.key) { current = n; emit(); return; }
      const i = waiting.findIndex((w) => w.key === n.key);
      if (i >= 0) { waiting[i] = n; emit(); return; }
      if (!current) { show(n); emit(); return; }
      if (!current.action && !n.action) { const old = current; show(n); end(old); emit(); return; } // plain replaces plain
      if (n.action) {
        const at = waiting.findIndex((w) => !w.action);
        if (at < 0) waiting.push(n); else waiting.splice(at, 0, n);
      } else {
        const old = waiting.filter((w) => !w.action);
        waiting = [...waiting.filter((w) => w.action), n]; // one plain notice waits at most: the newest
        old.forEach(end);
      }
      hurry();
      emit();
    },
    drop(key: string): void {
      if (current?.key === key) { const old = current; stop(); current = null; end(old); next(); return; }
      const old = waiting.filter((w) => w.key === key);
      if (old.length === 0) return;
      waiting = waiting.filter((w) => w.key !== key);
      old.forEach(end);
      emit();
    },
    /** Runs the shown notice's action and lets the next one in. */
    act(): void {
      const n = current;
      if (!n?.action) return;
      stop();
      current = null;
      try { n.action.run(); } finally { end(n); next(); }
    },
    clear(): void {
      const all = [current, ...waiting];
      stop();
      current = null; waiting = [];
      all.forEach(end);
      emit();
    },
  };
}

export type Notices = ReturnType<typeof createNotices>;
/** The app's one queue. */
export const notices: Notices = createNotices();
export const postNotice = (n: Notice): void => notices.post(n);
export const dropNotice = (key: string): void => notices.drop(key);

// ---- where it goes (the free slot) ----
export type Rect = { x: number; y: number; w: number; h: number };
export const meets = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * The first place, region by region (in order of preference), where a `w` x `h` notice touches no obstacle; inside a region the one whose centre
 * is nearest `cx`, then the highest. Candidates sit at the region's edges and against each obstacle's edges (with `gap`), so a free gap between
 * toolbar groups is found. Null when nothing fits anywhere.
 */
export function findSlot(regions: readonly Rect[], obstacles: readonly Rect[], w: number, h: number, cx: number, gap = 4): { x: number; y: number } | null {
  for (const r of regions) {
    if (r.w < w || r.h < h) continue;
    const clampX = (x: number) => Math.min(Math.max(x, r.x), r.x + r.w - w);
    const clampY = (y: number) => Math.min(Math.max(y, r.y), r.y + r.h - h);
    const xs = new Set([clampX(cx - w / 2), r.x, r.x + r.w - w]);
    const ys = new Set([r.y, r.y + r.h - h]);
    for (const o of obstacles) {
      xs.add(clampX(o.x + o.w + gap)); xs.add(clampX(o.x - gap - w));
      ys.add(clampY(o.y + o.h + gap)); ys.add(clampY(o.y - gap - h));
    }
    let best: { x: number; y: number; d: number } | null = null;
    for (const y of ys) for (const x of xs) {
      const c = { x, y, w, h };
      if (obstacles.some((o) => meets(c, o))) continue;
      const d = Math.abs(x + w / 2 - cx) * 4 + (y - r.y);
      if (!best || d < best.d) best = { x, y, d };
    }
    if (best) return { x: Math.round(best.x), y: Math.round(best.y) };
  }
  return null;
}
