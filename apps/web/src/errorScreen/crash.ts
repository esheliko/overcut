/**
 * Crash state and the diagnostics report for the error screen (XT-06, `docs/features/open-with.md` has the sibling PM-02 notes; this one is in
 * `docs/features/error-screen.md`). Pure and framework-free so it is unit tested. Nothing here sends anything: the report is text the person may
 * copy, save, or send with "Send report" (`send.ts`, only when they tap it).
 */
import type { Capabilities } from "@app/engine-client";
import { buildReport } from "../diagnostics/report";
import { usageError } from "../usage/capture";

export type SaveStatus = "none" | "saved" | "saving" | "error";
/** What the error screen may promise about the person's work. */
export type WorkState = "saved" | "maybe-lost" | "lost" | "nothing";

let save: SaveStatus = "none";
let app = { version: "unknown", backend: "unknown" };
const recent: { at: string; source: string; message: string; stack?: string; context?: Record<string, unknown> }[] = [];

/** `persistence.tsx` reports the journal's state here: `saved` only when every edit made so far is in durable storage. */
export const reportSaveStatus = (s: SaveStatus): void => { save = s; };
export const reportAppInfo = (a: { version: string; backend: string }): void => { app = a; };
export const currentSaveStatus = (): SaveStatus => save;

/**
 * Non-fatal problems (an unhandled promise rejection, a file that would not import) are kept for the report but do not stop the app. `context`
 * is what helps without naming anything personal (a file's extension, type and size; never its name).
 */
export function noteProblem(source: string, error: unknown, now = new Date(), context?: Record<string, unknown>): void {
  const stack = error instanceof Error && error.stack ? error.stack.slice(0, 1500) : undefined;
  recent.push({ at: now.toISOString(), source, message: messageOf(error), ...(stack ? { stack } : {}), ...(context ? { context } : {}) });
  usageError(source, error); // the usage log, when on: kind and where only
  if (recent.length > 10) recent.shift();
}

// ---- import failures (bin cards and the phone's refusals list offer "Send report" for them) ----
const importFailures = new Map<string, { error: unknown; context: Record<string, unknown>; at: Date }>();
/** A file that did not import: kept (newest 20) so its card can send a report with the real error, which the card only sums up. */
export function noteImportFailure(id: string, error: unknown, context: Record<string, unknown>, now = new Date()): void {
  importFailures.set(id, { error, context, at: now });
  if (importFailures.size > 20) importFailures.delete(importFailures.keys().next().value as string);
  noteProblem("import", error, now, context);
}
/** The crash info for one failed import, or for the newest one when `id` is left out. */
export function importFailure(id?: string): CrashInfo | null {
  const f = id ? importFailures.get(id) : [...importFailures.values()].pop();
  return f ? { source: "import", error: f.error, at: f.at, detail: JSON.stringify(f.context) } : null;
}

/** Where a report being sent can ask for the device's GPU and codec support (set once the engine is up; asked only when sending). */
let capsSource: (() => Promise<Capabilities>) | null = null;
export const reportCapsSource = (f: (() => Promise<Capabilities>) | null): void => { capsSource = f; };
/** The device's capabilities for a report, or null when the engine is not up or does not answer within `ms`. Never throws. */
export async function reportCaps(ms = 3000): Promise<Capabilities | null> {
  if (!capsSource) return null;
  let id = 0;
  try {
    return await Promise.race([capsSource(), new Promise<null>((ok) => { id = setTimeout(() => ok(null), ms) as unknown as number; })]);
  } catch { return null; } finally { clearTimeout(id); }
}
export const resetCrashState = (): void => { save = "none"; app = { version: "unknown", backend: "unknown" }; recent.length = 0; actions.length = 0; logs.length = 0; importFailures.clear(); capsSource = null; };

export const messageOf = (e: unknown): string => (e instanceof Error ? e.message : typeof e === "string" ? e : (() => { try { return JSON.stringify(e) ?? String(e); } catch { return String(e); } })());

/**
 * What it is honest to say about the work: "saved" only when autosave confirms it; "saving" means the last edits may still be on their way;
 * "error" means autosave is not working so changes since the last file save are at risk; "none" means no project session was ever open.
 */
export function workState(s: SaveStatus): WorkState {
  return s === "saved" ? "saved" : s === "saving" ? "maybe-lost" : s === "error" ? "lost" : "nothing";
}

/** `detail`: the surface's own explanation (the export failure details, R-08), redacted like the rest. */
export interface CrashInfo { source: string; error: unknown; at?: Date; detail?: string }

// ---- what led up to it (T3-04): the last user actions and log lines, both short and redacted ----

const actions: { at: string; what: string }[] = [];
const logs: { at: string; level: string; text: string }[] = [];
export const MAX_ACTIONS = 30;
export const MAX_LOGS = 30;

