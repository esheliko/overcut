/** Command palette logic (M2-041): which commands the palette offers and in what order. Pure; the dialog is `Palette.tsx`. */
import { COMMANDS, type CommandDef } from "./registry";

/** The event the palette sends: `detail` is a `Command`. The timeline canvas listens and runs it (it forwards what it cannot do itself). */
export const COMMAND_EVENT = "overcut:command";
/** Asks the app to open the palette (the `palette` command, Ctrl/Cmd+K). */
export const PALETTE_EVENT = "overcut:palette";
/** Asks the export button to open the dialog (the `export` command, Ctrl/Cmd+E). */
export const EXPORT_EVENT = "overcut:export";
/** Asks the preview to play the in/out range (M2-046): `detail` is `{ start, end, loop }` in frames; it plays start to end and stops there, or loops. */
export const PLAY_RANGE_EVENT = "overcut:play-range";
export interface PlayRange { start: number; end: number; loop: boolean }

export const RECENT_MAX = 8;

/** What the palette lists: every command except the player's own keys (the preview panel owns those) and the palette itself. */
export const PALETTE_COMMANDS: readonly CommandDef[] = COMMANDS.filter((d) => d.context !== "transport" && d.context !== "preview" && d.command.c !== "palette");

/** Words typed so far must ALL appear (any order, any case) in the label. */
const matches = (label: string, q: string): boolean => {
  const l = label.toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => l.includes(w));
};

/** Commands matching `query` (in the label or the command's keywords), best first. Empty query: recently used first (most recent first), then the rest
 *  in registry order. With a query: labels that start with it, then the other matches; recent ones lead inside each group. */
export function searchCommands(query: string, label: (id: string) => string, recent: readonly string[], all: readonly CommandDef[] = PALETTE_COMMANDS, unavailable?: (d: CommandDef) => unknown, keywords?: (d: CommandDef) => string): CommandDef[] {
  const q = query.trim();
  const rank = (d: CommandDef) => { const i = recent.indexOf(d.id); return i < 0 ? recent.length : i; };
  // M4 UX-2: a command's hidden keywords match too ("filter", "green screen"), after the label's own matches.
  const base = all.map((d, order) => ({ d, order, name: label(d.id), more: keywords?.(d) ?? "" })).filter((x) => matches(`${x.name} ${x.more}`, q));
  const starts = (x: { name: string }) => (q && x.name.toLowerCase().startsWith(q.toLowerCase()) ? 0 : 1);
  const off = (d: CommandDef) => (unavailable?.(d) ? 1 : 0); // commands that cannot run now sort below the runnable ones
  const own = (x: { name: string }) => (matches(x.name, q) ? 0 : 1);
  base.sort((a, b) => off(a.d) - off(b.d) || (q ? starts(a) - starts(b) || own(a) - own(b) : 0) || rank(a.d) - rank(b.d) || a.order - b.order);
  return base.map((x) => x.d);
}

/** Recents after running `id`: it moves to the front, no duplicates, capped. */
export const pushRecent = (recent: readonly string[], id: string): string[] => [id, ...recent.filter((r) => r !== id)].slice(0, RECENT_MAX);

const KEY = "overcut.palette.recent";
export function loadRecent(): string[] {
  try { const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]"); return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, RECENT_MAX) : []; } catch { return []; }
}
export function saveRecent(recent: readonly string[]): void {
  try { localStorage.setItem(KEY, JSON.stringify(recent)); } catch { /* storage unavailable: recents just do not persist */ }
}

/** M5P-34: a clip, title or marker the palette can jump to by its name. `ticks` is where the playhead goes; `clip` is set for a clip or title (it gets selected). */
export interface Place { kind: "clip" | "title" | "marker"; key: string; name: string; ticks: number; clip?: string }
export const PLACES_MAX = 8;

/** Clips, titles and markers whose name holds every typed word (the first matches start-of-name first, then timeline order). Nothing for an empty query. */
export function searchPlaces(query: string, scene: { id: readonly string[]; name: readonly string[]; tStart: ArrayLike<number>; trackFirst: ArrayLike<number>; trackText: ArrayLike<number>; markers: readonly { id: string; name: string; ticks: number; beat?: boolean }[] }): Place[] {
  const q = query.trim();
  if (!q) return [];
  const out: Place[] = [];
  const nTracks = scene.trackText.length;
  for (let t = 0; t < nTracks; t++) {
    for (let i = scene.trackFirst[t]!; i < scene.trackFirst[t + 1]!; i++) {
      const name = scene.name[i] ?? "";
      // A linked video + sound pair is one hit (same name, same start): the picture first.
      if (name && matches(name, q) && !out.some((o) => o.clip && o.name === name && o.ticks === scene.tStart[i])) out.push({ kind: scene.trackText[t] ? "title" : "clip", key: scene.id[i]!, name, ticks: scene.tStart[i]!, clip: scene.id[i]! });
    }
  }
  for (const m of scene.markers) if (!m.beat && m.name && matches(m.name, q)) out.push({ kind: "marker", key: m.id, name: m.name, ticks: m.ticks });
  const lead = q.toLowerCase();
  const starts = (p: Place) => (p.name.toLowerCase().startsWith(lead) ? 0 : 1);
  return out.map((p, order) => ({ p, order })).sort((a, b) => starts(a.p) - starts(b.p) || a.order - b.order).slice(0, PLACES_MAX).map((x) => x.p);
}
