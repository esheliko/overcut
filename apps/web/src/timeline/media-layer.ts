/** Real waveforms and filmstrips for the timeline canvas (M1-013), kept apart from `draw.ts` so timeline interaction work does not collide with it.
 *  Both paint from cached, pre-rendered bitmaps (`drawImage`): audio from 512-column waveform tiles, video from thumbnail ImageBitmaps.
 *  Nothing here builds paths or allocates per frame; data that has not arrived yet draws as a quiet placeholder and triggers a redraw when it lands. */
import type { Engine } from "@app/engine-client";
import { MediaCache, defaultStore, fingerprint } from "../media/cache";
import type { MediaHost } from "../media/host";
import { INTERVALS, THUMB_H, THUMB_W, ThumbService, intervalFor } from "../media/thumbs";
import { TILE_COLS, WaveformService } from "../media/waveform";
import type { Palette } from "./draw";
import type { Scene } from "./scene";
import { soundLaneOrdinal, waveInk } from "./soundLane";
import { LANE, type View } from "./view";

/** Geometry shared with draw.ts's clip body (y offset inside the lane and height). */
export const BODY_Y = 3, BODY_H = LANE - 7;
const WAVE_H = BODY_H - 4; // tiles are rendered at the full lane's height and drawn shorter in a thin lane
const FILM_Y = BODY_Y, FILM_H = BODY_H; // r14: the filmstrip is full-bleed inside the rounded body (the name chip floats over it)

/** A timeline paint slower than this (ms) while the view moves turns on `lean`. */
export const SLOW_PAINT_MS = 16;

export class MediaLayer {
  readonly waveforms: WaveformService;
  readonly thumbs: ThumbService;
  constructor(engine: Pick<Engine, "peaks">, host: MediaHost, cache: MediaCache = new MediaCache(defaultStore())) {
    this.hosts = host;
    this.waveforms = new WaveformService(engine, host, cache);
    this.thumbs = new ThumbService(host, cache);
  }
  private hosts: MediaHost;
  /** Media became readable again (relink, permission restored) or its file changed: drop what was derived while it was offline, free the
   *  old decoder handle and redraw, so waveforms and filmstrips are requested again. */
  async refresh(mediaId: string) {
    await this.hosts.release?.(mediaId);
    this.waveforms.invalidate(mediaId);
    this.waveforms.onChange();
  }
  /** A media file left the project: close its decoder handle and forget its derived state. */
  release(mediaId: string) { return this.refresh(mediaId); }
  /** True while the view is moving AND painting is slow: no NEW thumbnails are asked for (reading and decoding them costs the main thread), so panning
   *  and zooming stay fluid; asking resumes 120 ms after the motion stops. Thumbnails already in memory always draw (lane AH: this mode used to blank
   *  the whole filmstrip, and a finger that paused for a moment while scrubbing set it, so the pictures flickered away and back on the S24).
   *  Slow = the previous paint itself took longer than a frame (`SLOW_PAINT_MS`), not a gap between frames: an idle finger is not a slow device. */
  lean = false;
  private px = NaN; private pp = NaN; private lastMove = 0; private settleTimer = 0; private t0 = 0;
  /** How long the latest timeline paint took (ms), from `beginFrame` to `endFrame`. */
  paintMs = 0;
  private settle = () => {
    this.settleTimer = 0;
    if (performance.now() - this.lastMove < 120) { this.settleTimer = window.setTimeout(this.settle, 60); return; }
    this.lean = false;
    this.waveforms.onChange();
  };
  /** Set while a frame drew a thumbnail that is still fading in: the canvas schedules one more frame (and stops when nothing fades). */
  fading = false;
  /** Fade-in of a thumbnail (ms); 0 when the person asked for reduced motion. */
  readonly fadeMs = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 180;
  /** Call once per frame before drawing. */
  beginFrame(v: View, now: number) {
    this.fading = false;
    this.thumbs.frame++;
    this.t0 = now;
    const moved = v.scrollX !== this.px || v.pps !== this.pp;
    this.px = v.scrollX; this.pp = v.pps;
    if (moved) {
      if (this.paintMs > SLOW_PAINT_MS && !this.lean) this.lean = true;
      this.lastMove = now;
      if (this.lean && !this.settleTimer) this.settleTimer = window.setTimeout(this.settle, 120);
    }
  }
  /** Call once per frame after drawing (measures the paint for `lean`). */
  endFrame(now: number) { this.paintMs = now - this.t0; }
  /** Set by the canvas: request a redraw when data or tiles arrive. */
  set onChange(cb: () => void) { this.waveforms.onChange = cb; this.thumbs.onChange = cb; }
  /** Call once per frame before drawing: tiles follow the theme colour and pixel ratio. */
  setStyle(p: Palette, dpr: number) { readMusicInk(p); this.waveforms.setStyle({ color: "#ffffff", height: WAVE_H, dpr: Math.min(dpr, 2) }); } // tiles are white masks, tinted per clip kind on first use (waveInk); never above 2x
}

