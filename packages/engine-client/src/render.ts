import { alphaI420Size, fillAlphaI420 } from "./export/alpha-plane";
/**
 * The one compositor as the web UI and the exporter see it (M1-023): the Rust `app_render::Compositor` behind `crates/wasm` (`GpuRenderer`),
 * running in a Worker on an `OffscreenCanvas`. WebGPU when the browser has it, else WebGL2 (wgpu's GLES backend), chosen from the adapter.
 * Layer geometry is in sequence pixels and scales to the output size; the same call serves the preview (`present`) and export (`readback`).
 */

import type { Background, BlendMode, Fit } from "./model.generated";
import type { LayerFxData, TransformValues } from "./types";

/**
 * Pixels of one layer: a decoded WebCodecs frame (imported on the GPU, no CPU copy), a bitmap, or RGBA bytes (sRGB, straight alpha; read a canvas
 * with `getImageData`). `key` (a positive whole number) names exactly these bytes, e.g. a cached title bitmap (M3 W1-05): while the compositor
 * slot still holds them they are not sent or uploaded again. Never reuse a key for other pixels.
 */
export type LayerSource = VideoFrame | ImageBitmap | { rgba: Uint8Array; key?: number };

/** The compositor's number for a blend mode: `BlendMode::code` in `crates/model` (append, never reorder). */
const BLEND_CODES: Record<BlendMode, number> = { normal: 0, multiply: 1, screen: 2, overlay: 3, darken: 4, lighten: 5, add: 6, soft_light: 7, difference: 8 };
export const blendCode = (b: BlendMode | undefined): number => (b ? BLEND_CODES[b] : 0);

/**
 * Where a worker finds the text of a LUT a layer's effect names (`LayerEffect.lut`) when the compositor does not hold it yet (T1-08): the device's LUT
 * library. Called once per key (again after 2 s if it found nothing); `ready` fires after a load so the picture can be drawn again.
 */
export type LutLoader = (key: string) => Promise<string | null> | string | null;
let lutLoader: LutLoader | undefined;
let lutReady: (() => void) | undefined;
export function setLutLoader(load: LutLoader | undefined, ready?: () => void): void {
  lutLoader = load;
  lutReady = ready;
}

export interface GpuLayer {
  source: LayerSource;
  /** Coded size of the pixels (before display rotation). */
  width: number;
  height: number;
  /** Display rotation of the media, clockwise degrees (the probe's `rotation`). */
  rotation: number;
  /** Layer centre in sequence pixels. */
  center: [number, number];
  /** Scale of the displayed (rotated) pixel size. */
  scale: [number, number];
  /** Transform rotation, radians clockwise. */
  angle: number;
  opacity: number;
  /** How the layer combines with those below it (T1-07). Default normal. */
  blend?: BlendMode;
  /** Crop of the upright picture: fractions removed from the left, top, right, bottom (on screen, after `flip`). Default none. `center`/`scale`/`angle` describe the whole uncropped picture. */
  crop?: [number, number, number, number];
  /** Mirror horizontally / vertically about the picture's centre. Default none. */
  flip?: [boolean, boolean];
  /** This layer is the sequence's image background (T3-02, `VideoLayer.backdrop`), always the bottom one. Copied by `layerOf`. */
  backdrop?: boolean;
  /** Effects on this layer's picture, in order (EF-20, `docs/features/effects.md`): run on the upright, cropped picture before it is placed. */
  effects?: readonly LayerEffect[];
  /** This layer is the incoming picture of a transition from the layer directly before it in the list (the outgoing one). */
  transition?: LayerTransition;
  /**
   * M4 T2-03 (`docs/features/nested.md`): `adjust` = an adjustment layer: no picture of its own (`source` is ignored); its `effects` run on
   * everything drawn below it at its `depth`, over the whole canvas. `group` = a nested clip: its picture is the layers just before it with a
   * greater `depth`, composited on their own, placed like a `width` x `height` picture. Absent: `source` is the picture.
   */
  kind?: "adjust" | "group";
  /** How many nested clips the layer is inside (0 = the canvas itself). Default 0. */
  depth?: number;
}

