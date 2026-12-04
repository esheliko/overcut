/**
 * The mixer's per-track meters (M3 AU-02, `docs/features/mixer.md`). The preview mixer measures, per chunk and per track, the peak of what each
 * track added after its fader (`audioMix.ts` `TrackPeaks`, one value per 10 ms block); `preview/audio.ts` hands them here with the clock time
 * of the chunk's first block. `read(now)` takes the blocks heard up to `now` and moves each track's bar with the same ballistics as the master
 * meter (`PeakBallistics`). Like `MeterTap` it follows what is audible, and `cut` forgets sound an edit replaced. Pure: unit-tested in node.
 */
import { toDb } from "@app/engine-client";
import { PeakBallistics } from "./meterTap";

/** Samples per peak block: the twin of `TRACK_PEAK_BLOCK` in `preview/audioMix.ts` (kept here so this module does not import the player). */
export const BLOCK = 480;
/** Chunks kept unread (0.2 s each). */
const MAX_CHUNKS = 16;

export interface TrackLevel {
  /** The bar (dBFS, falling); -Infinity when silent. */
  peak: number;
  /** The hold marker (dBFS). */
  hold: number;
}

interface Chunk { at: number; peaks: Record<string, Float32Array>; pos: number; blocks: number; reduction: number }

export class TrackMeterTap {
  private chunks: Chunk[] = [];
  private readonly bars = new Map<string, PeakBallistics>();
  /** The master limiter's gain reduction (dB, positive), with the same fall as a bar. */
  private readonly limiter = new PeakBallistics();
  private last = 0;
  private readonly listeners = new Set<() => void>();

  constructor(readonly rate: number) {}

  /**
   * One chunk's per-track peaks; block 0 is heard at clock time `at` (seconds). `reduction`: the most the master limiter turned this chunk
   * down (dB, 0 = untouched). `samples`: the chunk's length, for a chunk without tracks (silence still moves the bars down).
   */
  add(peaks: Record<string, Float32Array>, at: number, reduction = 0, samples = 0): void {
    let blocks = Math.ceil(samples / BLOCK);
    for (const p of Object.values(peaks)) blocks = Math.max(blocks, p.length);
    this.chunks.push({ at, peaks, pos: 0, blocks, reduction });
    // Nobody reads while the mixer is closed: keep only the last few seconds (at most about 0.5 s is scheduled ahead).
    if (this.chunks.length > MAX_CHUNKS) this.chunks.splice(0, this.chunks.length - MAX_CHUNKS);
    for (const l of this.listeners) l();
  }

  /** Scheduled sound from `from` on was replaced: forget the chunks that start there or later. */
  cut(from: number): void {
    this.chunks = this.chunks.filter((c) => c.at < from - 0.5 / this.rate);
  }

  stop(): void {
    this.chunks = [];
  }

  /** Called when sound arrives (the mixer starts its animation loop). */
  onActive(l: () => void): () => void {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  }

  /** Each track's level at `now`; a track that was never heard reads -Infinity. `active`: something is still playing or falling. */
  read(now: number): { levels: Map<string, TrackLevel>; reductionDb: number; active: boolean } {
    const dt = Math.max(0, now - this.last);
    this.last = now;
    const fresh = new Map<string, number>();
    let reduction = 0;
    while (this.chunks.length > 0) {
      const c = this.chunks[0]!;
      const upTo = Math.min(c.blocks, Math.floor(((now - c.at) * this.rate) / BLOCK));
      for (const [track, p] of Object.entries(c.peaks)) {
        let v = fresh.get(track) ?? 0;
        for (let k = c.pos; k < Math.min(upTo, p.length); k++) if (p[k]! > v) v = p[k]!;
        fresh.set(track, v);
      }
      if (upTo > c.pos) {
        c.pos = upTo;
        reduction = Math.max(reduction, c.reduction);
      }
      if (c.pos >= c.blocks) this.chunks.shift();
      else break;
    }
    for (const track of fresh.keys()) if (!this.bars.has(track)) this.bars.set(track, new PeakBallistics());
    const levels = new Map<string, TrackLevel>();
    let active = this.chunks.length > 0;
    for (const [track, bar] of this.bars) {
      bar.step(toDb(fresh.get(track) ?? 0), now, dt);
      levels.set(track, { peak: bar.shown, hold: bar.held });
      if (bar.shown > -Infinity) active = true;
    }
    this.limiter.step(reduction > 0 ? reduction : -Infinity, now, dt);
    const reductionDb = Math.max(0, this.limiter.shown);
    if (reductionDb > 0) active = true;
    return { levels, reductionDb, active };
  }
}