/** Waveform ink per clip kind (T2-06): sound (a clip's own or a voice) in the sound lane's green, music in amber, from the theme tokens `--clip-audio-wave` / `--clip-music-wave`
 *  (at least 3:1 on their body in the dark, light and high-contrast themes), so a music bed and a voice-over read apart at a glance. `music` defaults to the music strip colour. */
export { waveInk };
const inkOf = (p: Palette, kind: number, lane: number) => waveInk(p, kind, musicInk.ink || p.musicStrip, lane);
/** `--clip-music-wave`, read once per palette (a theme change builds a new palette object). */
const musicInk = { pal: null as Palette | null, ink: "" };
function readMusicInk(p: Palette) {
  if (musicInk.pal === p) return;
  musicInk.pal = p;
  try { musicInk.ink = typeof document === "undefined" ? "" : getComputedStyle(document.documentElement).getPropertyValue("--clip-music-wave").trim(); } catch { musicInk.ink = ""; }
}

type TileCanvas = HTMLCanvasElement | OffscreenCanvas;
/** Tinted copies of the white tiles, one per tile and ink, made once (not per frame) and dropped with the tile itself (weak keys). A theme change re-tints on next use. */
const tints = new WeakMap<object, { ink: string; c: TileCanvas }[]>();
/** Up to two inks per tile (r17 A-17: one media on two sound lanes is drawn in both lane inks without re-tinting every frame). */
function tinted(src: TileCanvas, ink: string): TileCanvas {
  const list = tints.get(src) ?? [];
  for (const h of list) if (h.ink === ink) return h.c;
  const old = list.length >= 2 ? list.shift() : undefined;
  const c = old?.c ?? (typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(src.width, src.height) : Object.assign(document.createElement("canvas"), { width: src.width, height: src.height }));
  if (c.width !== src.width || c.height !== src.height) { c.width = src.width; c.height = src.height; }
  const g = c.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!g) return src;
  g.globalCompositeOperation = "copy";
  g.drawImage(src as CanvasImageSource, 0, 0);
  g.globalCompositeOperation = "source-in"; // keep the mask's shape, take the ink's colour
  g.fillStyle = ink;
  g.fillRect(0, 0, c.width, c.height);
  g.globalCompositeOperation = "source-over";
  list.push({ ink, c });
  tints.set(src, list);
  return c;
}

/** Waveform for clip `i`, visible part [a, b] (screen x), clip origin `x`, lane top `y`. */
export function drawWaveform(ctx: CanvasRenderingContext2D, layer: MediaLayer, scene: Scene, i: number, x: number, a: number, b: number, y: number, v: View, p: Palette, laneH: number = LANE) {
  const m = scene.mediaById.get(scene.media[i]!);
  const bodyH = laneH - 7, mid = y + BODY_Y + bodyH / 2; // a thin side lane (round 9) draws the wave in its shorter body
  const a0 = ctx.globalAlpha; // a muted or hidden track is drawn faded: keep that
  const ink = inkOf(p, scene.clipKind[i]!, soundLaneOrdinal(scene, scene.clipTrack[i]!)); // r17 A-17: sound lanes take turns
  ctx.fillStyle = ink; // the wave's own ink per kind (T2-06; it was the label ink for every lane)
  ctx.globalAlpha = a0 * 0.5;
  ctx.fillRect(a, mid, b - a, 1); // baseline: visible while data is on its way, under the waveform otherwise
  ctx.globalAlpha = a0;
  if (!m) return;
  const e = layer.waveforms.request(m);
  if (!e.view || e.sampleRate === 0) return;
  const sr = e.sampleRate;
  const bucket = Math.max(5, Math.floor(Math.log2(sr / v.pps))); // tile column = 2^bucket frames, at most 1 column per screen pixel
  const tileFrames = TILE_COLS * 2 ** bucket;
  const tileSec = tileFrames / sr, tileW = tileSec * v.pps;
  const src = scene.srcIn[i]!;
  const t0 = Math.max(0, Math.floor((src + (a - x) / v.pps) / tileSec));
  const t1 = Math.floor((src + (b - x) / v.pps) / tileSec);
  const top = y + BODY_Y + 2;
  ctx.imageSmoothingEnabled = false; // tile columns map ~1:1 to pixels; nearest is much cheaper to rasterize than bilinear
  ctx.globalAlpha = a0 * 0.88; // a loud clip fills the lane: keep the shape quieter than the name chips
  for (let t = t0; t <= t1; t++) {
    const tile = layer.waveforms.tile(e, bucket, t);
    if (!tile) continue;
    const tx = x + (t * tileSec - src) * v.pps;
    const x0 = Math.max(a, tx), x1 = Math.min(b, tx + tileW);
    if (x1 <= x0) continue;
    const sx = ((x0 - tx) / tileW) * TILE_COLS, sw = ((x1 - x0) / tileW) * TILE_COLS;
    ctx.drawImage(tinted(tile.canvas as TileCanvas, ink) as CanvasImageSource, sx, 0, sw, tile.canvas.height, x0, top, x1 - x0, bodyH - 4);
  }
  ctx.globalAlpha = a0;
}

