/**
 * The Text tool (M3 T1-03, `docs/features/text.md`): adding a title at the playhead and the style fields of the Text tab. Pure; the views are
 * `TextTool.tsx` and `TextSection.tsx`, the unit test `tests/unit/text-model.test.ts`.
 */
import type { Clip, Op, Project, TextContent, Track } from "@app/engine-client";

/** The id text clips carry instead of media (`MediaId::NONE`). */
export const NO_MEDIA = "0".repeat(32);
/** A new title lasts 3 seconds. */
export const TEXT_SECONDS = 3;
const TICKS = 705_600_000;

export type TextPreset = "plain" | "outline" | "box";

/** The words a new title starts with, and its look per preset (white sans at 8% of the canvas height, centred, a little below the middle). */
export function presetContent(preset: TextPreset, words: string): TextContent {
  const base: TextContent = { text: words, font: "sans", size: 0.08, colour: [255, 255, 255], align: "center", line_spacing: 1.2, wrap: 0.9 };
  if (preset === "outline") return { ...base, stroke: { colour: [0, 0, 0], width: 0.08 }, shadow: { colour: [0, 0, 0], opacity: 0.5, offset_x: 0.04, offset_y: 0.06, blur: 0.08 } };
  if (preset === "box") return { ...base, size: 0.06, background: { colour: [0, 0, 0], opacity: 0.6, padding: 0.3 } };
  return base;
}

/** The single selected text clip, if the selection is exactly one. */
export function selectedTextClip(project: Project | null, selection: ReadonlySet<string>): Clip | null {
  if (!project || selection.size !== 1) return null;
  for (const tr of project.sequences[0]?.tracks ?? []) for (const c of tr.clips) if (selection.has(c.id) && c.text) return c;
  return null;
}

const free = (tr: Track, start: number, end: number): boolean => tr.clips.every((c) => c.start + c.duration <= start || c.start >= end);

/**
 * Ops that add a title at `at` (ticks) for `duration` ticks: on the highest text track with room there, else on a new text track on top of the
 * stack (titles draw over pictures). Returns the ops and the new clip's id.
 */
export function addTextOps(project: Project, at: number, duration: number, content: TextContent, newId: () => string, trackName: (n: number) => string): { ops: Op[]; clip: string } {
  const seq = project.sequences[0]!;
  const start = Math.max(0, Math.round(at));
  const end = start + Math.max(1, Math.round(duration));
  const ops: Op[] = [];
  let track = [...seq.tracks].reverse().find((tr) => tr.kind === "text" && !tr.locked && free(tr, start, end));
  if (!track) {
    const n = seq.tracks.filter((tr) => tr.kind === "text").length + 1;
    track = { id: newId(), kind: "text", name: trackName(n), muted: false, locked: false, clips: [] };
    ops.push({ op: "add_track", sequence: seq.id, track, index: seq.tracks.length });
  }
  const clip: Clip = { id: newId(), media: NO_MEDIA, start, source_in: 0, duration: end - start, speed: { num: 1, den: 1 }, text: content };
  ops.push({ op: "insert_clip", track: track.id, clip });
  return { ops, clip: clip.id };
}

/** Ticks of a new title on a sequence of rate `rate`: whole frames close to `TEXT_SECONDS`. */
export function textTicks(rate: { num: number; den: number }): number {
  const frame = (TICKS * rate.den) / rate.num;
  return Math.round(Math.round((TEXT_SECONDS * rate.num) / rate.den) * frame);
}

// ---- style fields: the ranges the engine accepts (`TextContent::validate`), so `set_clip_text` is never refused ------------------------------

export const SIZE_RANGE = { min: 1, max: 50 } as const; // percent of the canvas height
export const SPACING_RANGE = { min: -50, max: 200 } as const; // percent of the font size
export const LINE_RANGE = { min: 50, max: 400 } as const; // percent of the font size
export const WRAP_RANGE = { min: 5, max: 100 } as const; // percent of the canvas width
export const STROKE_RANGE = { min: 0, max: 30 } as const; // percent of the font size

const clamp = (v: number, lo: number, hi: number): number => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo);

