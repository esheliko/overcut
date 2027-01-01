/**
 * The usage log (docs/features/usage-log.md): always on (owner, 2026-12-31), kept on this device only; App menu > Privacy shows it. Each visit
 * (one page load) is a list of timed lines: screens opened, buttons tapped (by their fixed test id), shortcut keys, edits (by operation name),
 * undo and redo, errors (by kind), freezes, with the app version. Never typed text, file names, media, project names or track names.
 * Kept in this browser's local storage only; the oldest visits are dropped to stay under the caps. Pure and framework-free (unit tested).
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
  | "wait" // something the person waited for (a fixed word from WAIT_NAMES): `n` ms from asking to done
  | "slow" // a tap or key whose answer took `n` ms (500 or more) to reach the screen: `name` is what was tapped, or `key`
  | "scroll" // one scroll gesture series (ended by 1.5 s of quiet) that went far or back and forth: `name` the area, `n` how far, in % of its height (or width)
  | "turns" // how many times that series changed direction (`n`), right after its scroll line
  | "zoom" // the timeline zoom changed in one series: `n` = new zoom as % of the old (50 = twice as much shows)
  | "hidden" // the app went to the background
  | "shown"; // and came back

/** One line: [ms since the visit began, kind, name, number?]. Arrays keep the stored log small. The number is ms for freeze, ready, wait and slow,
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
  /** In an upload only: these lines start at this line of the visit (a visit is sent in pieces as it grows; readers join them by id and offset). */
  from?: number;
}

export interface UsageFile {
  overcut_usage_log: 1;
  /** Random id made with the first visit on this device and kept (tells family devices apart without naming anyone). */
  device: string;
  saved: string;
  visits: Visit[];
}

export const MAX_VISITS = 60;
export const MAX_LINES = 2000;
/** Upper bound of the stored JSON (UTF-16 length is close enough). Local storage gives each site about 5 MB; the projects need the rest. */
export const MAX_CHARS = 400_000;

/** Was the on/off switch (gone since 2026-12-31: the log is always on). Removed when found. */
export const KEY_ON = "overcut.usage.on";
export const KEY_VISITS = "overcut.usage.visits";
export const KEY_DEVICE = "overcut.usage.device";
/** "0" once this person tapped Stop sending. Anything else: the log is sent each time they leave OverCut (on by default since 2026-12-31). */
export const KEY_UPLOAD = "overcut.usage.upload";
/** `{ ok, marks }`: when an upload last worked (ISO time), and for each kept visit how many of its lines are already sent. */
export const KEY_SENT = "overcut.usage.sent";