/** M5A-9: one picture of clip `i` (its first frame, from whichever thumbnail interval is already cached) filling the slot [x0, x1) of the lane at `y`. The reorder slots use a
 *  zoom the real timeline never asked thumbnails for, so the filmstrip there is blank placeholders; any cached frame of the clip beats a blank tile. False when none is cached. */
export function drawPoster(ctx: CanvasRenderingContext2D, layer: MediaLayer, scene: Scene, i: number, x0: number, x1: number, y: number): boolean {
  const m = scene.mediaById.get(scene.media[i]!);
  if (!m || x1 - x0 < 4) return false;
  const fp = fingerprint(m), src = scene.srcIn[i]!;
  let bmp: ImageBitmap | null = null;
  for (let iv = 0; iv < INTERVALS.length && !bmp; iv++) { const k = Math.max(0, Math.floor(src / INTERVALS[iv]!)); bmp = layer.lean ? layer.thumbs.peek(fp, iv, k) : layer.thumbs.get(m, fp, iv, k); } // lean: what is in memory, no new requests
  if (!bmp) return false;
  const slotAspect = (x1 - x0) / FILM_H, imgAspect = bmp.width / bmp.height;
  let cw = bmp.width, ch = bmp.height, cx = 0, cy = 0;
  if (slotAspect > imgAspect) { ch = bmp.width / slotAspect; cy = (bmp.height - ch) / 2; } else { cw = bmp.height * slotAspect; cx = (bmp.width - cw) / 2; }
  ctx.drawImage(bmp as CanvasImageSource, cx, cy, cw, ch, x0, y + FILM_Y, x1 - x0, FILM_H);
  return true;
}

/** Filmstrip for clip `i`. A slot whose own bitmap is not in memory yet shows a stand-in (the nearest cached frame from another zoom's slots) and,
 *  failing that, a `p.tilePh` placeholder frame; the bitmap then fades in over it. A slot that once showed a picture never goes blank while
 *  scrubbing, panning or zooming (lane AH). */
export function drawFilmstrip(ctx: CanvasRenderingContext2D, layer: MediaLayer, scene: Scene, i: number, x: number, a: number, b: number, y: number, v: View, p: Palette) {
  const m = scene.mediaById.get(scene.media[i]!);
  const thumbW = (FILM_H * THUMB_W) / THUMB_H;
  const iv = intervalFor(v.pps, thumbW), step = INTERVALS[iv]!;
  const slotW = step * v.pps;
  const src = scene.srcIn[i]!;
  const clipEnd = x + (scene.end[i]! - scene.start[i]!) * v.pps - 1;
  const fp = m ? fingerprint(m) : "";
  const k0 = Math.max(0, Math.floor((src + (a - x) / v.pps) / step));
  const k1 = Math.floor((src + (b - x) / v.pps) / step);
  const ty = y + FILM_Y;
  ctx.imageSmoothingEnabled = false;
  const now = performance.now(), a0 = ctx.globalAlpha;
  for (let k = k0; k <= k1; k++) {
    const sx = x + (k * step - src) * v.pps;
    const x0 = Math.max(a, sx), x1 = Math.min(b, sx + slotW, clipEnd);
    if (x1 - x0 < 2) continue;
    const f0 = (x0 - sx) / slotW, f1 = (x1 - sx) / slotW; // visible fraction of the slot
    // lean (moving on a slow device): only what is already in memory, no new requests
    const bmp = m ? (layer.lean ? layer.thumbs.peek(fp, iv, k) : layer.thumbs.get(m, fp, iv, k)) : null;
    const age = bmp && layer.fadeMs > 0 ? layer.thumbs.age(bmp, now) : 1e9;
    if (!bmp || age < layer.fadeMs) {
      const under = m ? layer.thumbs.standIn(fp, iv, k * step) : null;
      if (under) cover(ctx, under, slotW, f0, f1, x0, x1, ty);
      else { ctx.fillStyle = p.tilePh; ctx.fillRect(x0 + 1, ty + 4, Math.max(1, x1 - x0 - 2), FILM_H - 8); } // a neutral frame until the picture arrives
    }
    if (!bmp) continue;
    if (age < layer.fadeMs) { layer.fading = true; ctx.globalAlpha = a0 * (age / layer.fadeMs); }
    cover(ctx, bmp, slotW, f0, f1, x0, x1, ty);
    if (age < layer.fadeMs) ctx.globalAlpha = a0;
  }
}

/** "Cover": fit the slot, crop what overflows, so thumbnails of any aspect tile without distortion; draws the visible fraction [f0, f1] of the slot. */
function cover(ctx: CanvasRenderingContext2D, bmp: ImageBitmap, slotW: number, f0: number, f1: number, x0: number, x1: number, ty: number) {
  const slotAspect = slotW / FILM_H, imgAspect = bmp.width / bmp.height;
  let cw = bmp.width, ch = bmp.height, cx = 0, cy = 0;
  if (slotAspect > imgAspect) { ch = bmp.width / slotAspect; cy = (bmp.height - ch) / 2; } else { cw = bmp.height * slotAspect; cx = (bmp.width - cw) / 2; }
  ctx.drawImage(bmp, cx + cw * f0, cy, cw * (f1 - f0), ch, x0, ty, x1 - x0, FILM_H);
}
