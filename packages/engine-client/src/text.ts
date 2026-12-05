/**
 * Text clips as pictures (M3 T1-03/T1-04, `docs/features/text.md`). The Rust `app-text` engine (`TextEngine` in the GPU wasm package) shapes,
 * wraps and rasterizes a clip's `text` into RGBA; the compositor then draws it like any picture with the clip's transform. The preview Worker
 * and both exporters go through `TextPainter` + `textLayerOf`, so a title is the same pixels in the preview and in the file.
 */

import type { Project, TextContent } from "./model.generated";
import type { TransformValues } from "./types";
import { placeLayer, type GpuLayer } from "./render";

/** The generated `TextEngine` class (crates/wasm/src/text.rs). */
export interface RawTextEngine {
  add_font(name: string, bytes: Uint8Array): void;
  has_font(name: string): boolean;
  render(contentJson: string, canvasW: number, canvasH: number, scale: number): Uint8Array;
  last_width(): number;
  last_height(): number;
  last_missing(): string;
  free(): void;
}

export interface TextModule {
  TextEngine: { new (): RawTextEngine; font_file(name: string): string | undefined; fonts_needed(contentJson: string): string };
}

/** A drawn title: RGBA (sRGB, straight alpha, tight) at `scale` bitmap pixels per sequence pixel. */
export interface TextRaster {
  rgba: Uint8Array;
  width: number;
  height: number;
  scale: number;
  /** Unique per drawn bitmap (M3 W1-05): the compositor keeps it in its GPU slot and uploads it again only when the key changes. */
  key?: number;
}

/** Keys of drawn bitmaps: unique in this realm, so one renderer never mistakes one bitmap for another. */
let nextKey = 1;

/** Fetches one bundled font file by name (`Inter-Bold.ttf`, ...). */
export type FontLoader = (file: string) => Promise<Uint8Array>;

/** Bitmap pixels per sequence pixel for an output of `outWidth` pixels: whole eighths, at most 2 (sharp on a small preview, a bounded cache). */
export function textScale(outWidth: number, seqWidth: number): number {
  if (!(outWidth > 0 && seqWidth > 0)) return 1;
  return Math.min(2, Math.max(1 / 8, Math.ceil((outWidth / seqWidth) * 8) / 8));
}

/** Clip id -> its text, for every text clip of the project (the evaluated layer names the clip; the host reads the content here). */
export function textsOf(project: Pick<Project, "sequences">): Map<string, TextContent> {
  const out = new Map<string, TextContent>();
  for (const s of project.sequences) for (const t of s.tracks) for (const c of t.clips) if (c.text) out.set(c.id, c.text);
  return out;
}

/**
 * Draws text clips with the wasm engine and keeps the last bitmaps (keyed by content, canvas and scale), so a still title costs one raster,
 * not one per frame. Fonts load on demand: `ready` awaits them (export); `draw` never waits (preview): it draws with what is loaded, starts
 * the missing ones and calls `onFonts` once they arrive so the caller can draw again.
 */
export class TextPainter {
  private readonly cache = new Map<string, TextRaster | null>();
  private readonly loading = new Map<string, Promise<void>>();
  private readonly failed = new Set<string>();
  onFonts?: () => void;

  constructor(
    private readonly mod: TextModule,
    private readonly engine: RawTextEngine,
    private readonly load: FontLoader,
    private readonly limit = 24,
  ) {}

  private needed(content: TextContent): string[] {
    try {
      return JSON.parse(this.mod.TextEngine.fonts_needed(JSON.stringify(content))) as string[];
    } catch {
      return [];
    }
  }

  private font(name: string): Promise<void> {
    if (this.engine.has_font(name) || this.failed.has(name)) return Promise.resolve();
    let p = this.loading.get(name);
    if (!p) {
      const file = this.mod.TextEngine.font_file(name);
      p = (file ? this.load(file) : Promise.reject(new Error(`no font ${name}`)))
        .then((bytes) => {
          this.engine.add_font(name, bytes);
          // Bitmaps drawn without this font are stale now.
          this.cache.clear();
        })
        .catch(() => {
          this.failed.add(name); // offline or a broken file: that script draws with the typeface, never an error
        })
        .finally(() => this.loading.delete(name));
      this.loading.set(name, p);
    }
    return p;
  }

  /** Resolves once every font `content` needs is loaded (or has failed to load). */
  async ready(content: TextContent): Promise<void> {
    await Promise.all(this.needed(content).map((n) => this.font(n)));
  }

