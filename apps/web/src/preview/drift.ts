/**
 * A/V drift measurement (ADR 0017, the S11 method; docs/features/vfr-drift.md). The audio output is the master clock; drift is how far the sound
 * you hear is from the picture you see. For each presented frame the player takes the clock time, finds the scheduled audio chunk playing at that
 * moment (`AudibleLog`: what was actually handed to the output, not what the player intended) and subtracts the timeline time of the picture on
 * screen. In sync that is the frame's lateness (a few ms); a 1-frame drift on either side shows as >= 1 frame, so the method can detect it.
 * All times are integer ticks (ADR 0010) except the clock, which is the output's own seconds.
 */
import { TICKS_PER_SECOND, type Rate } from "./timing";

/** Ticks for `samples` at `rate` Hz without overflowing doubles over hours: whole seconds exactly, the remainder rounded. */
export function samplesToTicks(samples: number, rate: number): number {
  const s = Math.floor(samples / rate);
  return s * TICKS_PER_SECOND + Math.round(((samples - s * rate) * TICKS_PER_SECOND) / rate);
}

/** The chunks handed to the audio output: start (clock seconds) and the timeline tick of their first sample. Keeps the last few. */
export class AudibleLog {
  private when: number[] = [];
  private pos: number[] = [];

  add(when: number, timelineTicks: number): void {
    if (this.when.length >= 64) { this.when.splice(0, 32); this.pos.splice(0, 32); }
    this.when.push(when);
    this.pos.push(timelineTicks);
  }

  clear(): void { this.when = []; this.pos = []; }

  /** Forget the chunks starting at or after clock time `from` (the player replaced them after an edit). */
  dropFrom(from: number): void {
    let i = this.when.length;
    while (i > 0 && this.when[i - 1]! >= from) i--;
    this.when.length = i;
    this.pos.length = i;
  }

  /** Timeline ticks of the sound playing at clock time `now`: the latest chunk started at or before it, plus the time since its start. */
  timelineAt(now: number, rate: number): number | undefined {
    for (let i = this.when.length - 1; i >= 0; i--) {
      if (this.when[i]! <= now) return this.pos[i]! + samplesToTicks(Math.floor((now - this.when[i]!) * rate), rate);
    }
    return undefined;
  }
}

export interface DriftReport {
  samples: number;
  /** Worst absolute drift. */
  maxMs: number;
  p99Ms: number;
  /** The same in frames of the sequence rate (the E4 bar: max < 1). */
  maxFrames: number;
  p99Frames: number;
  /** Signed mean (positive: the sound is ahead of the picture). */
  meanMs: number;
}

/** Max, p99 and mean of drift samples (ticks) at sequence rate `rate`. */
export function driftReport(drift: readonly number[], rate: Rate): DriftReport {
  const frameTicks = (TICKS_PER_SECOND * rate.den) / rate.num;
  const abs = drift.map(Math.abs).sort((a, b) => a - b);
  const max = abs.at(-1) ?? 0;
  const p99 = abs.length ? abs[Math.min(abs.length - 1, Math.ceil(abs.length * 0.99) - 1)]! : 0;
  const mean = drift.length ? drift.reduce((a, b) => a + b, 0) / drift.length : 0;
  const ms = (t: number) => Math.round((t / TICKS_PER_SECOND) * 1e5) / 100;
  const fr = (t: number) => Math.round((t / frameTicks) * 1000) / 1000;
  return { samples: drift.length, maxMs: ms(max), p99Ms: ms(p99), maxFrames: fr(max), p99Frames: fr(p99), meanMs: ms(mean) };
}