/** One user action ("click export-go", "key Ctrl+Z"). Never typed text, never a file name: callers pass test ids and key names only. */
export function noteAction(what: string, now = new Date()): void {
  actions.push({ at: now.toISOString(), what: what.slice(0, 80) });
  if (actions.length > MAX_ACTIONS) actions.shift();
}
/** One log line (a console warning or error from the app or the engine). Kept short. */
export function noteLog(level: string, text: string, now = new Date()): void {
  logs.push({ at: now.toISOString(), level, text: text.slice(0, 300) });
  if (logs.length > MAX_LOGS) logs.shift();
}

const MEDIA_EXT = "mp4|m4v|mov|mkv|webm|avi|mts|m2ts|3gp|mp3|m4a|aac|wav|flac|ogg|oga|opus|aif|aiff|jpg|jpeg|png|gif|webp|heic|heif|avif|bmp|tif|tiff|svg|srt|vtt|ass|otio|xml|edl|fcpxml|overcut|json|zip|txt|pdf";
/** A file name with a media/project extension, with or without a folder path in front (`C:\Users\me\clip.mp4`, `/home/me/My clip.mov`). */
const FILE_NAME = new RegExp(String.raw`(?:file:\/\/)?(?:[A-Za-z]:[\\/]|[\\/~])?(?:[^\s"'<>|:*?\\/]+[\\/])*[^\s"'<>|:*?\\/]*?[^\s"'<>|:*?\\/.]\.(?:${MEDIA_EXT})\b`, "gi");
/** Quoted names the app puts in messages ("clip one.mp4", 'My song'), which can hold spaces. */
const QUOTED_NAME = new RegExp(String.raw`(["'“‘])[^"'”’\n]{1,200}?\.(?:${MEDIA_EXT})\1`, "gi");
/** A folder path on the person's computer (drive letter, home folder), even without a recognised file name at its end. */
const LOCAL_PATH = /(?:file:\/\/)?(?:\b[A-Za-z]:[\\/]|(?<![\w.])(?:~|\/(?:home|Users|mnt|media|storage|sdcard|private|var\/mobile))[\\/])[^\s"'<>|]*/g;
/** A URL is our own code (stack frames) or a blob: and is kept; only its path's file name could be personal, and ours are hashed asset names. */
const URL_LIKE = /\b(?:https?|blob|wasm):[^\s)"']+/g;

/**
 * Removes file names and paths from a piece of report text (`<file>` stands in). Our own script URLs in a stack are kept: they are the app's
 * files, not the person's. `extraNames` are known names (the project's media) removed wherever they appear.
 */
export function redact(text: string, extraNames: readonly string[] = []): string {
  const urls: string[] = [];
  let out = text.replace(URL_LIKE, (u) => `@@url${urls.push(u) - 1}@@`);
  for (const n of extraNames) if (n.trim().length >= 3) out = out.split(n).join("<file>");
  out = out.replace(QUOTED_NAME, (_m, q: string) => `${q}<file>${q}`).replace(FILE_NAME, "<file>").replace(LOCAL_PATH, "<path>");
  return out.replace(/@@url(\d+)@@/g, (_m, i: string) => urls[Number(i)] ?? "");
}

export interface ReportOptions {
  /** Off by default: the person ticks "Include file names" to keep them. */
  includeFileNames?: boolean;
  /** Names to remove besides the pattern (the open project's media names). */
  knownNames?: readonly string[];
  /** Upper bound of the report text in bytes (UTF-16 length is close enough for a cap). */
  maxBytes?: number;
}
export const REPORT_CAP = 32 * 1024;
const STACK_CAP = 4000;

/**
 * The crash report behind "Copy" and "Save crash report": the device report (`diagnostics/report.ts`), the error with its stack, the save state,
 * earlier non-fatal problems, the last user actions and log lines. The project itself is never included; file names only when asked; capped in size.
 */
export function buildCrashReport(info: CrashInfo, caps: Capabilities | null = null, opts: ReportOptions = {}): string {
  const now = info.at ?? new Date();
  const e = info.error;
  const clean = (t: string) => (opts.includeFileNames ? t : redact(t, opts.knownNames));
  const stack = e instanceof Error ? e.stack ?? null : null;
  const data = {
    overcut_crash_report: 1,
    at: now.toISOString(),
    source: info.source,
    error: { name: e instanceof Error ? e.name : typeof e, message: clean(messageOf(e)), stack: stack === null ? null : clean(stack).slice(0, STACK_CAP) },
    ...(info.detail ? { detail: clean(info.detail).slice(0, STACK_CAP) } : {}),
    saved: save,
    file_names: opts.includeFileNames ? "included" : "removed",
    recent: recent.map((r) => ({ ...r, message: clean(r.message), ...(r.stack ? { stack: clean(r.stack) } : {}) })),
    actions: actions.map((a) => ({ ...a, what: clean(a.what) })),
    log: logs.map((l) => ({ ...l, text: clean(l.text) })),
    device: JSON.parse(buildReport(caps, [], app, now)) as unknown,
  };
  const cap = opts.maxBytes ?? REPORT_CAP;
  let text = JSON.stringify(data);
  // Over the cap: drop the oldest log lines, actions and problems first, then shorten the stack and message; the newest context stays.
  while (text.length > cap) {
    if (data.log.length > 0) data.log.shift();
    else if (data.actions.length > 0) data.actions.shift();
    else if (data.recent.length > 0) data.recent.shift();
    else if (data.error.stack && data.error.stack.length > 200) data.error.stack = data.error.stack.slice(0, Math.floor(data.error.stack.length / 2));
    else if (data.error.message.length > 200) data.error.message = data.error.message.slice(0, Math.floor(data.error.message.length / 2));
    else { data.device = { truncated: true }; text = JSON.stringify(data); break; }
    text = JSON.stringify(data);
  }
  return text;
}

/** A name for the saved file: `overcut-crash-2026-12-01T10-02-03.json`. */
export const reportFileName = (at = new Date()): string => `overcut-crash-${at.toISOString().slice(0, 19).replace(/:/g, "-")}.json`;

let capturing = false;
/**
 * Starts noting what the person did (clicks by test id, keyboard shortcuts) and console warnings/errors, for the report. Installed once, before the
 * first render. Typing in a text field is never recorded. Fails soft.
 */
export function startCrashCapture(): void {
  if (capturing || typeof document === "undefined") return;
  capturing = true;
  try {
    document.addEventListener("click", (ev) => {
      if (ev.target instanceof Element && ev.target.closest("[data-haptic]")) return; // the iPhone haptic tick's hidden switch (timeline/haptics.ts) is not a step
      const el = ev.target instanceof Element ? ev.target.closest("[data-testid]") : null;
      noteAction(`click ${el?.getAttribute("data-testid") ?? (ev.target instanceof Element ? ev.target.tagName.toLowerCase() : "?")}`);
    }, { capture: true, passive: true });
    document.addEventListener("keydown", (ev) => {
      const t = ev.target instanceof HTMLElement ? ev.target : null;
      const typing = !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
      const mods = `${ev.ctrlKey ? "Ctrl+" : ""}${ev.metaKey ? "Meta+" : ""}${ev.altKey ? "Alt+" : ""}`;
      if (typing && !mods && ev.key.length === 1) return; // text the person types stays private
      if (/^(Shift|Control|Alt|Meta)$/.test(ev.key)) return;
      noteAction(`key ${mods}${ev.shiftKey && mods ? "Shift+" : ""}${ev.key === " " ? "Space" : ev.key}`);
    }, { capture: true, passive: true });
    for (const level of ["warn", "error"] as const) {
      const orig = console[level].bind(console);
      console[level] = (...args: unknown[]) => { try { noteLog(level, args.map(messageOf).join(" ")); } catch { /* never break logging */ } orig(...args); };
    }
  } catch { /* the report is a courtesy */ }
}

// ---- "Keep crash reports on this device" (T3-04): off by default. When on, the report of each crash is stored in this browser's local storage (newest 5, each already capped and without file names) so it can be saved or copied later from App menu > Privacy. Nothing is ever sent.

const KEEP = "overcut.crashReports.keep";
const LIST = "overcut.crashReports";
export const MAX_KEPT = 5;

export interface KeptReport { at: string; message: string; text: string }

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const localStore = (): Store | null => { try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; } };

