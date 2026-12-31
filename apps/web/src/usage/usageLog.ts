/**
 * The usage log (docs/features/usage-log.md): off until the person turns it on in App menu > Privacy, on each device separately. Each visit
 * (one page load) is a list of timed lines: screens opened, buttons tapped (by their fixed test id), shortcut keys, edits (by operation name),
 * undo and redo, errors (by kind), freezes, with the app version. Never typed text, file names, media, project names or track names.
 * Kept in this browser's local storage; the oldest visits are dropped to stay under the caps. Finished visits are uploaded at most once a day
 * to a private repository (upload.ts), only where the person turned the log on under the text that says so. Pure and framework-free (unit tested).
 */

export type UsageKind =
  | "screen" // a screen or dialog opened (its test id) or the app view (home, editor, diagnostics)
  | "tap" // a button or control tapped (its test id, with ids and numbers taken out)
  | "key" // a shortcut key (never a character typed in a text field)
  | "edit" // one undo step's operation names (split, trim_out, ...)
  | "undo"
  | "redo"
  | "error" // kind and where, never the message
  | "freeze" // the page did not respond for `n` ms
  | "ready" // the engine is up: `name` is the backend, `n` ms since the page started
  | "media" // a media file's state or a reconnect result: a fixed word from MEDIA_NAMES (`n` = how many files), never a file name
  | "hidden" // the app went to the background
  | "shown"; // and came back

/** One line: [ms since the visit began, kind, name, number?]. Arrays keep the stored log small. The number is ms for freeze and ready,
 * how many times in a row for tap and key (absent = once), and how many files for media. */
export type UsageLine = [number, UsageKind, string, number?];

export interface Visit {
  /** Random, to tell visits apart (and to de-duplicate a later upload). */
  id: string;
  /** Epoch ms of the first line. */
  start: number;
  /** Epoch ms of the last line. */
  end: number;
  app: string;
  /** browser | desktop | mobile (the app shells) */
  shell: string;
  /** phone | tablet | computer, from the screen size */
  form: string;
  os: string;
  browser: string;
  lang: string;
  lines: UsageLine[];
  /** Lines not kept because the visit reached MAX_LINES. */
  dropped?: number;
}

export interface UsageFile {
  overcut_usage_log: 1;
  /** Random id made when the log was turned on (tells family devices apart without naming anyone); a new one each time it is turned on. */
  device: string;
  saved: string;
  visits: Visit[];
}

export const MAX_VISITS = 60;
export const MAX_LINES = 2000;
/** Upper bound of the stored JSON (UTF-16 length is close enough). Local storage gives each site about 5 MB; the projects need the rest. */
export const MAX_CHARS = 400_000;

export const KEY_ON = "overcut.usage.on";
export const KEY_VISITS = "overcut.usage.visits";
export const KEY_DEVICE = "overcut.usage.device";
/** `{ day, ok, ids }`: the last day an upload was tried, the last day one worked, and the visits already uploaded. */
export const KEY_SENT = "overcut.usage.sent";
/** KEY_ON is "1" when the log was turned on while it stayed on the device (PR 558's wording), "2" when turned on under the text that says it uploads. */
const ON_LOCAL = "1";
const ON_UPLOAD = "2";

export interface SentState { day: string; ok: string; ids: string[] }

export type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const localStore = (): Store | null => { try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; } };

const randomId = (): string => {
  try { if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID().slice(0, 13); } catch { /* fall through */ }
  return Math.random().toString(36).slice(2, 15);
};

// ---- what may be logged: names only ----

/**
 * Test ids whose last part is something the person named (a track, a saved look or effect preset): that part is cut off. A unit test
 * (tests/unit/usage-log.test.ts) fails when a new test id template puts a name-like variable where this list does not cut it.
 */
const NAME_TAIL = /^(mixer-(?:strip|solo|mute|holds|fx-amount|fx|fader|duck-db|duck|db)|track-[a-z]+|col-mine|fxm?-preset)-.+$/;

/**
 * A test id as it may be logged: lower-case ASCII words only. A part with a digit (an id or a number) becomes `#`, a track name is cut off, and
 * anything else that is not a plain word ends the name. Returns null when nothing safe is left.
 */
