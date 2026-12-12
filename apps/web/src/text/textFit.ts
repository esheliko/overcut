/** Audit 5 (D2, N2: "I dragged Size to big and got a broken title, no warning"): whether a title's widest word runs off the picture, measured in the UI with
 *  the same font files the engine draws with (public/fonts), so the Text panel can say so and offer a one-tap fit. An estimate: the engine shapes the
 *  words itself, so a few per cent either way; Latin titles in the bundled fonts match closely. Fails soft: no font, no canvas = no warning. */
import type { TextContent } from "@app/engine-client";

const FILES: Record<string, string> = { sans: "Inter-Bold.ttf", serif: "Lora-Bold.ttf", display: "BebasNeue-Regular.ttf" };
const family = (font: string) => `overcut-measure-${font}`;
const loads = new Map<string, Promise<boolean>>();

/** Loads the measuring copy of a font once; resolves false when it cannot (offline before the first visit, an old browser). */
export function loadMeasureFont(font: string, base: string): Promise<boolean> {
  const file = FILES[font] ?? FILES.sans!;
  let p = loads.get(file);
  if (!p) {
    p = (async () => {
      if (typeof FontFace === "undefined" || typeof document === "undefined") return false;
      const face = new FontFace(family(font in FILES ? font : "sans"), `url(${base}${file})`);
      await face.load();
      document.fonts.add(face);
      return true;
    })().catch(() => false);
    loads.set(file, p);
  }
  return p;
}

export type Measure = (word: string, px: number) => number;

/** A measure on a 2D canvas in the measuring font, or null where there is no canvas. */
export function canvasMeasure(font: string): Measure | null {
  if (typeof document === "undefined") return null;
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return null;
  const fam = family(font in FILES ? font : "sans");
  return (word, px) => { ctx.font = `${px}px "${fam}"`; return ctx.measureText(word).width; };
}

/** The widest word of the title in canvas pixels (letter spacing included), for a picture `canvasH` tall. Pure, given `measure`. */
export function widestWord(c: TextContent, canvasH: number, measure: Measure): number {
  const px = Math.max(1, (c.size ?? 0.08) * canvasH), sp = (c.letter_spacing ?? 0) * px;
  let w = 0;
  for (const word of c.text.split(/\s+/)) if (word) w = Math.max(w, measure(word, px) + sp * Math.max(0, [...word].length - 1));
  return w;
}

/** How much of the picture's width the widest word takes (over 1 = it runs off the frame), and the size (percent) that fits it with a margin. */
export function fitOf(c: TextContent, canvasW: number, canvasH: number, measure: Measure): { ratio: number; fitPct: number } {
  const w = widestWord(c, canvasH, measure), ratio = w / Math.max(1, canvasW);
  const size = (c.size ?? 0.08) * 100;
  return { ratio, fitPct: Math.max(1, Math.floor((size * 0.92) / Math.max(ratio, 1e-6) * 2) / 2) };
}