/** A field change -> the new content, every number clamped into the engine's range. */
export type TextEdit =
  | { k: "text"; v: string }
  | { k: "font"; v: TextContent["font"] }
  | { k: "align"; v: NonNullable<TextContent["align"]> }
  | { k: "colour"; v: string }
  | { k: "size" | "spacing" | "line" | "wrap"; v: number }
  | { k: "stroke"; on: boolean; colour?: string; width?: number }
  | { k: "shadow"; on: boolean }
  | { k: "box"; on: boolean; colour?: string; opacity?: number };

export function hexOf(c: readonly number[] | undefined): string {
  const [r = 0, g = 0, b = 0] = c ?? [];
  return `#${[r, g, b].map((x) => clamp(Math.round(x), 0, 255).toString(16).padStart(2, "0")).join("")}`;
}

/** A typed colour as `#rrggbb` (lower case), or null: `#rrggbb`, `rrggbb`, `#rgb` or `rgb`, spaces around ignored (M3 W1A-3). */
export function parseHex(text: string): string | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text.trim());
  if (!m) return null;
  const h = m[1]!.toLowerCase();
  return `#${h.length === 3 ? [...h].map((x) => x + x).join("") : h}`;
}

/** The colour field's swatches: the usual caption colours first. */
export const SWATCHES = [
  { id: "white", hex: "#ffffff" },
  { id: "yellow", hex: "#ffd400" },
  { id: "black", hex: "#000000" },
  { id: "red", hex: "#ff3b30" },
  { id: "blue", hex: "#0a84ff" },
] as const;

export function rgbOf(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [255, 255, 255];
  const n = parseInt(m[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function editText(c: TextContent, e: TextEdit): TextContent {
  switch (e.k) {
    case "text": return { ...c, text: e.v.slice(0, 5000) };
    case "font": return { ...c, font: e.v };
    case "align": return { ...c, align: e.v };
    case "colour": return { ...c, colour: rgbOf(e.v) };
    case "size": return { ...c, size: clamp(e.v, SIZE_RANGE.min, SIZE_RANGE.max) / 100 };
    case "spacing": return { ...c, letter_spacing: clamp(e.v, SPACING_RANGE.min, SPACING_RANGE.max) / 100 };
    case "line": return { ...c, line_spacing: clamp(e.v, LINE_RANGE.min, LINE_RANGE.max) / 100 };
    case "wrap": return { ...c, wrap: clamp(e.v, WRAP_RANGE.min, WRAP_RANGE.max) / 100 };
    case "stroke": {
      if (!e.on) return { ...c, stroke: undefined };
      const old = c.stroke ?? { colour: [0, 0, 0], width: 0.08 };
      return { ...c, stroke: { colour: e.colour ? rgbOf(e.colour) : old.colour, width: e.width === undefined ? old.width : clamp(e.width, STROKE_RANGE.min, STROKE_RANGE.max) / 100 } };
    }
    case "shadow": {
      if (!e.on) return { ...c, shadow: undefined };
      return { ...c, shadow: c.shadow ?? { colour: [0, 0, 0], opacity: 0.5, offset_x: 0.04, offset_y: 0.06, blur: 0.08 } };
    }
    case "box": {
      if (!e.on) return { ...c, background: undefined };
      const old = c.background ?? { colour: [0, 0, 0], opacity: 0.6, padding: 0.3 };
      return { ...c, background: { colour: e.colour ? rgbOf(e.colour) : old.colour, opacity: e.opacity === undefined ? old.opacity : clamp(e.opacity, 0, 100) / 100, padding: old.padding } };
    }
  }
}

/** The numbers the fields show (percent, whole or one decimal). */
export function fieldsOf(c: TextContent): { size: number; spacing: number; line: number; wrap: number; stroke: number } {
  const pct = (v: number | undefined, d: number) => Math.round((v ?? d) * 1000) / 10;
  return { size: pct(c.size, 0.08), spacing: pct(c.letter_spacing, 0), line: pct(c.line_spacing, 1.2), wrap: pct(c.wrap, 0.9), stroke: pct(c.stroke?.width, 0.08) };
}