export function safeName(testId: string | null | undefined): string | null {
  if (!testId) return null;
  const s = testId.trim();
  const tail = NAME_TAIL.exec(s);
  if (tail) return `${tail[1]}-#`;
  const out: string[] = [];
  for (const part of s.split(/[-_.]/)) {
    if (/^[a-z]+$/.test(part)) out.push(part.length > 24 ? "#" : part);
    else if (/^[a-z0-9]+$/.test(part)) out.push("#");
    else { out.push("#"); break; } // upper case, spaces, Hebrew, punctuation: possibly a name, so stop here
  }
  while (out.length > 1 && out[out.length - 1] === "#" && out[out.length - 2] === "#") out.pop();
  const name = out.join("-").slice(0, 60);
  return /[a-z]/.test(name) ? name : null;
}

/** A key for the log, or null when it should not be logged (typing, plain modifiers, held keys). */
export function safeKey(ev: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean; repeat?: boolean }, typing: boolean): string | null {
  if (ev.repeat || /^(Shift|Control|Alt|Meta|AltGraph|CapsLock|Tab|Dead|Unidentified|Process)$/.test(ev.key)) return null;
  const mods = `${ev.ctrlKey ? "Ctrl+" : ""}${ev.metaKey ? "Meta+" : ""}${ev.altKey ? "Alt+" : ""}`;
  if (typing && !mods && ev.key !== "Escape" && ev.key !== "Enter") return null; // text the person types stays private, and so do the arrows and Backspace inside a text field
  const key = ev.key === " " ? "Space" : ev.key;
  if (key.length === 1 && !/^[\x21-\x7e]$/.test(key)) return null; // a letter of another alphabet: could only be typing
  if (key.length > 1 && !/^[A-Za-z0-9]+$/.test(key)) return null;
  return `${mods}${ev.shiftKey && (mods || key.length > 1) ? "Shift+" : ""}${key.length === 1 ? key.toLowerCase() : key}`;
}

/** An error as it may be logged: its kind and where it happened, plus a known error code (a fixed word) when it has one. Never the message. */
export function safeError(source: string, error: unknown): string {
  const where = safeName(source.toLowerCase()) ?? "app";
  const kind = error instanceof Error ? error.name : typeof error;
  const code = error && typeof error === "object" && "code" in error && typeof (error as { code: unknown }).code === "string" ? (error as { code: string }).code : "";
  const word = (s: string) => (/^[A-Za-z_]{1,32}$/.test(s) ? s : "");
  return [where, word(kind) || "Error", word(code)].filter(Boolean).join(" ");
}

/** The edit's operation names (fixed words from the engine's edit format), at most three, joined with "+". */
export function editName(ops: readonly { op?: unknown }[]): string | null {
  const names = [...new Set(ops.map((o) => (typeof o.op === "string" && /^[a-z_]{1,32}$/.test(o.op) ? o.op : null)).filter((n): n is string => !!n))];
  if (names.length === 0) return null;
  return names.length > 3 ? `${names.slice(0, 3).join("+")}+more` : names.join("+");
}

// ---- the device, coarsely (no model, no user agent string) ----

export function deviceOf(nav: { userAgent?: string; language?: string; maxTouchPoints?: number } | undefined, screenSize: { width: number; height: number } | undefined): { os: string; browser: string; form: string } {
  const ua = nav?.userAgent ?? "";
  const os = /Android/.test(ua) ? "android" : /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && (nav?.maxTouchPoints ?? 0) > 1) ? "ios" : /Windows/.test(ua) ? "windows" : /Mac OS X|Macintosh/.test(ua) ? "mac" : /CrOS/.test(ua) ? "chromeos" : /Linux/.test(ua) ? "linux" : "other";
  const browser = /SamsungBrowser/.test(ua) ? "samsung" : /Edg\//.test(ua) ? "edge" : /Firefox\/|FxiOS/.test(ua) ? "firefox" : /CriOS|Chrome\//.test(ua) ? "chrome" : /Safari\//.test(ua) ? "safari" : "other";
  const short = screenSize ? Math.min(screenSize.width, screenSize.height) : 0;
  const form = !short ? "unknown" : short < 600 ? "phone" : short < 1000 && (nav?.maxTouchPoints ?? 0) > 0 ? "tablet" : "computer";
  return { os, browser, form };
}

// ---- the log ----

