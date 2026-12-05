/**
 * Shapes, lines, arrows and SVG graphics (M3 T3-02, TX-07, `docs/features/shapes.md`). A graphic is a clip on a text track whose content has a
 * `shape` and no words, so it is placed, keyframed, split and exported like a title. Pure: the new graphic per kind, the field edits (clamped
 * to the ranges `Shape::validate` accepts) and the SVG file checks the UI can make before the engine's sanitiser. Unit test:
 * `tests/unit/shapes.test.ts`.
 */
import type { Shape, ShapeKind, TextContent } from "@app/engine-client";
import { rgbOf } from "../text/textModel";

export const SHAPE_KINDS = ["rect", "rounded_rect", "ellipse", "line", "arrow"] as const satisfies readonly ShapeKind[];
/** Largest SVG file the engine takes (`MAX_SVG_BYTES`). */
export const MAX_SVG_BYTES = 512 * 1024;
/** Sizes in % of the canvas height. */
export const SIZE_RANGE = { min: 0.2, max: 400 } as const;
export const STROKE_RANGE = { min: 0, max: 20 } as const;
export const CORNER_RANGE = { min: 0, max: 50 } as const;

const ACCENT: [number, number, number] = [10, 132, 255];
const WHITE: [number, number, number] = [255, 255, 255];

/** A new graphic of `kind`: a blue box (a third of the canvas height wide), white lines and arrows. */
export function newShape(kind: ShapeKind): Shape {
  switch (kind) {
    case "line": return { kind, width: 0.5, height: 0.02, stroke: { colour: WHITE, width: 0.012 } };
    case "arrow": return { kind, width: 0.5, height: 0.06, stroke: { colour: [255, 212, 0], width: 0.016 } };
    case "rounded_rect": return { kind, width: 0.6, height: 0.3, fill: ACCENT, corner: 0.2 };
    case "ellipse": return { kind, width: 0.35, height: 0.35, fill: ACCENT };
    default: return { kind, width: 0.6, height: 0.3, fill: ACCENT };
  }
}

/** The content of a graphic clip: no words, the shape. */
export const graphicContent = (shape: Shape): TextContent => ({ text: "", shape });

/** An imported SVG, `aspect` = its width / height: half the canvas height tall (wider pictures: at most 0.9 canvas heights wide). */
export function svgShape(svg: string, aspect: number): Shape {
  const a = Number.isFinite(aspect) && aspect > 0 ? Math.min(20, Math.max(0.05, aspect)) : 1;
  const height = Math.min(0.5, 0.9 / a);
  return { kind: "svg", width: Math.round(height * a * 1000) / 1000, height: Math.round(height * 1000) / 1000, svg };
}

const clamp = (v: number, lo: number, hi: number): number => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo);

export type ShapeEdit =
  | { k: "width" | "height" | "corner" | "fillOpacity"; v: number }
  | { k: "fill"; on: boolean; colour?: string }
  | { k: "stroke"; on: boolean; colour?: string; width?: number };

/** A field change -> the new shape, every number in the engine's range. Lines and arrows always keep a stroke (their colour and thickness). */
export function editShape(s: Shape, e: ShapeEdit): Shape {
  const line = s.kind === "line" || s.kind === "arrow";
  switch (e.k) {
    case "width": return { ...s, width: clamp(e.v, SIZE_RANGE.min, SIZE_RANGE.max) / 100 };
    case "height": return { ...s, height: clamp(e.v, SIZE_RANGE.min, SIZE_RANGE.max) / 100 };
    case "corner": return { ...s, corner: clamp(e.v, CORNER_RANGE.min, CORNER_RANGE.max) / 100 };
    case "fillOpacity": return { ...s, fill_opacity: clamp(e.v, 0, 100) / 100 };
    case "fill": {
      if (!e.on) return { ...s, fill: undefined };
      return { ...s, fill: e.colour ? rgbOf(e.colour) : s.fill ?? ACCENT };
    }
    case "stroke": {
      if (!e.on && !line) return { ...s, stroke: undefined };
      const old = s.stroke ?? { colour: WHITE, width: 0.01 };
      const width = e.width === undefined ? old.width : clamp(e.width, line ? 0.1 : STROKE_RANGE.min, STROKE_RANGE.max) / 100;
      return { ...s, stroke: { colour: e.colour ? rgbOf(e.colour) : old.colour, width } };
    }
  }
}

/** The numbers the fields show (% of the canvas height, one decimal). */
export function shapeFields(s: Shape): { width: number; height: number; stroke: number; corner: number; fillOpacity: number } {
  const pct = (v: number | undefined, d: number) => Math.round((v ?? d) * 1000) / 10;
  return { width: pct(s.width, 0.5), height: pct(s.height, 0.5), stroke: pct(s.stroke?.width, 0.01), corner: pct(s.corner, 0), fillOpacity: Math.round((s.fill_opacity ?? 1) * 100) };
}

/** Why an SVG file cannot be imported before the engine sees it, or null (the engine's sanitiser has the last word). */
export function svgFileProblem(name: string, size: number, text: string): "size" | "notSvg" | null {
  if (size > MAX_SVG_BYTES || text.length > MAX_SVG_BYTES) return "size";
  if (!/\.svg$/i.test(name) && !/<svg[\s>]/i.test(text)) return "notSvg";
  if (!/<svg[\s>/]/i.test(text)) return "notSvg";
  return null;
}

/** width / height of an SVG document from its root `viewBox`, else plain `width` / `height` (px), else 1 (as `app_model::svg_aspect`). */
export function svgAspect(text: string): number {
  const root = /<svg\b[^>]*>/i.exec(text)?.[0] ?? "";
  const attr = (n: string) => new RegExp(`\\s${n}\\s*=\\s*["']([^"']*)["']`, "i").exec(root)?.[1];
  const vb = attr("viewBox")?.split(/[\s,]+/).filter(Boolean).map(Number);
  if (vb && vb.length === 4 && vb[2]! > 0 && vb[3]! > 0) return vb[2]! / vb[3]!;
  const num = (v: string | undefined) => { const m = v ? /^\s*([\d.]+)\s*(px)?\s*$/.exec(v) : null; const x = m ? Number(m[1]) : NaN; return x > 0 ? x : NaN; };
  const w = num(attr("width")), h = num(attr("height"));
  return w > 0 && h > 0 ? w / h : 1;
}

/** A short timeline label for a graphic (language neutral). */
export function shapeLabel(s: Shape): string {
  return { rect: "▭", rounded_rect: "▢", ellipse: "◯", line: "—", arrow: "→", svg: "SVG" }[s.kind] ?? "◆";
}
