/** Filmstrip thumbnails: small WebP frames at a few zoom-dependent intervals, generated lazily for what is on screen,
 *  cached on disk by media fingerprint (`thumb/<fp>/<interval>/<k>.webp`) and in memory as ImageBitmaps. */
import { checkHeap, isAllocationFailure, memoryCaps, registerMemoryClient, reportAllocationFailure } from "../memory";
import type { MediaRef } from "@app/engine-client";
import type { MediaCache } from "./cache";
import type { MediaHost } from "./host";
import { pace } from "./pace";
import { emitThumb } from "./thumbBus";

export const THUMB_W = 160;
export const THUMB_H = 90;
/** Seconds between thumbnails; one of these is picked so a slot is at least one thumbnail wide (never more than 2x). */
export const INTERVALS = [0.25, 0.5, 1, 2, 3, 5, 10, 15, 30, 60, 120, 300, 600, 1200, 2400] as const;

/** Index into INTERVALS for the zoom `pps` (pixels per second) and the on-screen thumbnail width in CSS pixels. */
export function intervalFor(pps: number, thumbWidthPx: number): number {
  for (let i = 0; i < INTERVALS.length; i++) if (INTERVALS[i]! * pps >= thumbWidthPx) return i;
  return INTERVALS.length - 1;
}

const MAX_PARALLEL = 3;
const MAX_QUEUE = 48;

export class ThumbService {
  /** By media fingerprint, then slot key. Recency is tracked per bitmap in `used`. */
  private bitmaps = new Map<string, Map<number, ImageBitmap>>();
  private count = 0;
  private pending = new Set<string>();
  private queue: (() => Promise<void>)[] = [];
  private active = 0;
  onChange: () => void = () => undefined;
  readonly stats = { generated: 0, fromCache: 0 };
  /** When each bitmap arrived (`performance.now()`), so the timeline can fade it in over the placeholder instead of popping it (r16 DESK-12). A WeakMap: no bookkeeping when a bitmap is evicted. */
  private born = new WeakMap<ImageBitmap, number>();
  /** Milliseconds since `bmp` arrived (large for one that has been there a while). */
  age(bmp: ImageBitmap, now: number): number { const t = this.born.get(bmp); return t === undefined ? 1e9 : now - t; }

  private maxBitmaps = memoryCaps().thumbBitmaps;

  constructor(private host: MediaHost, private cache: MediaCache) {
    registerMemoryClient({
      name: "thumbnails",
      apply: (caps) => { this.maxBitmaps = caps.thumbBitmaps; if (this.count > this.maxBitmaps) this.shrink(this.maxBitmaps); },
      shed: (_level, keep) => this.shrink(Math.floor(this.count * keep)),
    });
  }

  /** Close bitmaps, least recently drawn first, until at most `to` remain. They are re-read from the cache or re-made when the timeline asks again.
   *  `keepOnScreen`: bitmaps drawn in the latest frame stay (a full cache must not blank what the person is looking at). */
  private shrink(to: number, keepOnScreen = false): void {
    if (this.count <= to) return;
    const all: { m: Map<number, ImageBitmap>; k: number; b: ImageBitmap; u: number }[] = [];
    for (const m of this.bitmaps.values()) for (const [k, b] of m) all.push({ m, k, b, u: this.used.get(b) ?? -1 });
    all.sort((x, y) => x.u - y.u);
    for (const e of all) {
      if (this.count <= to) break;
      if (keepOnScreen && e.u === this.frame) break; // sorted: everything after is on screen too
      e.b.close(); e.m.delete(e.k); this.count--;
    }
    for (const [fp, m] of this.bitmaps) if (m.size === 0) this.bitmaps.delete(fp);
  }

  /** Paint counter, bumped by the timeline once per frame (`MediaLayer.beginFrame`): a bitmap drawn in the latest frame is on screen and is never closed to make room. */
  frame = 0;
  /** The frame each bitmap was last drawn in (least recently drawn goes first when the cache is full). */
  private used = new WeakMap<ImageBitmap, number>();