  /** The bitmap of `content` on a `seq`-sized canvas at `scale`; undefined when there is nothing to draw (empty text, bad content). */
  draw(content: TextContent, seq: { width: number; height: number }, scale: number): TextRaster | undefined {
    const key = `${seq.width}x${seq.height}@${scale}:${JSON.stringify(content)}`;
    const hit = this.cache.get(key);
    if (hit !== undefined) {
      // Most recently used goes last.
      this.cache.delete(key);
      this.cache.set(key, hit);
      return hit ?? undefined;
    }
    const pending = this.needed(content).filter((n) => !this.engine.has_font(n) && !this.failed.has(n));
    if (pending.length) {
      void Promise.all(pending.map((n) => this.font(n))).then(() => this.onFonts?.());
    }
    let out: TextRaster | null = null;
    try {
      const rgba = this.engine.render(JSON.stringify(content), seq.width, seq.height, scale);
      const width = this.engine.last_width();
      const height = this.engine.last_height();
      out = width > 0 && height > 0 ? { rgba, width, height, scale, key: nextKey++ } : null;
    } catch {
      out = null; // content the engine refuses draws nothing; the file is still valid
    }
    // Drawn with a font missing: do not keep it, the next draw after the font arrives redoes it.
    if (!pending.length) {
      this.cache.set(key, out);
      while (this.cache.size > this.limit) this.cache.delete(this.cache.keys().next().value as string);
    }
    return out ?? undefined;
  }

  dispose(): void {
    this.cache.clear();
    this.engine.free();
  }
}

/**
 * A text clip's compositor layer: the bitmap placed by the clip's transform at its natural size (scale 1 = the font size the style asks
 * for; no fit), centred on the canvas plus `position`, rotated about the anchor, cropped and flipped like a picture.
 */
export function textLayerOf(l: { props: TransformValues; opacity: number }, raster: TextRaster, canvas: { width: number; height: number }): GpuLayer {
  const display = { width: raster.width / raster.scale, height: raster.height / raster.scale };
  const p = placeLayer(l.props, display, canvas, true);
  return {
    source: raster.key ? { rgba: raster.rgba, key: raster.key } : { rgba: raster.rgba },
    width: raster.width,
    height: raster.height,
    rotation: 0,
    center: p.center,
    scale: [p.scale[0] / raster.scale, p.scale[1] / raster.scale],
    angle: p.angle,
    opacity: l.opacity,
    crop: p.crop,
    flip: p.flip,
  };
}

/** Fetches fonts over HTTP from `base` (the app's `fonts/` folder). */
export function fetchFonts(base: string): FontLoader {
  return async (file) => {
    const r = await fetch(`${base}${file}`);
    if (!r.ok) throw new Error(`${file}: HTTP ${r.status}`);
    return new Uint8Array(await r.arrayBuffer());
  };
}

/** Opens a painter on the GPU wasm package (the compositing Workers already load it). `base`: URL of the fonts folder, ending in `/`. */
export async function openTextPainter(base = "/fonts/", load: FontLoader = fetchFonts(base)): Promise<TextPainter> {
  const { openWasmTextModule } = await import("./wasm");
  const wasm = await openWasmTextModule();
  return new TextPainter(wasm, new wasm.TextEngine(), load);
}

/**
 * The exporters' side (`export/web-env.ts`, `export/native.ts`): the text layers of a project, every font loaded before the first frame.
 * `layer` returns undefined for a layer that is not a title or draws nothing.
 */
export function createTextLayers(project: Pick<Project, "sequences">, base?: string): {
  layer(l: { clip: string; text?: boolean; props: TransformValues; opacity: number }, seq: { width: number; height: number }, out: { width: number }): Promise<GpuLayer | undefined>;
  dispose(): void;
} {
  const texts = textsOf(project);
  let painter: Promise<TextPainter> | undefined;
  const open = (): Promise<TextPainter> =>
    (painter ??= openTextPainter(base).then(async (p) => {
      for (const c of texts.values()) await p.ready(c);
      return p;
    }));
  return {
    async layer(l, seq, out) {
      const content = l.text ? texts.get(l.clip) : undefined;
      if (!content) return undefined;
      const p = await open();
      const raster = p.draw(content, seq, textScale(out.width, seq.width));
      return raster ? textLayerOf(l, raster, seq) : undefined;
    },
    dispose() {
      void painter?.then((p) => p.dispose());
    },
  };
}