/** The `source` of a layer that has no picture of its own (`kind` adjust or group). */
export const NO_PICTURE: LayerSource = { rgba: new Uint8Array(0) };

/** One effect use: a catalogue id, its flat value list in UI units (`EffectParam` order; missing values take the defaults), clip-local seconds. */
export interface LayerEffect {
  id: string;
  params?: readonly number[];
  time?: number;
  /** The LUT its `lut` parameter reads (format 2): a key given to {@link GpuRenderer.setLut}. None: identity. */
  lut?: string;
}

/** LUT data for {@link GpuRenderer.setLut}: a `.cube` file's text, or numbers (curves): `dims` 3 = a cube of `size`^3 entries (red fastest), 1 =
 *  `size` entries of red, green, blue, master; 4 numbers per entry. */
export type LutSource = { cube: string } | { dims: 1 | 3; size: number; data: Float32Array };
/** What {@link GpuRenderer.setLut} read. */
export interface LutInfo {
  dims: 1 | 3;
  size: number;
  title: string;
}

/** A transition use: as {@link LayerEffect}, plus how far it has gone, 0..1. */
export interface LayerTransition extends LayerEffect {
  progress: number;
}

export interface RendererInfo {
  backend: "webgpu" | "webgl2";
  /** How layers are accumulated: `float16` linear, or the `srgb8` fallback (docs/features/render.md). */
  accum: "float16" | "srgb8";
  adapter: string;
}

export interface GpuRenderer {
  readonly info: RendererInfo;
  /** Size of the canvas in pixels. */
  resize(width: number, height: number): void;
  /** Composite `layers` (bottom first, geometry in `seq` pixels) and present into the canvas at its current size. `background`: what shows where no layer covers the canvas (TL-19; the evaluated frame's `background`, default black). */
  present(layers: readonly GpuLayer[], seq: { width: number; height: number }, background?: Background): void;
  /** Composite offscreen at `out` and read the frame back as RGBA8 (sRGB, tight). The array is reused by the next call: copy it out (a `VideoFrame` does). */
  readback(layers: readonly GpuLayer[], seq: { width: number; height: number }, out: { width: number; height: number }, background?: Background): Promise<Uint8Array>;
  /**
   * Transparent output (M4 T2-06): the project background is ignored and frames come out with straight alpha (colour not multiplied by alpha),
   * with alpha 0 where nothing is drawn. Sticks until changed. Only `readback` frames are meaningful (a canvas `present` is premultiplied by the browser).
   */
  setTransparent(on: boolean): void;
  /** Preview of a transparent export (M4 T2-06): no project background, and what the layers leave uncovered shows as a checkerboard. Sticks until changed. */
  setTransparentPreview(on: boolean): void;
  /** Compiles a catalogue effect or transition now, so the first frame that draws it does not (M4 T1-01, "compile on add"). Throws on an unknown id. */
  prepareEffect(id: string): void;
  /** Uploads a LUT under `key` (replacing that key's), for effects whose `lut` parameter names it ({@link LayerEffect.lut}; format 2, ADR 0022
   *  amendment 1). Throws on a `.cube` that does not parse (the message names the line). Upload once, not per frame: a frame only names the key. */
  setLut(key: string, lut: LutSource): LutInfo;
  /** Frees the LUT of `key`; effects that still name it read no LUT. */
  removeLut(key: string): void;
  /** GPU objects created so far; unchanged between steady-state frames. */
  allocStats(): { textures: number; buffers: number; bind_groups: number; /** Uncaptured GPU errors so far (a rejected copy or draw): 0 in a healthy run. */ errors: number };
  /** RGBA / YUV layer pictures uploaded from CPU memory so far (a keyed layer that is still resident adds none). */
  uploads(): number;
  dispose(): void;
}