  /** The bitmap for slot `k` of interval index `iv` (time k * INTERVALS[iv]), or null while it loads (and schedules it). */
  get(media: MediaRef, fp: string, iv: number, k: number): ImageBitmap | null {
    const key = iv * 1e7 + k;
    const hit = this.peekKey(fp, key);
    if (hit) return hit;
    const id = `${fp}|${key}`;
    if (!this.pending.has(id)) {
      this.pending.add(id);
      this.queue.push(() => this.load(media, fp, iv, k, key, id));
      if (this.queue.length > MAX_QUEUE) { this.queue.shift(); }
      void this.drain();
    }
    return null;
  }

  /** The bitmap for slot `k` of interval `iv` if it is in memory; never schedules a load. */
  peek(fp: string, iv: number, k: number): ImageBitmap | null { return this.peekKey(fp, iv * 1e7 + k); }

  /** Lane AH (Eshel, S24: "while I'm scrubbing ... the thumbnails seem to refresh or flicker or hidden"): a stand-in for a slot whose own bitmap is not
   *  in memory: the cached frame nearest to `sec` from another interval (a zoom changed the slot grid, or the slot's bitmap was let go), finer
   *  intervals first because their frame is closer in time. Null when none is cached. Never schedules a load. */
  standIn(fp: string, iv: number, sec: number): ImageBitmap | null {
    const m = this.bitmaps.get(fp);
    if (!m) return null;
    for (let d = 1; d < INTERVALS.length; d++) {
      for (const j of [iv - d, iv + d]) {
        if (j < 0 || j >= INTERVALS.length) continue;
        const b = this.peekKey(fp, j * 1e7 + Math.floor(sec / INTERVALS[j]! + 1e-9));
        if (b) return b;
      }
    }
    return null;
  }

  private peekKey(fp: string, key: number): ImageBitmap | null {
    const hit = this.bitmaps.get(fp)?.get(key);
    if (!hit) return null;
    this.used.set(hit, this.frame);
    return hit;
  }

  /** One frame of `media` at `seconds`, `THUMB_W` x `THUMB_H` (covered), made now and not kept (the effect and look tiles draw it once). The caller closes it. */
  async frameAt(media: MediaRef, seconds: number): Promise<ImageBitmap> {
    await pace();
    return this.host.thumbnail(media, Math.max(0, seconds), THUMB_W, THUMB_H);
  }

  private async drain() {
    while (this.active < MAX_PARALLEL && this.queue.length) {
      const job = this.queue.pop()!; // newest first
      this.active++;
      void job().finally(() => { this.active--; void this.drain(); });
    }
  }

  private async load(media: MediaRef, fp: string, iv: number, k: number, key: number, id: string) {
    try {
      const blobKey = `thumb/${fp}/${iv}/${k}.webp`;
      let bmp: ImageBitmap | null = null;
      const stored = await this.cache.get(blobKey);
      if (stored) {
        try { bmp = await createImageBitmap(new Blob([stored as unknown as BlobPart], { type: "image/webp" })); this.stats.fromCache++; } catch { bmp = null; }
      }
      if (!bmp) {
        await pace(); // decoding a frame runs on this thread: give the event loop back first, and wait while the user plays or drags (a cached frame is cheap and does not wait)
        bmp = await this.host.thumbnail(media, k * INTERVALS[iv]!, THUMB_W, THUMB_H);
        this.stats.generated++;
        void this.store(blobKey, bmp);
      }
      let m = this.bitmaps.get(fp);
      if (!m) this.bitmaps.set(fp, (m = new Map()));
      m.set(key, bmp);
      this.born.set(bmp, performance.now());
      this.used.set(bmp, this.frame); // it is wanted now: not the first to go
      if (++this.count > this.maxBitmaps) this.shrink(Math.floor(this.maxBitmaps * 0.8), true);
      checkHeap();
      emitThumb(media.id, k * INTERVALS[iv]!, bmp);
      this.onChange();
    } catch (err) { if (isAllocationFailure(err)) reportAllocationFailure("thumbnail"); /* a frame that cannot be produced stays a placeholder */ }
    finally { this.pending.delete(id); }
  }

  private async store(blobKey: string, bmp: ImageBitmap) {
    try {
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      c.getContext("2d")!.drawImage(bmp, 0, 0);
      const blob = await c.convertToBlob({ type: "image/webp", quality: 0.72 });
      await this.cache.put(blobKey, new Uint8Array(await blob.arrayBuffer()));
    } catch { /* cache is optional */ }
  }
}