export function keepEnabled(s: Store | null = localStore()): boolean {
  try { return s?.getItem(KEEP) === "1"; } catch { return false; }
}

/** Turning it off also deletes what was kept. */
export function setKeepEnabled(on: boolean, s: Store | null = localStore()): void {
  try {
    if (on) s?.setItem(KEEP, "1");
    else { s?.removeItem(KEEP); s?.removeItem(LIST); }
  } catch { /* storage blocked: the toggle simply does not stick */ }
}

export function keptReports(s: Store | null = localStore()): KeptReport[] {
  try {
    const v = JSON.parse(s?.getItem(LIST) ?? "[]") as unknown;
    return Array.isArray(v) ? (v as KeptReport[]).filter((r) => r && typeof r.text === "string" && typeof r.at === "string") : [];
  } catch { return []; }
}

/** Stores a report when the person turned keeping on; a no-op otherwise. Returns whether it was kept. */
export function keepReport(text: string, message: string, at = new Date(), s: Store | null = localStore()): boolean {
  if (!keepEnabled(s) || text.length > REPORT_CAP) return false;
  try {
    const list = [{ at: at.toISOString(), message: message.slice(0, 120), text }, ...keptReports(s)].slice(0, MAX_KEPT);
    s?.setItem(LIST, JSON.stringify(list));
    return true;
  } catch { return false; }
}

export function clearKept(s: Store | null = localStore()): void {
  try { s?.removeItem(LIST); } catch { /* nothing kept */ }
}