export interface SentState { ok: string; marks: Record<string, number> }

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
  /** Always on wherever there is local storage to keep it in. */
  enabled(): boolean;
  /** The log is sent each time this person leaves OverCut: on by default (owner, 2026-12-31), off once they tap Stop sending. */
  uploads(): boolean;
  /** Start sending again after Stop sending. */
  startUpload(): void;
  /** Stops sending (kept across visits); the log stays on the device. */
  stopUpload(): void;
  sent(): SentState;
  /** The lines not sent yet, oldest visit first, the one in progress included: each a copy of its visit with `from` and only the new lines. */
  unsent(): Visit[];
  /** After the server stored `pieces` (as `unsent` gave them, possibly cut shorter) at `at` (ISO time). */
  markSent(pieces: readonly Pick<Visit, "id" | "from" | "lines">[], at: string): void;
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

  // Always on (owner, 2026-12-31: "just keep it on always"); it stays on the device. The old switch's value is tidied away.
  try { store?.removeItem(KEY_ON); } catch { /* none */ }
  const on = () => !!store;
  const readSent = (): SentState => {
    try {
      const v = JSON.parse(store?.getItem(KEY_SENT) ?? "null") as Partial<SentState> | null;
      const marks: Record<string, number> = {};
      if (v?.marks && typeof v.marks === "object") for (const [k, n] of Object.entries(v.marks)) if (Number.isInteger(n) && n > 0) marks[k] = n;
      return { ok: typeof v?.ok === "string" ? v.ok : "", marks };
    } catch { return { ok: "", marks: {} }; }
  };
  const sending = () => { try { return on() && store!.getItem(KEY_UPLOAD) !== "0"; } catch { return false; } };
  const stored = (): Visit[] => {
    try {
      const v = JSON.parse(store?.getItem(KEY_VISITS) ?? "[]") as unknown;
      return Array.isArray(v) ? (v as Visit[]).filter((x) => x && typeof x.id === "string" && Array.isArray(x.lines)) : [];
    } catch { return []; }
  };
  const begin = (): Visit => {
    const t = now();
    try { if (store && !store.getItem(KEY_DEVICE)) store.setItem(KEY_DEVICE, randomId()); } catch { /* the file says "" */ }
    current = { id: randomId(), start: t, end: t, ...opts.info(), lines: [] };
    return current;
  };

  return {
    enabled: on,
    uploads: sending,
    startUpload() { try { store?.removeItem(KEY_UPLOAD); } catch { /* storage blocked */ } changed(); },
    stopUpload() { try { store?.setItem(KEY_UPLOAD, "0"); } catch { /* storage blocked */ } changed(); },
    sent: readSent,
    unsent() {
      if (!on()) return [];
      const { marks } = readSent();
      const all = [...(current && current.lines.length > 0 ? [current] : []), ...stored().filter((v) => v.id !== current?.id)];
      const out: Visit[] = [];
      for (const v of all) {
        const from = Math.min(marks[v.id] ?? 0, v.lines.length);
        if (from < v.lines.length) out.push({ ...v, from, lines: v.lines.slice(from) });
      }
      return out.reverse();
    },
    markSent(pieces, at) {
      const s = readSent();
      const kept = new Set([...(current ? [current.id] : []), ...stored().map((v) => v.id)]);
      const marks: Record<string, number> = {};
      for (const [k, n] of Object.entries(s.marks)) if (kept.has(k)) marks[k] = n; // visits removed to make room are forgotten
      for (const p of pieces) marks[p.id] = Math.max(marks[p.id] ?? 0, (p.from ?? 0) + p.lines.length);
      try { store?.setItem(KEY_SENT, JSON.stringify({ ok: pieces.length > 0 ? at : s.ok, marks } satisfies SentState)); } catch { /* sent again next time */ }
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

/** What a `wait` line names: fixed words, never what was imported, opened or exported. */
export const WAIT_NAMES = ["import", "sample", "open", "export", "export-failed", "export-cancelled"] as const;
export type WaitName = (typeof WAIT_NAMES)[number];
export const isWaitName = (s: string): s is WaitName => (WAIT_NAMES as readonly string[]).includes(s);

/** A scroll or zoom series ends after this much quiet. */
export const MOVE_QUIET_MS = 1500;
/** A series is logged when it went at least this many screens, or turned back at least twice (hunting for a place). */
export const SCROLL_MIN_SCREENS = 1.5;
export const SCROLL_MIN_TURNS = 2;
/** A turn counts once the content moved this far (px) the other way: a finger's jitter is not a turn. */
export const TURN_PX = 24;

type MoveKind = "scroll" | "turns" | "zoom";
interface Burst { dist: number; screen: number; dir: number; run: number; opp: number; turns: number; z0: number; z1: number; last: number }

/**
 * Turns per-frame positions of a scrolling area (`pos` px, `zoom` any scale, `screen` its visible size px) into one line per gesture series: how
 * far it went (in screens) and how often it turned back, and how much the zoom changed. `person` false = the app moved it (playback, a seek): not
 * counted. Pure: the caller gives the time and calls `idle` a moment after the last move.
 */
export function createMoveTracker(emit: (kind: MoveKind, area: string, n: number) => void) {
  const prev = new Map<string, { pos: number; zoom: number }>();
  const bursts = new Map<string, Burst>();
  const end = (area: string, b: Burst) => {
    bursts.delete(area);
    const screens = b.dist / Math.max(1, b.screen);
    if (screens >= SCROLL_MIN_SCREENS || b.turns >= SCROLL_MIN_TURNS) {
      emit("scroll", area, Math.round(screens * 100));
      if (b.turns > 0) emit("turns", area, b.turns);
    }
    const r = b.z1 / b.z0;
    if (Number.isFinite(r) && r > 0 && Math.abs(r - 1) >= 0.1) emit("zoom", area, Math.round(r * 100));
  };
  return {
    move(area: string, pos: number, zoom: number, screen: number, person: boolean, at: number): void {
      const p = prev.get(area);
      if (!p) { prev.set(area, { pos, zoom }); return; }
      const was = p.zoom, zoomed = zoom !== was, dx = pos - p.pos;
      p.pos = pos; p.zoom = zoom; // kept in place: the timeline calls this every frame
      if (prev.size > 50) prev.clear();
      if (!zoomed && (!person || dx === 0)) return;
      let b = bursts.get(area);
      if (b && at - b.last > MOVE_QUIET_MS) { end(area, b); b = undefined; }
      if (!b) { b = { dist: 0, screen, dir: 0, run: 0, opp: 0, turns: 0, z0: was, z1: was, last: at }; bursts.set(area, b); }
      b.last = at;
      b.screen = screen;
      if (zoomed) { b.z1 = zoom; return; } // a zoom moves the content too: not a scroll
      b.dist += Math.abs(dx);
      const d = Math.sign(dx);
      if (b.dir === 0) { b.run += dx; if (Math.abs(b.run) >= TURN_PX) b.dir = Math.sign(b.run); }
      else if (d === b.dir) b.opp = 0;
      else { b.opp += Math.abs(dx); if (b.opp >= TURN_PX) { b.turns++; b.dir = d; b.opp = 0; } }
    },
    /** Ends the series that have been quiet long enough; true while some are still going. */
    idle(at: number): boolean {
      for (const [area, b] of [...bursts]) if (at - b.last > MOVE_QUIET_MS) end(area, b);
      return bursts.size > 0;
    },
    /** Ends every series now (the app goes to the background). */
    flush(): void { for (const [area, b] of [...bursts]) end(area, b); },
  };
}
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
