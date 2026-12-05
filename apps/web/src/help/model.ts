/**
 * In-app help (M3 T3-07, UX-13): pure logic for the Help panel. Articles are bundled JSON (`articles/en.json`, offline); the keyboard cheat
 * sheet is built from the live keymap, so a remapped key shows as remapped. Key references in article text are `{key:<command id>}` tokens.
 */
import { COMMANDS, chordLabel, type CommandDef, type Keymap } from "../commands/registry";

export interface Article { id: string; title: string; keywords: string[]; intro: string; steps: string[]; tips?: string[] }

/** The shortcut groups in the order the cheat sheet shows them (the shortcuts dialog's order). */
export const SHEET_GROUPS = ["app", "edit", "tool", "track", "select", "clip", "playhead", "marker", "picture", "view", "transport", "range", "media", "record"] as const;

const norm = (s: string): string => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");
const words = (q: string): string[] => norm(q).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Replaces `{key:id}` with the command's first key as the user sees it now (`label(id)`), or `fallback` when it has none. */
export function fillKeys(text: string, label: (id: string) => string, fallback = "—"): string {
  return text.replace(/\{key:([\w.]+)\}/g, (_, id: string) => label(id) || fallback);
}

/** Articles matching `query`, best first. Every word must appear somewhere (title, keywords, text); a title hit outranks a keyword hit,
 *  which outranks a body hit. Empty query: all articles in their bundled order. */
export function searchArticles(articles: readonly Article[], query: string, label: (id: string) => string = () => ""): Article[] {
  const q = words(query);
  if (q.length === 0) return [...articles];
  const scored = articles.map((a, order) => {
    const title = norm(a.title), keys = norm(a.keywords.join(" ")), body = norm(fillKeys([a.intro, ...a.steps, ...(a.tips ?? [])].join(" "), label));
    let score = 0;
    for (const w of q) {
      const s = title.includes(w) ? 3 : keys.includes(w) ? 2 : body.includes(w) ? 1 : 0;
      if (s === 0) return null;
      score += s;
    }
    return { a, order, score };
  }).filter((x): x is { a: Article; order: number; score: number } => x !== null);
  scored.sort((x, y) => y.score - x.score || x.order - y.order);
  return scored.map((x) => x.a);
}

export interface SheetRow { id: string; name: string; keys: string[] }
export interface SheetGroup { group: string; rows: SheetRow[] }

/** The keyboard cheat sheet: every command that has a key in `keymap`, grouped, with its keys as labels. `query` filters by name or key. */
export function cheatSheet(keymap: Keymap, name: (id: string) => string, apple = false, query = "", commands: readonly CommandDef[] = COMMANDS): SheetGroup[] {
  const q = words(query);
  const groups: SheetGroup[] = [];
  const order = [...SHEET_GROUPS, ...new Set(commands.map((d) => d.id.split(".")[0]!).filter((g) => !(SHEET_GROUPS as readonly string[]).includes(g)))];
  for (const g of order) {
    const rows: SheetRow[] = [];
    for (const d of commands) {
      if (!d.id.startsWith(`${g}.`)) continue;
      const chords = keymap.get(d.id) ?? d.keys;
      if (chords.length === 0) continue;
      const row = { id: d.id, name: name(d.id), keys: chords.map((k) => chordLabel(k, apple)) };
      const hay = norm(`${row.name} ${row.keys.join(" ")}`);
      if (q.length && !q.every((w) => hay.includes(w))) continue;
      rows.push(row);
    }
    if (rows.length) groups.push({ group: g, rows });
  }
  return groups;
}