export interface UsageLog {
  enabled(): boolean;
  /** On, and agreed to the daily upload (turned on under the text that says so, or agreed later). */
  uploads(): boolean;
  /** Turning it on (which now includes the daily upload) starts a visit; turning it off deletes everything kept. */
  setEnabled(on: boolean): void;
  /** A log turned on while it stayed on the device: the person agrees to the daily upload too. */
  agreeToUpload(): void;
  sent(): SentState;
  /** Finished visits not uploaded yet, oldest first (the visit in progress waits for a later day). */
  unsent(): Visit[];
  /** After an upload attempt on `day`: `ids` are the visits the server stored (none when it failed). */
  markSent(day: string, ids: readonly string[]): void;
  record(kind: UsageKind, name?: string, n?: number): void;
  /** The app version and shell, once known: set on the current visit (visits begun from now on get them through `info`). */
  setInfo(info: Partial<VisitInfo>): void;
  /** Writes the current visit to storage (debounced callers; also on hide). */
  flush(): void;
  /** Kept visits, newest first, the current one included. */
  visits(): Visit[];
  /** Deletes the kept visits and starts the current one afresh (the log stays on). */
  clear(): void;
  file(): UsageFile;
  /** Changes whenever something is recorded (for React's useSyncExternalStore). */
  version(): number;
  subscribe(l: () => void): () => void;
}

export interface VisitInfo { app: string; shell: string; form: string; os: string; browser: string; lang: string }

export function createUsageLog(opts: { store?: Store | null; now?: () => number; info: () => VisitInfo }): UsageLog {
  const store = opts.store === undefined ? localStore() : opts.store;
  const now = opts.now ?? Date.now;
  let current: Visit | null = null;
  let rev = 0;
  const listeners = new Set<() => void>();
  const changed = () => { rev++; listeners.forEach((l) => l()); };
  // A recorded line tells listeners a moment later, never inside the event that caused it: a tap is noted in the click's capture phase, and a
  // React re-render there would undo the checkbox's own toggle before React's change handler sees it (the switch could not be turned off).
  let pending = false;
  const later = () => {
    if (pending) return;
    pending = true;
    setTimeout(() => { pending = false; changed(); }, 0);
  };

  const flag = () => { try { return store?.getItem(KEY_ON) ?? null; } catch { return null; } };
  const on = () => { const f = flag(); return f === ON_LOCAL || f === ON_UPLOAD; };
  const readSent = (): SentState => {
    try {
      const v = JSON.parse(store?.getItem(KEY_SENT) ?? "null") as Partial<SentState> | null;
      return { day: typeof v?.day === "string" ? v.day : "", ok: typeof v?.ok === "string" ? v.ok : "", ids: Array.isArray(v?.ids) ? v.ids.filter((x): x is string => typeof x === "string") : [] };
    } catch { return { day: "", ok: "", ids: [] }; }
  };
  const stored = (): Visit[] => {
    try {
      const v = JSON.parse(store?.getItem(KEY_VISITS) ?? "[]") as unknown;
      return Array.isArray(v) ? (v as Visit[]).filter((x) => x && typeof x.id === "string" && Array.isArray(x.lines)) : [];
    } catch { return []; }
  };
  const begin = (): Visit => {
    const t = now();
    current = { id: randomId(), start: t, end: t, ...opts.info(), lines: [] };
    return current;
  };

  return {
    enabled: on,
    uploads: () => flag() === ON_UPLOAD,
    agreeToUpload() {
      try { if (on()) store?.setItem(KEY_ON, ON_UPLOAD); } catch { /* storage blocked */ }
      changed();
    },
    sent: readSent,
    unsent() {
      if (!on()) return [];
      const done = new Set(readSent().ids);
      return stored().filter((v) => v.id !== current?.id && !done.has(v.id) && v.lines.length > 0).reverse();
    },
    markSent(day, ids) {
      const s = readSent();
      const next: SentState = { day, ok: ids.length > 0 ? day : s.ok, ids: [...s.ids, ...ids].slice(-(MAX_VISITS * 3)) };
      try { store?.setItem(KEY_SENT, JSON.stringify(next)); } catch { /* tried again another day */ }
      changed();
    },
    setEnabled(v) {
      try {
        if (v) {
          store?.setItem(KEY_ON, ON_UPLOAD);
          if (!store?.getItem(KEY_DEVICE)) store?.setItem(KEY_DEVICE, randomId());
          begin();
        } else {
          store?.removeItem(KEY_ON); store?.removeItem(KEY_VISITS); store?.removeItem(KEY_DEVICE); store?.removeItem(KEY_SENT);
          current = null;
        }
      } catch { /* storage blocked: the switch simply does not stick */ }
      changed();
    },
    record(kind, name = "", n) {
      if (!on()) return;
      const v = current ?? begin();
      const t = now();
      if (v.lines.length >= MAX_LINES) { v.dropped = (v.dropped ?? 0) + 1; return; }
      const at = Math.max(0, t - v.start);
      // The same tap or key again within 2 s (arrow keys held down, a button tapped repeatedly): one line with a count.
      const last = v.lines[v.lines.length - 1];
      if ((kind === "tap" || kind === "key") && last && last[1] === kind && last[2] === name && at - last[0] < 2000) {
        last[3] = (last[3] ?? 1) + 1;
        v.end = t;
        later();
        return;
      }
      v.lines.push(n === undefined ? [at, kind, name] : [at, kind, name, Math.round(n)]);
      v.end = t;
      later();
    },
    setInfo(info) { if (current) Object.assign(current, info); },
    flush() {
      if (!on() || !current || current.lines.length === 0) return;
      const cur = current;
      const others = stored().filter((x) => x.id !== cur.id);
      let list = [cur, ...others].slice(0, MAX_VISITS);
      let text = JSON.stringify(list);
      while (text.length > MAX_CHARS && list.length > 1) { list = list.slice(0, -1); text = JSON.stringify(list); } // oldest visits go first
      try { store?.setItem(KEY_VISITS, text); } catch {
        // storage full (the projects come first): keep only this visit
        try { store?.setItem(KEY_VISITS, JSON.stringify([cur])); } catch { /* nothing kept this time */ }
      }
    },
    visits() {
      if (!on()) return [];
      const cur = current;
      const rest = stored().filter((x) => !cur || x.id !== cur.id);
      return cur && cur.lines.length > 0 ? [cur, ...rest] : rest;
    },
    clear() {
      try { store?.removeItem(KEY_VISITS); } catch { /* nothing kept */ }
      if (on()) begin();
      changed();
    },
    file() {
      let device = "";
      try { device = store?.getItem(KEY_DEVICE) ?? ""; } catch { /* none */ }
      return { overcut_usage_log: 1, device, saved: new Date(now()).toISOString(), visits: this.visits() };
    },
    version: () => rev,
    subscribe(l) { listeners.add(l); return () => void listeners.delete(l); },
  };
}

