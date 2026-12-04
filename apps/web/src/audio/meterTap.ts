/**
 * Preview audio meters (T2-04, PV-05, `docs/features/loudness.md`). `preview/audio.ts` hands every chunk it schedules (after the master limiter, so
 * exactly what is heard) to `MeterTap.add` with its output-clock start time; the meter UI calls `read(now)` once per animation frame, which feeds
 * the chunks' samples up to `now` into the loudness meter and the peak detectors. Meter work therefore follows what is audible, not what is
 * scheduled ahead, and an edit that replaces scheduled sound (`cut`) simply drops chunks nobody heard yet. Pure: unit-tested in node.
 */
import { LoudnessMeter, toDb } from "@app/engine-client";

/** Peak hold: the highest peak stays this long, then the marker falls with the bar. */
export const HOLD_SECONDS = 1.5;
/** Bar fall rate (dB per second) after a peak. */
export const FALL_DB_PER_SECOND = 24;

export interface MeterReading {
  /** Peak of each channel (dBFS, falling at `FALL_DB_PER_SECOND`); -Infinity when silent. */
  peak: [number, number];
  /** Held peaks (dBFS). */
  hold: [number, number];
  /** Short-term (3 s) and integrated loudness since playback started (LUFS; -Infinity until there is enough). */
  shortTerm: number;
  integrated: number;
  /** True while there is sound to show (playing, or a peak still falling). */
  active: boolean;
}

interface Chunk { at: number; left: Float32Array; right: Float32Array; pos: number }

export class MeterTap {
  private chunks: Chunk[] = [];
  private meter: LoudnessMeter;
  private fresh = false;
  private shown: [number, number] = [-Infinity, -Infinity];
  private held: [number, number] = [-Infinity, -Infinity];
  private heldAt: [number, number] = [0, 0];
  private last = 0;
  private shortTerm = -Infinity;
  private integrated = -Infinity;
  private subs = 0;
  private readonly listeners = new Set<() => void>();

  constructor(readonly rate: number) {
    this.meter = new LoudnessMeter(rate);
  }

  /** A chunk that starts playing at output-clock time `at` (seconds). The arrays are kept (not copied): pass ones nobody writes to afterwards. */
  add(left: Float32Array, right: Float32Array, at: number): void {
    if (this.fresh) {
      // First sound after a stop: the integrated readout starts over (it measures this playback).
      this.meter = new LoudnessMeter(this.rate);
      this.subs = 0;
      this.shortTerm = -Infinity;
      this.integrated = -Infinity;
      this.fresh = false;
    }
    this.chunks.push({ at, left, right, pos: 0 });
    for (const l of this.listeners) l();
  }

  /** Scheduled sound from `from` on was replaced (an edit while playing): forget what was not heard. */
  cut(from: number): void {
    this.chunks = this.chunks.filter((c) => c.at < from - 0.5 / this.rate);
  }

  /** Playback stopped: drop what was scheduled; the readouts stay until the next sound. */
  stop(): void {
    this.chunks = [];
    this.fresh = true;
  }

  /** Called when sound arrives after a quiet spell (the meter UI starts its animation loop). */
  onActive(l: () => void): () => void {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  }

  read(now: number): MeterReading {
    const dt = Math.max(0, now - this.last);
    this.last = now;
    let pl = 0;
    let pr = 0;
    let fed = false;
    while (this.chunks.length > 0) {
      const c = this.chunks[0]!;
      const upTo = Math.min(c.left.length, Math.floor((now - c.at) * this.rate));
      if (upTo > c.pos) {
        for (let i = c.pos; i < upTo; i++) {
          const a = Math.abs(c.left[i]!);
          const b = Math.abs(c.right[i]!);
          if (a > pl) pl = a;
          if (b > pr) pr = b;
        }
        this.meter.push(c.left, c.right, c.pos, upTo);
        c.pos = upTo;
        fed = true;
      }
      if (c.pos >= c.left.length) this.chunks.shift();
      else break;
    }
    const fall = FALL_DB_PER_SECOND * dt;
    const peaks = [toDb(pl), toDb(pr)];
    for (let ch = 0; ch < 2; ch++) {
      const p = peaks[ch]!;
      const s = this.shown[ch]! - fall;
      this.shown[ch] = p >= s ? p : s < -90 ? -Infinity : s;
      if (p >= this.held[ch]! || now - this.heldAt[ch]! > HOLD_SECONDS) {
        if (p >= this.held[ch]!) {
          this.held[ch] = p;
          this.heldAt[ch] = now;
        } else this.held[ch] = this.shown[ch]!;
      }
    }
    if (fed && this.meter.subBlocks !== this.subs) {
      // Gating over every block is O(blocks): only when a new 100 ms block is in, not every frame.
      this.subs = this.meter.subBlocks;
      this.shortTerm = this.meter.shortTerm();
      this.integrated = this.meter.integrated();
    }
    const active = this.chunks.length > 0 || this.shown[0] > -Infinity || this.shown[1] > -Infinity;
    return { peak: [this.shown[0], this.shown[1]], hold: [this.held[0], this.held[1]], shortTerm: this.shortTerm, integrated: this.integrated, active };
  }
}

/** The tap of the preview's audio output, once one exists (one per app). The meter UI finds it here. */
let current: { tap: MeterTap; now(): number } | undefined;
const waiting = new Set<() => void>();
export function setMasterTap(tap: MeterTap, now: () => number): void {
  current = { tap, now };
  for (const w of waiting) w();
}
export function masterTap(): { tap: MeterTap; now(): number } | undefined {
  return current;
}
/** Calls `l` once the output exists (it is created on the first play). */
export function onMasterTap(l: () => void): () => void {
  waiting.add(l);
  return () => void waiting.delete(l);
}
