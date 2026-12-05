/**
 * Preview audio meters (T2-04, PV-05, `docs/features/loudness.md`). `preview/audio.ts` hands every chunk it schedules (after the master limiter, so
 * exactly what is heard) to `MeterTap.add` with its output-clock start time; the meter UI calls `read(now)` once per animation frame, which feeds
 * the chunks' samples up to `now` into the loudness meter and the peak detectors. Meter work therefore follows what is audible, not what is
 * scheduled ahead, and an edit that replaces scheduled sound (`cut`) simply drops chunks nobody heard yet. Pure: unit-tested in node.
 */
import { LoudnessMeter, toDb } from "@app/engine-client";
import type { TrackMeterTap } from "./trackMeters";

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

/**
 * How a peak bar moves: it jumps up to a new peak, falls at `FALL_DB_PER_SECOND`, and its marker holds the highest peak for `HOLD_SECONDS`.
 * Shared by the master meter (`MeterTap`) and the mixer's track meters (`trackMeters.ts`).
 */
export class PeakBallistics {
  /** The bar (dBFS); -Infinity when silent. */
  shown = -Infinity;
  /** The hold marker (dBFS). */
  held = -Infinity;
  private heldAt = 0;

  /** A new frame at time `now` (seconds), `dt` after the last, whose peak was `p` (dBFS). */
  step(p: number, now: number, dt: number): void {
    const s = this.shown - FALL_DB_PER_SECOND * dt;
    this.shown = p >= s ? p : s < -90 ? -Infinity : s;
    if (p >= this.held) {
      this.held = p;
      this.heldAt = now;
    } else if (now - this.heldAt > HOLD_SECONDS) this.held = this.shown;
  }
}

export class MeterTap {
  private chunks: Chunk[] = [];
  private meter: LoudnessMeter;
  private fresh = false;
  private readonly ballistics = [new PeakBallistics(), new PeakBallistics()] as const;
  private lastReading: MeterReading | undefined;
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

  /** The reading the preview's meter took last (a second view, the mixer's master strip, shows it without consuming the samples again). */
  get lastRead(): MeterReading | undefined { return this.lastReading; }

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
    this.ballistics[0].step(toDb(pl), now, dt);
    this.ballistics[1].step(toDb(pr), now, dt);
    if (fed && this.meter.subBlocks !== this.subs) {
      // Gating over every block is O(blocks): only when a new 100 ms block is in, not every frame.
      this.subs = this.meter.subBlocks;
      this.shortTerm = this.meter.shortTerm();
      this.integrated = this.meter.integrated();
    }
    const [a, b] = this.ballistics;
    const active = this.chunks.length > 0 || a.shown > -Infinity || b.shown > -Infinity;
    this.lastReading = { peak: [a.shown, b.shown], hold: [a.held, b.held], shortTerm: this.shortTerm, integrated: this.integrated, active };
    return this.lastReading;
  }
}

/** The tap of the preview's audio output, once one exists (one per app). The meter UI finds it here. */
let current: { tap: MeterTap; now(): number; tracks?: TrackMeterTap } | undefined;
const waiting = new Set<() => void>();
export function setMasterTap(tap: MeterTap, now: () => number, tracks?: TrackMeterTap): void {
  current = { tap, now, tracks };
  for (const w of waiting) w();
}
export function masterTap(): { tap: MeterTap; now(): number; tracks?: TrackMeterTap } | undefined {
  return current;
}
/** Calls `l` once the output exists (it is created on the first play). */
export function onMasterTap(l: () => void): () => void {
  waiting.add(l);
  return () => void waiting.delete(l);
}