/** The generated `GpuRenderer` class (crates/wasm/src/render.rs). */
export interface RawGpuRenderer {
  info(): string;
  alloc_stats(): string;
  resize(w: number, h: number): void;
  begin(): void;
  set_transparent(on: boolean): void;
  set_transparent_preview(on: boolean): void;
  set_background(mode: number, r: number, g: number, b: number, blur: number): void;
  add_rgba(rgba: Uint8Array, w: number, h: number, params: Float64Array, key: number): void;
  add_resident(w: number, h: number, params: Float64Array, key: number): boolean;
  uploads(): number;
  add_external(source: unknown, w: number, h: number, params: Float64Array): void;
  add_adjustment(w: number, h: number, params: Float64Array): void;
  add_group(w: number, h: number, params: Float64Array): void;
  prepare_effect(id: string): void;
  add_effect(id: string, params: Float64Array, n: number, time: number): void;
  set_transition(id: string, progress: number, params: Float64Array, n: number, time: number): void;
  set_lut_cube(key: string, text: string): string;
  set_lut(key: string, dims: number, size: number, data: Float32Array): void;
  remove_lut(key: string): void;
  effect_lut(key: string): void;
  render(seqW: number, seqH: number, outW: number, outH: number, present: boolean): void;
  read_rgba8(seqW: number, seqH: number, outW: number, outH: number, dest: Uint8Array): Promise<void>;
  free(): void;
}

/**
 * The compositor's code for a background (`GpuRenderer::set_background`): 0 black, 1 flat colour, 2 blurred bottom picture, 3 the bottom layer is the
 * image background, blurred and not drawn itself. An image that fills or fits is an ordinary bottom layer over black (0); so is a blurred image whose
 * picture is not in `layers` (missing media, still loading): black, never a blur of the clip above it. Unknown or absent = black.
 */
export function backgroundModeCode(background: Background | undefined, layers: readonly Pick<GpuLayer, "backdrop">[] = []): 0 | 1 | 2 | 3 {
  const mode = background?.mode;
  if (mode === "image") return background?.image_fit === "blur" && layers[0]?.backdrop ? 3 : 0;
  return mode === "colour" ? 1 : mode === "blur" ? 2 : 0;
}

/**
 * Where a `seq`-sized frame sits on an `out`-sized output: the sequence fitted inside the output and centred (letterbox or pillarbox), as the
 * sequence-pixel size of the whole output (`width` x `height`) and the shift (`dx`, `dy`, sequence pixels) that centres the sequence in it. The
 * compositor maps sequence pixels to output pixels by `out.width / width` from the top-left corner, so without this a 16:9 project exported at
 * 1080x1920 drew at the top of the frame (M4 sim8 N1). Shapes within 1% of each other keep the plain width mapping (a preview canvas rounded to
 * whole pixels), so no hairline of background shows at an edge.
 */
export function frameOn(seq: { width: number; height: number }, out: { width: number; height: number }): { width: number; height: number; dx: number; dy: number } {
  if (!(seq.width > 0 && seq.height > 0 && out.width > 0 && out.height > 0)) return { width: seq.width, height: seq.height, dx: 0, dy: 0 };
  const kx = out.width / seq.width;
  const ky = out.height / seq.height;
  if (Math.abs(kx - ky) <= 0.01 * Math.max(kx, ky)) return { width: seq.width, height: seq.height, dx: 0, dy: 0 };
  const k = Math.min(kx, ky);
  const width = out.width / k;
  const height = out.height / k;
  return { width, height, dx: (width - seq.width) / 2, dy: (height - seq.height) / 2 };
}