/**
 * The media lines (fixed words only). missing / needs-permission: a project opened with files that are not on this device, or that wait for
 * "Allow access". relink-*: the result of choosing one missing file again (wrong-added: a different file, kept as a new clip). locate-*: "Locate files" (many at once). allow-found: "Allow access".
 */
export const MEDIA_NAMES = [
  "missing", "needs-permission",
  "relink-found", "relink-wrong-file", "relink-wrong-added", "relink-cancelled", "relink-failed",
  "locate-found", "locate-none", "locate-cancelled", "locate-failed",
  "allow-found", "allow-failed",
] as const;
export type MediaName = (typeof MEDIA_NAMES)[number];
export const isMediaName = (s: string): s is MediaName => (MEDIA_NAMES as readonly string[]).includes(s);

// ---- reading it back in plain words ----

export interface VisitSummary { minutes: number; taps: number; edits: number; undos: number; errors: number; freezes: number; screens: number }

export function summarizeVisit(v: Visit): VisitSummary {
  const s: VisitSummary = { minutes: Math.max(0, (v.end - v.start) / 60_000), taps: 0, edits: 0, undos: 0, errors: 0, freezes: 0, screens: 0 };
  for (const [, kind] of v.lines) {
    if (kind === "tap" || kind === "key") s.taps++;
    else if (kind === "edit") s.edits++;
    else if (kind === "undo") s.undos++;
    else if (kind === "error") s.errors++;
    else if (kind === "freeze") s.freezes++;
    else if (kind === "screen") s.screens++;
  }
  return s;
}

export function summarizeAll(visits: readonly Visit[]): VisitSummary & { visits: number } {
  const all = { visits: visits.length, minutes: 0, taps: 0, edits: 0, undos: 0, errors: 0, freezes: 0, screens: 0 };
  for (const v of visits) {
    const s = summarizeVisit(v);
    all.minutes += s.minutes; all.taps += s.taps; all.edits += s.edits; all.undos += s.undos; all.errors += s.errors; all.freezes += s.freezes; all.screens += s.screens;
  }
  return all;
}

/** "export-go" reads as "export go" and "trim_out+move_clip" as "trim out, move clip"; `#` (an id or number) is left out. Keys stay as they are. */
export const readable = (name: string): string =>
  name.split("+").map((part) => part.split(/[-_]/).filter((p) => p && p !== "#").join(" ")).filter(Boolean).join(", ") || name;

/** A name for the saved file: `overcut-usage-2026-12-30.json`. */
export const usageFileName = (at = new Date()): string => `overcut-usage-${at.toISOString().slice(0, 10)}.json`;
