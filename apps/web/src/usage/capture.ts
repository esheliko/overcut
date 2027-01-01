/**
 * Feeds the usage log (usageLog.ts) from the running app. Installed once before the first render; without local storage every hook returns at
 * once and the freeze timer does not run. Fails soft: the log is a courtesy and never takes the app down.
 */
import { sendNew } from "./upload";
import { createMoveTracker, createUsageLog, deviceOf, editName, isMediaName, isWaitName, MOVE_QUIET_MS, safeError, safeKey, safeName, type MediaName, type UsageKind, type WaitName } from "./usageLog";

let app = "unknown";
let uploadTimer = 0;
export const UPLOAD_DELAY_MS = 30_000;
let shell = "browser";

export const usageLog = createUsageLog({
  info: () => {
    const d = deviceOf(typeof navigator === "undefined" ? undefined : navigator, typeof screen === "undefined" ? undefined : screen);
    const lang = typeof document === "undefined" ? "" : document.documentElement.lang || "";
    return { app, shell, lang: /^[a-z]{2}(-[A-Za-z]{2})?$/.test(lang) ? lang : "", ...d };
  },
});

const safe = (f: () => void) => { try { f(); } catch { /* never break the app for the log */ } };
const record = (kind: UsageKind, name?: string, n?: number) => safe(() => usageLog.record(kind, name, n));

/**
 * The app version and shell are known once the engine is up (App.tsx passes them, so this file needs no engine-client import and the store's
 * unit tests stay light); `ms` = time since the page started.
 */
export function usageReady(version: string, backend: string, ms: number, shellKind: string): void {
  if (/^[\w.+-]{1,40}$/.test(version)) app = version;
  if (/^[a-z]{1,16}$/.test(shellKind)) shell = shellKind;
  safe(() => {
    usageLog.setInfo({ app, shell }); // the visit may have begun before the engine said its version
    usageLog.record("ready", safeName(backend) ?? "", ms);
  });
  // Unless the person stopped sending: what a closing page could not send goes a while after the app is up (never while it is starting).
  if (!uploadTimer && typeof window !== "undefined") uploadTimer = window.setTimeout(() => void sendNew(usageLog), UPLOAD_DELAY_MS);
}

// ---- waits, slow answers, scrolling and zooming (owner, 2027-01-01: "Yes, add to Overcut log"): numbers and fixed words only ----

/**
 * The preview's renderer is up (its Worker loaded the drawing part of the engine and opened the GPU): until then an imported clip shows no picture.
 * `ms` since the page started, like the engine's line. Once per page: a renderer restarted after a lost GPU is already noted as an error.
 */
let previewNoted = false;
export function usagePreviewReady(backend: string): void {
  if (previewNoted || typeof performance === "undefined") return;
  previewNoted = true;
  record("ready", `preview-${/^(webgpu|webgl2)$/.test(backend) ? backend : "gpu"}`, Math.round(performance.now()));
}

/** Something the person waited for, from asking to done (`ms`). */
export function usageWait(name: WaitName, ms: number): void {
  if (isWaitName(name) && Number.isFinite(ms) && ms >= 0) record("wait", name, ms);
}

const moves = createMoveTracker((kind, area, n) => record(kind, area, n));
let moveTimer = 0;
function moveCheck(): void {
  moveTimer = 0;
  safe(() => { if (moves.idle(performance.now())) moveTimer = window.setTimeout(moveCheck, MOVE_QUIET_MS / 2); });
}
function moved(area: string, pos: number, zoom: number, screen: number, person: boolean): void {
  if (!usageLog.enabled()) return;
  moves.move(area, pos, zoom, screen, person, performance.now());
  if (!moveTimer && typeof window !== "undefined") moveTimer = window.setTimeout(moveCheck, MOVE_QUIET_MS + 100);
}

/**
 * The timeline's view, once per drawn frame: scroll (px), zoom (px per second), visible width (px), and whether the person moved it (a pan, fling,
 * wheel, the overview bar) rather than the app (playback, a seek, undo). Only numbers; a few comparisons per frame.
 */
export function usageTimelineView(scrollX: number, pps: number, width: number, person: boolean): void {
  try { moved("timeline", scrollX, pps, width, person); } catch { /* never break the timeline for the log */ } // no closure: this runs every frame
}

/** The app view (home, editor). Dialogs are noticed on their own (`open` on a `<dialog>` with a test id). */
export const usageScreen = (name: string): void => record("screen", safeName(name) ?? "screen");

/** One undo step: called by the project store for each new step (a drag that merges into the step before is not a new line). */
export function usageEdit(ops: readonly { op?: unknown }[]): void {
  const n = editName(ops);
  if (n) record("edit", n);
}
export const usageUndo = (): void => record("undo");
export const usageRedo = (): void => record("redo");
export const usageError = (source: string, error: unknown): void => record("error", safeError(source, error));

/** A problem the app shows in its own words (the red preview note): a fixed `where` word, never the message. */
export const usageProblem = (where: string): void => record("error", safeName(where) ?? "app");

/** A media file's state or a reconnect result (MEDIA_NAMES); `n` = how many files. */
export function usageMedia(name: MediaName, n?: number): void {
  if (isMediaName(name)) record("media", name, n !== undefined && Number.isFinite(n) && n >= 0 ? Math.round(n) : undefined);
}

/** The crash screen: noted and written at once, since the page may be reloaded next. */
export function usageCrash(source: string, error: unknown): void {
  usageError(`crash-${source}`, error);
  safe(() => usageLog.flush());
}