/** Wraps the generated class: packs layer parameters into one reused array and keeps the readback buffer. Pure glue, unit tested with a fake. */
export function wrapRenderer(raw: RawGpuRenderer, canvas: { width: number; height: number }): GpuRenderer {
  const info = JSON.parse(raw.info()) as RendererInfo;
  const params = new Float64Array(15);
  /** Effect values, reused for every effect (the renderer reads the first `n`); 64 covers the largest manifest (16 colour parameters). */
  const values = new Float64Array(64);
  const fill = (v: readonly number[] | undefined): number => {
    const n = Math.min(v?.length ?? 0, values.length);
    for (let i = 0; i < n; i++) values[i] = v![i]!;
    return n;
  };
  let buf = new Uint8Array(0);
  let transparent = false;
  let sentTransparent = false;
  let checker = false;
  let sentChecker = false;
  // LUTs the compositor holds, those being fetched from the library, and keys the library did not have (retried after a moment).
  const held = new Set<string>();
  const loading = new Map<string, Promise<void>>();
  const missing = new Map<string, number>();
  const fetchLut = (key: string): Promise<void> => {
    const going = loading.get(key);
    if (going) return going;
    const retryAt = missing.get(key);
    if (!lutLoader || (retryAt !== undefined && Date.now() < retryAt)) return Promise.resolve();
    const p = Promise.resolve(lutLoader(key))
      .then((text) => {
        if (text === null) missing.set(key, Date.now() + 2000);
        else {
          raw.set_lut_cube(key, text);
          held.add(key);
          missing.delete(key);
        }
      })
      .catch(() => void missing.set(key, Date.now() + 2000))
      .finally(() => {
        loading.delete(key);
        if (held.has(key)) lutReady?.();
      });
    loading.set(key, p);
    return p;
  };
  const lutKeys = (layers: readonly GpuLayer[]): string[] => layers.flatMap((l) => (l.effects ?? []).flatMap((e) => (e.lut && !held.has(e.lut) ? [e.lut] : [])));
  const add = (layers: readonly GpuLayer[], background: Background | undefined, at: { dx: number; dy: number }): void => {
    raw.begin();
    if (checker !== sentChecker) raw.set_transparent_preview((sentChecker = checker));
    if (transparent !== sentTransparent) raw.set_transparent((sentTransparent = transparent));
    const [r, g, b] = background?.colour ?? [0, 0, 0];
    raw.set_background(backgroundModeCode(background, layers), r ?? 0, g ?? 0, b ?? 0, background?.blur ?? 50);
    for (const l of layers) {
      params[0] = l.center[0] + at.dx;
      params[1] = l.center[1] + at.dy;
      params[2] = l.scale[0];
      params[3] = l.scale[1];
      params[4] = l.angle;
      params[5] = Math.min(1, Math.max(0, l.opacity));
      params[6] = l.rotation;
      const crop = l.crop;
      params[7] = crop ? crop[0] : 0;
      params[8] = crop ? crop[1] : 0;
      params[9] = crop ? crop[2] : 0;
      params[10] = crop ? crop[3] : 0;
      params[11] = l.flip?.[0] ? 1 : 0;
      params[12] = l.flip?.[1] ? 1 : 0;
      params[13] = blendCode(l.blend);
      params[14] = l.depth ?? 0;
      if (l.kind === "adjust") raw.add_adjustment(l.width, l.height, params);
      else if (l.kind === "group") raw.add_group(l.width, l.height, params);
      else if ("rgba" in l.source) {
        const key = l.source.key ?? 0;
        if (!(key > 0 && raw.add_resident(l.width, l.height, params, key))) raw.add_rgba(l.source.rgba, l.width, l.height, params, key);
      } else raw.add_external(l.source, l.width, l.height, params);
      if (l.effects) {
        for (const e of l.effects) {
          raw.add_effect(e.id, values, fill(e.params), e.time ?? 0);
          if (e.lut) {
            // not in the compositor yet: this frame draws the effect without it and the library load redraws
            if (held.has(e.lut)) raw.effect_lut(e.lut);
            else void fetchLut(e.lut);
          }
        }
      }
      if (l.transition) raw.set_transition(l.transition.id, l.transition.progress, values, fill(l.transition.params), l.transition.time ?? 0);
    }
  };
  return {
    info,
    resize: (w, h) => {
      canvas.width = Math.max(1, Math.round(w));
      canvas.height = Math.max(1, Math.round(h));
      raw.resize(canvas.width, canvas.height);
    },
    present(layers, seq, background) {
      const f = frameOn(seq, canvas);
      add(layers, background, f);
      raw.render(f.width, f.height, canvas.width, canvas.height, true);
    },
    async readback(layers, seq, out, background) {
      const wait = lutKeys(layers);
      if (wait.length) await Promise.all(wait.map(fetchLut)); // an exported frame never misses its LUT because the library was slow
      const f = frameOn(seq, out);
      add(layers, background, f);
      const n = out.width * out.height * 4;
      if (buf.length !== n) buf = new Uint8Array(n);
      await raw.read_rgba8(f.width, f.height, out.width, out.height, buf);
      return buf;
    },
    setTransparentPreview: (on) => {
      checker = on;
    },
    setTransparent: (on) => {
      transparent = on;
    },
    allocStats: () => JSON.parse(raw.alloc_stats()) as { textures: number; buffers: number; bind_groups: number; errors: number },
    prepareEffect: (id) => raw.prepare_effect(id),
    setLut(key, lut) {
      if ("cube" in lut) {
        const info = JSON.parse(raw.set_lut_cube(key, lut.cube)) as LutInfo;
        held.add(key);
        return info;
      }
      raw.set_lut(key, lut.dims, lut.size, lut.data);
      held.add(key);
      return { dims: lut.dims, size: lut.size, title: "" };
    },
    removeLut: (key) => {
      held.delete(key);
      raw.remove_lut(key);
    },
    uploads: () => raw.uploads(),
    dispose: () => raw.free(),
  };
}

