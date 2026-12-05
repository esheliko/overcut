/**
 * Saved text styles (M3 T3-01, TX-03, `docs/features/text.md`): a person names the look of a title and applies it to other titles later. Kept on
 * this device (local storage, like the app's other settings), never in the project, so they work offline and across projects. A style is every
 * text property except the words and karaoke word times. The list functions are pure (`tests/unit/text-styles.test.ts`); `styleStore` keeps the
 * list and tells the views.
 */
import type { Op, Project, TextContent } from "@app/engine-client";
import { subtitleTrackOf, trackStyleOf } from "../subtitles/subtitleModel";

export type TextLook = Omit<TextContent, "text" | "words">;
export type SavedStyle = { id: string; name: string; look: TextLook };

export const STYLE_KEY = "overcut.textStyles";
export const MAX_STYLES = 50;
export const NAME_MAX = 40;

/** The look of `content`: everything but its words. */
export function lookOf(content: TextContent): TextLook {
  const look: Partial<TextContent> = structuredClone(content);
  delete look.text;
  delete look.words;
  return look as TextLook;
}

/** `content` with `look` applied: its words (and word times) stay, every style field comes from the look (fields the look lacks are cleared). */
export function applyLook(content: TextContent, look: TextLook): TextContent {
  const next: TextContent = { text: content.text, ...structuredClone(look) };
  if (content.words) next.words = content.words;
  return next;
}

const cleanName = (name: string): string => name.replace(/\s+/g, " ").trim().slice(0, NAME_MAX);

/** A unique name: `name`, else `name 2`, `name 3`... */
function uniqueName(list: readonly SavedStyle[], name: string, except?: string): string {
  const taken = new Set(list.filter((s) => s.id !== except).map((s) => s.name.toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  for (let n = 2; ; n++) {
    const next = `${name.slice(0, NAME_MAX - String(n).length - 1)} ${n}`;
    if (!taken.has(next.toLowerCase())) return next;
  }
}

/** Adds a style named `name` (blank -> `fallback`) to the front; the oldest drops off past `MAX_STYLES`. */
export function saveStyle(list: readonly SavedStyle[], id: string, name: string, content: TextContent, fallback: string): SavedStyle[] {
  const style: SavedStyle = { id, name: uniqueName(list, cleanName(name) || fallback), look: lookOf(content) };
  return [style, ...list].slice(0, MAX_STYLES);
}

/** Renames a style; a blank name leaves it as it was. */
export function renameStyle(list: readonly SavedStyle[], id: string, name: string): SavedStyle[] {
  const n = cleanName(name);
  if (!n) return [...list];
  return list.map((s) => (s.id === id ? { ...s, name: uniqueName(list, n, id) } : s));
}

export function deleteStyle(list: readonly SavedStyle[], id: string): SavedStyle[] {
  return list.filter((s) => s.id !== id);
}

/** The list stored under `STYLE_KEY`, dropping anything malformed (a hand-edited or older entry never breaks the panel). */
export function parseStyles(raw: string | null): SavedStyle[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return [];
    return v.filter((s): s is SavedStyle => !!s && typeof s === "object" && typeof (s as SavedStyle).id === "string" && typeof (s as SavedStyle).name === "string" && !!(s as SavedStyle).look && typeof (s as SavedStyle).look === "object").slice(0, MAX_STYLES);
  } catch {
    return [];
  }
}

/** The selected titles and cues (not graphics), in timeline order. */
export function selectedTexts(project: Project | null, selection: ReadonlySet<string>) {
  const out = [];
  for (const tr of project?.sequences[0]?.tracks ?? []) for (const c of tr.clips) if (selection.has(c.id) && c.text && !c.text.shape) out.push(c);
  return out;
}

/**
 * Ops that give every selected text clip `look` (a subtitle cue restyles its track once, as the Text tab does). `keepMotion`: each clip keeps its own
 * animation (the Text tool's quick styles, FD-4, are a look only; a saved style carries its animation).
 */
export function applyLookOps(project: Project | null, selection: ReadonlySet<string>, look: TextLook, keepMotion = false): Op[] {
  const ops: Op[] = [];
  const tracks = new Set<string>();
  for (const c of selectedTexts(project, selection)) {
    const next = applyLook(c.text!, look);
    if (keepMotion) { if (c.text!.motion) next.motion = structuredClone(c.text!.motion); else delete next.motion; }
    const sub = subtitleTrackOf(project, c.id);
    if (sub) {
      if (!tracks.has(sub.id)) ops.push({ op: "set_subtitle_style", track: sub.id, style: trackStyleOf(next) });
      tracks.add(sub.id);
    } else ops.push({ op: "set_clip_text", clip: c.id, text: next });
  }
  return ops;
}

const read = (): SavedStyle[] => { try { return parseStyles(localStorage.getItem(STYLE_KEY)); } catch { return []; } };
let styles: SavedStyle[] | null = null;
const subs = new Set<() => void>();

/** This device's saved styles. */
export const styleStore = {
  get: (): SavedStyle[] => (styles ??= read()),
  subscribe: (cb: () => void): (() => void) => { subs.add(cb); return () => { subs.delete(cb); }; },
  set(next: SavedStyle[]): void {
    styles = next;
    try { localStorage.setItem(STYLE_KEY, JSON.stringify(next)); } catch { /* storage unavailable: the styles last for this visit */ }
    subs.forEach((f) => f());
  },
};