const CONTROL = "button, a[href], input, select, textarea, summary, label, canvas, [role=button], [role=menuitem], [role=menuitemradio], [role=tab], [role=option], [role=switch], [role=slider], [role=checkbox], [tabindex]";
/**
 * What a tap hit: the control's own test id, or "in-<the area's test id>" for a control without one (or a tap beside every control, which
 * says the person looked for something there).
 */
export function tapName(target: Element): string | null {
  const control = target.closest(CONTROL);
  const own = control?.getAttribute("data-testid");
  if (own) return safeName(own);
  const area = safeName((control ?? target).closest("[data-testid]")?.getAttribute("data-testid"));
  return area ? `in-${area}` : null;
}

const FREEZE_TICK = 500;
/** A gap this long between timer ticks while the page is in front means it could not respond (a long task, a stalled main thread). */
export const FREEZE_MS = 1500;

let started = false;
let timer = 0;
let flushTimer = 0;

function scheduleFlush(): void {
  if (flushTimer) return;
  flushTimer = window.setTimeout(() => { flushTimer = 0; safe(() => usageLog.flush()); }, 5000);
}

/** The freeze timer runs only while the log is on and the page is visible. */
function syncTimer(): void {
  const want = usageLog.enabled() && document.visibilityState === "visible";
  if (want && !timer) {
    let last = performance.now();
    timer = window.setInterval(() => {
      const t = performance.now();
      const gap = t - last;
      last = t;
      if (gap >= FREEZE_MS && document.visibilityState === "visible") record("freeze", "", gap - FREEZE_TICK);
    }, FREEZE_TICK);
  } else if (!want && timer) { window.clearInterval(timer); timer = 0; }
}

export function startUsageCapture(): void {
  if (started || typeof document === "undefined") return;
  started = true;
  safe(() => {
    usageLog.subscribe(() => { if (usageLog.enabled()) scheduleFlush(); syncTimer(); });
    document.addEventListener("click", (ev) => {
      if (!usageLog.enabled() || !(ev.target instanceof Element) || ev.target.closest("[data-haptic]")) return;
      record("tap", tapName(ev.target) ?? "page");
    }, { capture: true, passive: true });
    document.addEventListener("keydown", (ev) => {
      if (!usageLog.enabled()) return;
      const t = ev.target instanceof HTMLElement ? ev.target : null;
      // A text field (not a checkbox, button or slider): letters typed there are never logged.
      const typing = !!t && (t.isContentEditable || /^(TEXTAREA|SELECT)$/.test(t.tagName) || (t instanceof HTMLInputElement && !/^(checkbox|radio|button|submit|reset|range|color|file)$/.test(t.type)));
      const key = safeKey(ev, typing);
      if (key) record("key", key);
    }, { capture: true, passive: true });
    // A dialog that opens (a `<dialog>` with a test id gets `open`): the screen the person is on.
    new MutationObserver((list) => {
      if (!usageLog.enabled()) return;
      for (const m of list) {
        const el = m.target;
        if (el instanceof HTMLDialogElement && el.open && m.oldValue === null) {
          const name = safeName(el.getAttribute("data-testid"));
          if (name) record("screen", name);
        }
      }
    }).observe(document.documentElement, { attributes: true, attributeFilter: ["open"], attributeOldValue: true, subtree: true });
    // A list or sheet scrolled (the Media bin, the effects grid, a dialog): its area's test id and how far, never what is in it.
    document.addEventListener("scroll", (ev) => {
      if (!usageLog.enabled()) return;
      const el = ev.target instanceof Element ? ev.target : document.scrollingElement;
      if (!el) return;
      const area = safeName(el.closest("[data-testid]")?.getAttribute("data-testid")) ?? (el === document.scrollingElement ? "page" : null);
      if (!area) return;
      const down = el.scrollHeight > el.clientHeight;
      moved(area, down ? el.scrollTop : el.scrollLeft, 1, down ? el.clientHeight : el.clientWidth, true);
    }, { capture: true, passive: true });
    // A tap or key whose answer took 500 ms or more to reach the screen (Event Timing: Chrome and Android; other browsers note nothing).
    if (typeof PerformanceObserver !== "undefined" && (PerformanceObserver.supportedEntryTypes ?? []).includes("event")) {
      const seen = new Set<number>();
      new PerformanceObserver((list) => {
        if (!usageLog.enabled()) return;
        for (const e of list.getEntries() as (PerformanceEntry & { interactionId?: number; target?: Node | null })[]) {
          const id = e.interactionId ?? 0;
          if (!id || e.duration < 500 || seen.has(id)) continue;
          seen.add(id);
          if (seen.size > 500) seen.clear();
          const name = e.name.startsWith("key") ? "key" : e.target instanceof Element ? tapName(e.target) ?? "page" : "page";
          record("slow", name, e.duration);
        }
      }).observe({ type: "event", durationThreshold: 500, buffered: false } as PerformanceObserverInit);
    }
    // Errors arrive through crash.ts (`noteProblem`: unhandled rejections, failed imports) and the crash screen (`usageCrash`).
    let away = false; // visibilitychange and pagehide both fire on the way out: one line
    // Leaving OverCut (another app, a closed tab): kept, and unless the person stopped sending, the new lines are sent (nothing new, nothing sent).
    const hide = () => { if (!usageLog.enabled() || away) return; away = true; safe(() => moves.flush()); record("hidden"); safe(() => usageLog.flush()); void sendNew(usageLog, { exit: true }); };
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") hide();
      else if (away) { away = false; record("shown"); }
      syncTimer();
    });
    addEventListener("pagehide", hide);
    syncTimer();
  });
}