/** A coded width shown with non-square pixels (`pixelAspect` horizontal : vertical): 1440 at [4, 3] is 1920. Square or absent: unchanged. */
export function widened(width: number, pixelAspect?: [number, number]): number {
  const [h, v] = pixelAspect ?? [1, 1];
  return h > 0 && v > 0 && h !== v ? Math.round((width * h) / v) : width;
}

/**
 * A video track's upright display size: the coded size with non-square pixels widened (`pixelAspect`, an HDV 1440x1080 clip is 1920x1080), then
 * turned by its display rotation. Every place that sizes or places the picture uses this, never the coded size.
 */
export function uprightSize(v: { width: number; height: number; rotation?: number; pixelAspect?: [number, number] }): { width: number; height: number } {
  const wide = widened(v.width, v.pixelAspect);
  const turned = ((((v.rotation ?? 0) % 180) + 180) % 180) === 90;
  return turned ? { width: v.height, height: wide } : { width: wide, height: v.height };
}

/**
 * How much to scale a picture of `width` x `height` (displayed, i.e. after any right-angle rotation) so it fits inside the canvas without cropping
 * ("contain": letterbox or pillarbox). 1 when the picture already has the canvas's size or shape; never enlarges beyond fitting the canvas.
 */
export function containScale(pic: { width: number; height: number; rotation?: number }, canvas: { width: number; height: number }): number {
  const turned = (((pic.rotation ?? 0) % 180) + 180) % 180 === 90;
  const w = turned ? pic.height : pic.width;
  const h = turned ? pic.width : pic.height;
  if (!(w > 0 && h > 0 && canvas.width > 0 && canvas.height > 0)) return 1;
  return Math.min(canvas.width / w, canvas.height / h);
}

/** Size a `width` x `height` picture is drawn at on a `canvas` for `fit` (the size that `scale` 1 means), as a pair of scale factors. */
export function fitScale(fit: Fit, pic: { width: number; height: number }, canvas: { width: number; height: number }): [number, number] {
  if (!(pic.width > 0 && pic.height > 0 && canvas.width > 0 && canvas.height > 0)) return [1, 1];
  const kx = canvas.width / pic.width;
  const ky = canvas.height / pic.height;
  if (fit === "stretch") return [kx, ky];
  const k = fit === "cover" ? Math.max(kx, ky) : Math.min(kx, ky);
  return [k, k];
}

/**
 * The clip's transform (M2-003 `props`) -> compositor geometry (M2-024). Pure; units are sequence pixels, `display` is the picture's upright size.
 * Order: fit (contain/cover/stretch) -> scale -> the pivot (anchor) sits at canvas centre + position -> rotation about the pivot -> flip about the
 * picture centre -> crop of the source fractions (flip swaps which on-screen edge a source edge is).
 */
