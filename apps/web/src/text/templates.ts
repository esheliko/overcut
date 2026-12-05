/**
 * Text templates (M3 T3-01, TX-03, `docs/features/text.md`): ready-made titles. Each is a preset of the existing text properties (font, size,
 * colour, outline, shadow, box, wrap, alignment), its animation (#355) and where it sits on the canvas; nothing new crosses to the engine, so
 * templates work offline and draw the same in the preview and every export. Pure; the unit test is `tests/unit/text-styles.test.ts`.
 */
import type { ClipTransform, TextContent } from "@app/engine-client";

export const TEMPLATES = ["lower_third", "big_title", "caption", "quote", "call_to_action", "countdown", "end_card", "label"] as const;
export type TemplateId = (typeof TEMPLATES)[number];

const TICKS = 705_600_000;
const s = (seconds: number): number => Math.round(seconds * TICKS);
const BLACK: [number, number, number] = [0, 0, 0];
const WHITE: [number, number, number] = [255, 255, 255];
const SOFT = { colour: BLACK, opacity: 0.55, offset_x: 0.04, offset_y: 0.06, blur: 0.1 };

type Template = { look: Omit<TextContent, "text">; at?: { x: number; y: number } };

const LOOK: Record<TemplateId, Template> = {
  // Name and role at the lower left: a dark box, slides up in, fades out.
  lower_third: {
    look: { font: "sans", size: 0.055, colour: WHITE, align: "left", line_spacing: 1.2, wrap: 0.45, background: { colour: [17, 17, 17], opacity: 0.8, padding: 0.35 },
      motion: { in: { preset: "slide_up", duration: s(0.5) }, out: { preset: "fade", duration: s(0.4) } } },
    at: { x: -0.22, y: 0.3 },
  },
  // One big word in the middle: display font, pops in letter by letter.
  big_title: {
    look: { font: "display", size: 0.2, colour: WHITE, align: "center", line_spacing: 1.05, wrap: 0.9, shadow: SOFT, motion: { in: { preset: "pop", by: "character", duration: s(0.8) }, out: { preset: "fade", duration: s(0.5) } } },
  },
  // Words near the bottom like a subtitle: white with a black outline.
  caption: {
    look: { font: "sans", size: 0.06, colour: WHITE, align: "center", line_spacing: 1.2, wrap: 0.8, stroke: { colour: BLACK, width: 0.14 }, balance: true },
    at: { x: 0, y: 0.36 },
  },
  // A quotation: serif, word by word.
  quote: {
    look: { font: "serif", size: 0.07, colour: [255, 246, 220], align: "center", line_spacing: 1.35, wrap: 0.7, shadow: SOFT, motion: { in: { preset: "word_reveal", duration: s(1.2) }, out: { preset: "fade", duration: s(0.5) } } },
  },
  // "Subscribe" / "Link below": a bright box that breathes.
  call_to_action: {
    look: { font: "sans", size: 0.07, colour: BLACK, align: "center", line_spacing: 1.2, wrap: 0.6, background: { colour: [255, 212, 0], opacity: 1, padding: 0.35 },
      motion: { in: { preset: "pop", duration: s(0.4) }, loop: { preset: "pop", duration: s(1.2) } } },
    at: { x: 0, y: 0.28 },
  },
  // A big number ("3", "Top 10"): display font, thick outline, pops in.
  countdown: {
    look: { font: "display", size: 0.4, colour: WHITE, align: "center", line_spacing: 1, wrap: 0.9, stroke: { colour: BLACK, width: 0.06 }, motion: { in: { preset: "pop", duration: s(0.3) }, out: { preset: "fade", duration: s(0.3) } } },
  },
  // The last card: centred, fades in slowly.
  end_card: {
    look: { font: "serif", size: 0.09, colour: WHITE, align: "center", line_spacing: 1.3, wrap: 0.8, motion: { in: { preset: "fade", duration: s(1) }, out: { preset: "fade", duration: s(1) } } },
  },
  // A small tag at the top left (a place, a date).
  label: {
    look: { font: "sans", size: 0.04, colour: WHITE, align: "left", line_spacing: 1.2, wrap: 0.4, letter_spacing: 0.08, background: { colour: [10, 132, 255], opacity: 0.9, padding: 0.3 },
      motion: { in: { preset: "fade", duration: s(0.3) } } },
    at: { x: -0.3, y: -0.38 },
  },
};

/** A template's text content with `words`. */
export function templateContent(id: TemplateId, words: string): TextContent {
  return { text: words, ...structuredClone(LOOK[id].look) };
}

/** Where the template puts its title (canvas widths / heights from the centre), as a clip transform; undefined = centred. */
export function templateTransform(id: TemplateId): ClipTransform | undefined {
  const at = LOOK[id].at;
  return at ? { position_x: { value: at.x }, position_y: { value: at.y } } : undefined;
}
