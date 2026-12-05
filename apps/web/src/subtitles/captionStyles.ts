/**
 * Caption style presets (M3 T1-06, `docs/features/subtitles.md`): one tap restyles a whole subtitle track. A preset sets the look (colour,
 * outline, shadow, box, karaoke highlight) and caption line breaks; it keeps the track's font, size, width and alignment. Pure; the unit
 * test is `tests/unit/subtitles.test.ts`.
 */
import type { TextContent } from "@app/engine-client";

export const CAPTION_STYLES = ["clean", "bold_box", "outline", "karaoke"] as const;
export type CaptionStyle = (typeof CAPTION_STYLES)[number];

/** The karaoke word's colour unless the track sets another: the yellow swatch. */
export const KARAOKE_YELLOW: [number, number, number] = [255, 212, 0];

type Look = Pick<TextContent, "colour" | "stroke" | "shadow" | "background" | "highlight">;

const LOOKS: Record<CaptionStyle, Look> = {
  clean: { colour: [255, 255, 255], shadow: { colour: [0, 0, 0], opacity: 0.8, offset_x: 0.03, offset_y: 0.05, blur: 0.12 } },
  bold_box: { colour: [255, 255, 255], background: { colour: [0, 0, 0], opacity: 0.75, padding: 0.25 } },
  outline: { colour: [255, 255, 255], stroke: { colour: [0, 0, 0], width: 0.16 } },
  karaoke: { colour: [255, 255, 255], stroke: { colour: [0, 0, 0], width: 0.14 }, highlight: KARAOKE_YELLOW },
};

/** `style` with the look of `preset`: the other look fields cleared, caption line breaks on. Karaoke keeps a highlight colour already chosen. */
export function applyCaptionStyle(style: TextContent, preset: CaptionStyle): TextContent {
  const look = LOOKS[preset];
  const next: TextContent = { ...style, stroke: undefined, shadow: undefined, background: undefined, highlight: undefined, ...look, balance: true };
  if (preset === "karaoke" && style.highlight) next.highlight = style.highlight;
  return next;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** The preset `style` looks like (the karaoke colour may differ), or null when it was changed by hand. */
export function captionStyleOf(style: TextContent): CaptionStyle | null {
  for (const id of CAPTION_STYLES) {
    const l = LOOKS[id];
    if (same(style.colour, l.colour) && same(style.stroke, l.stroke) && same(style.shadow, l.shadow) && same(style.background, l.background) && !!style.highlight === !!l.highlight) return id;
  }
  return null;
}