export function placeLayer(
  props: Pick<TransformValues, "position" | "scale" | "rotation" | "anchor" | "crop" | "flip" | "fit">,
  display: { width: number; height: number },
  canvas: { width: number; height: number },
  /** Scale 1 is the picture's own size, `fit` is ignored (a title, M3 T1-03: its size comes from the font size). */
  natural = false,
): { center: [number, number]; scale: [number, number]; angle: number; crop: [number, number, number, number]; flip: [boolean, boolean] } {
  const [fx, fy] = natural ? [1, 1] : fitScale(props.fit, display, canvas);
  const sx = fx * props.scale[0];
  const sy = fy * props.scale[1];
  const w = display.width * sx;
  const h = display.height * sy;
  const angle = (props.rotation * Math.PI) / 180;
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  // Picture centre relative to the pivot, rotated clockwise (y down).
  const lx = -props.anchor[0] * w;
  const ly = -props.anchor[1] * h;
  const [ax, ay] = [canvas.width / 2 + props.position[0] * canvas.width, canvas.height / 2 + props.position[1] * canvas.height];
  const [l, t, r, b] = props.crop;
  const [fh, fv] = props.flip;
  return {
    center: [ax + lx * c - ly * s, ay + lx * s + ly * c],
    scale: [sx, sy],
    angle,
    crop: [fh ? r : l, fv ? b : t, fh ? l : r, fv ? t : b],
    flip: [fh, fv],
  };
}

/**
 * The engine's layer description (`evaluate`) plus the decoded picture -> the compositor's layer. The one mapping both the preview and the exporter use.
 * With `canvas` (the project's size) the clip's `props` are applied (fit, scale, anchor-pivoted rotation, flip, position, crop; see `placeLayer`); a
 * picture of another shape is fitted inside the canvas by default (a 16:9 clip on a 9:16 canvas is letterboxed). `pic.display` is the picture's real
 * upright size when `pic` itself is a smaller stand-in (a thumbnail). Without `canvas` the layer keeps the placement the engine gave.
 */
export function layerOf(
  l: { transform: { center: [number, number]; scale: [number, number]; rotation: number }; props?: TransformValues; opacity: number; blend?: BlendMode; backdrop?: boolean; fx?: LayerFxData; depth?: number },
  pic: { source: LayerSource; width: number; height: number; rotation?: number; display?: { width: number; height: number } },
  canvas?: { width: number; height: number },
): GpuLayer {
  const rotation = pic.rotation ?? 0;
  if (canvas && l.props) {
    const turned = (((rotation % 180) + 180) % 180) === 90;
    const upright = { width: turned ? pic.height : pic.width, height: turned ? pic.width : pic.height };
    const display = pic.display ?? upright;
    const p = placeLayer(l.props, display, canvas);
    // `scale` multiplies the pixel size of the pixels we hand over, so a smaller stand-in grows to the real display size.
    const scale: [number, number] = [(p.scale[0] * display.width) / upright.width, (p.scale[1] * display.height) / upright.height];
    const out: GpuLayer = { source: pic.source, width: pic.width, height: pic.height, rotation, center: p.center, scale, angle: p.angle, opacity: l.opacity, crop: p.crop, flip: p.flip };
    if (l.blend && l.blend !== "normal") out.blend = l.blend;
    if (l.backdrop) out.backdrop = true;
    if (l.depth) out.depth = l.depth;
    return withFx(out, l.fx);
  }
  const k = canvas ? containScale(pic, canvas) : 1;
  const scale: [number, number] = k === 1 ? l.transform.scale : [l.transform.scale[0] * k, l.transform.scale[1] * k];
  const out: GpuLayer = { source: pic.source, width: pic.width, height: pic.height, rotation, center: l.transform.center, scale, angle: l.transform.rotation, opacity: l.opacity };
  if (l.blend && l.blend !== "normal") out.blend = l.blend;
  if (l.backdrop) out.backdrop = true;
  if (l.depth) out.depth = l.depth;
  return withFx(out, l.fx);
}

