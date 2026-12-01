/**
 * Backward reading (T2-04, `docs/features/speed.md`): a reversed clip (or a forward clip under reverse transport) asks for frames in DESCENDING
 * index order, which a forward decoder can only give by restarting at a keyframe for every frame. The reader decodes a chunk of `chunk` frames
 * forwards (one seek + one sequential run), keeps them in a reverse cache and hands them out backwards; when half a chunk is used it starts
 * decoding the chunk below, so steady reverse play costs about one forward decode of each frame plus one keyframe run-up per chunk.
 * With a short-GOP proxy (ADR 0016: GOP 30) the run-up is at most a proxy GOP. `chunk = 1` holds one decoded picture: the freeze frame path.
 * The reader owns every frame it returns: callers must NOT release them; `close()` releases all.
 */
import type { DecodedFrame, MediaHandle } from "../types";

export interface ReverseStats {
  /** Chunks decoded (each one seek). */
  chunks: number;
  /** Frames held now and at most, and the bytes that peak stands for (`width * height * 1.5`, YUV 4:2:0 as decoded). */
  held: number;
  peakHeld: number;
  peakBytes: number;
  /** Frames asked for that were not ready (the caller waited for their chunk). */
  misses: number;
}

/** Frames per chunk: as many as `budgetBytes` holds for TWO chunks (the one being shown and the one decoding below it), 8..60. */
export function reverseChunk(budgetBytes: number, width: number, height: number): number {
  const per = Math.max(1, width * height * 1.5);
  return Math.max(8, Math.min(60, Math.floor(budgetBytes / (2 * per))));
}

export class ReverseReader {
  private readonly cache = new Map<number, DecodedFrame>();
  private loading: Promise<void> | undefined;
  /** Lowest index decoded or being decoded (the next chunk goes below it). */
  private low = Infinity;
  private closed = false;
  readonly stats: ReverseStats = { chunks: 0, held: 0, peakHeld: 0, peakBytes: 0, misses: 0 };

  constructor(readonly media: MediaHandle, readonly chunk: number) {}

  /** Frame `idx` (owned by the reader, valid until a later call asks for a frame below it or `close`), or undefined past the media. */
  async frame(idx: number): Promise<DecodedFrame | undefined> {
    if (this.closed || idx < 0) return undefined;
    this.evictAbove(idx);
    let f = this.cache.get(idx);
    if (!f) {
      if (this.loading) await this.loading; // the chunk below may be the one holding idx
      f = this.cache.get(idx);
    }
    if (!f) {
      // A jump (seek, first frame, or a frame the cache never had): start a new run whose top is idx.
      this.stats.misses++;
      this.dropAll();
      await this.load(Math.max(0, idx - this.chunk + 1), idx);
      f = this.cache.get(idx);
    }
    // Half the cached run is used: decode the chunk below now, so it is ready when the playhead gets there.
    if (this.chunk > 1 && !this.loading && this.low > 0 && idx - this.low < this.chunk / 2) {
      const hi = this.low - 1;
      void this.load(Math.max(0, hi - this.chunk + 1), hi);
    }
    return f;
  }

  close(): void {
    this.closed = true;
    this.dropAll();
  }

  private load(lo: number, hi: number): Promise<void> {
    const run = (async () => {
      if (this.loading) await this.loading.catch(() => undefined);
      if (this.closed) return;
      this.low = Math.min(this.low, lo);
      this.stats.chunks++;
      const s = this.media.stream(lo, Math.min(8, hi - lo + 1));
      try {
        for (;;) {
          const fr = await s.next();
          if (!fr) break;
          if (this.closed || fr.index < lo || fr.index > hi || this.cache.has(fr.index)) fr.release();
          else this.cache.set(fr.index, fr);
          if (fr.index >= hi) break;
        }
      } finally {
        s.close();
        this.count();
      }
    })();
    const done = run.finally(() => { if (this.loading === done) this.loading = undefined; });
    this.loading = done;
    return done;
  }

  private evictAbove(idx: number): void {
    for (const [i, f] of this.cache) if (i > idx) { f.release(); this.cache.delete(i); }
    this.count();
  }

  private dropAll(): void {
    for (const f of this.cache.values()) f.release();
    this.cache.clear();
    this.low = Infinity;
    this.count();
  }

  private count(): void {
    const n = this.cache.size;
    this.stats.held = n;
    if (n > this.stats.peakHeld) {
      this.stats.peakHeld = n;
      const v = this.media.info.video;
      this.stats.peakBytes = Math.round(n * (v ? v.width * v.height * 1.5 : 0));
    }
  }
}