/**
 * An evaluated layer that has no picture of its own (M4 T2-03): an adjustment layer (`adjust`) or a nested clip's picture (`nest`), as the
 * compositor's layer, or `undefined` for any other layer. Both are the canvas's size; a nested clip is placed by its transform like a picture of
 * that size. Every host maps these before looking for media to decode.
 */
export function syntheticLayerOf(
  l: { adjust?: boolean; nest?: boolean; transform: { center: [number, number]; scale: [number, number]; rotation: number }; props?: TransformValues; opacity: number; blend?: BlendMode; fx?: LayerFxData; depth?: number },
  canvas: { width: number; height: number },
): GpuLayer | undefined {
  if (!l.adjust && !l.nest) return undefined;
  const pic = { source: NO_PICTURE, width: Math.max(1, Math.round(canvas.width)), height: Math.max(1, Math.round(canvas.height)), rotation: 0 };
  const out = layerOf(l, pic, canvas);
  out.kind = l.adjust ? "adjust" : "group";
  return out;
}

/** The evaluated effects and transition of a layer (`FrameDescription.fx`, evaluated in Rust) -> the renderer's `effects` and `transition`. */
export function withFx(out: GpuLayer, fx: LayerFxData | undefined): GpuLayer {
  if (!fx) return out;
  if (fx.effects?.length) out.effects = fx.effects.map((e) => (e.lut ? { id: e.effect, params: e.values, time: fx.time, lut: e.lut } : { id: e.effect, params: e.values, time: fx.time }));
  if (fx.transition) out.transition = { id: fx.transition.effect, progress: fx.transition.progress, params: fx.transition.values, time: fx.time };
  return out;
}

/** Moves each `FrameDescription.fx` entry onto its layer (`layer.fx`), where `layerOf` reads it. Call on every evaluated frame. */
export function attachFx<T extends { layers: { fx?: LayerFxData }[]; fx?: (LayerFxData & { layer: number })[] }>(d: T): T {
  if (d.fx) for (const f of d.fx) if (d.layers[f.layer]) d.layers[f.layer]!.fx = f;
  return d;
}

/** Frames reach the encoder tagged as full-range sRGB, like a canvas capture. */
const SRGB_FRAME: VideoColorSpaceInit = { primaries: "bt709", transfer: "iec61966-2-1", matrix: "rgb", fullRange: true };

/** A `VideoFrame` that carries its alpha picture (transparent export, side-stream mode). */
export type AlphaCarrier = VideoFrame & { alpha?: VideoFrame };

/**
 * One exported frame: composite offscreen at the output size and hand the encoder a `VideoFrame`. `readback` (GPU -> RGBA bytes -> VideoFrame) is
 * deterministic and does not depend on the canvas; `canvas` snapshots the presented canvas (no readback). Same shader pass either way.
 */
export async function renderExportFrame(
  renderer: GpuRenderer,
  canvas: OffscreenCanvas,
  mode: "readback" | "canvas",
  layers: readonly GpuLayer[],
  seq: { width: number; height: number },
  times: { timestamp: number; duration: number },
  background?: Background,
  /** Transparent export without encoder alpha: also make the alpha picture (I420, Y = alpha) and attach it as `frame.alpha` (the output closes it). Needs `readback`. */
  withAlpha?: boolean,
): Promise<VideoFrame> {
  if (mode === "canvas") {
    renderer.present(layers, seq, background);
    return new VideoFrame(canvas, times);
  }
  const out = { width: canvas.width, height: canvas.height };
  const px = await renderer.readback(layers, seq, out, background);
  const frame = new VideoFrame(px, { format: "RGBA", codedWidth: out.width, codedHeight: out.height, colorSpace: SRGB_FRAME, ...times });
  if (withAlpha) {
    const bytes = fillAlphaI420(px, out.width, out.height, new Uint8Array(alphaI420Size(out.width, out.height)));
    (frame as AlphaCarrier).alpha = new VideoFrame(bytes, { format: "I420", codedWidth: out.width, codedHeight: out.height, colorSpace: { primaries: "bt709", transfer: "bt709", matrix: "bt709", fullRange: true }, ...times });
  }
  return frame;
}
