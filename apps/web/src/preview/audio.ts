/** Web Audio output for the player: an AudioContext whose output position is the master clock. */
import { Limiter, type LimiterState } from "@app/engine-client";
import type { AudioOut, Clock } from "./player";
import { MeterTap, setMasterTap } from "../audio/meterTap";
import { TrackMeterTap } from "../audio/trackMeters";

export const performanceClock: Clock = { now: () => performance.now() / 1000 };

/** Audible-time clock of a context: `getOutputTimestamp` extrapolated with the performance clock (smooth), else `currentTime - outputLatency`. */
function audibleClock(ctx: AudioContext): Clock {
  return {
    now() {
      const ts = ctx.getOutputTimestamp?.();
      if (ts && ts.contextTime !== undefined && ts.performanceTime !== undefined && ts.performanceTime > 0 && ts.contextTime > 0) {
        return ts.contextTime + (performance.now() - ts.performanceTime) / 1000;
      }
      return ctx.currentTime - (ctx.outputLatency || 0);
    },
  };
}

/**
 * The master bus of the preview (`docs/features/loudness.md`): every chunk goes through the same look-ahead limiter the exporter runs (-1 dBTP),
 * in order, and is scheduled `latency` samples early so the limiter's delay does not move the sound against the picture. The limiter's state is
 * saved at each chunk start, so an edit that replaces sound from a chunk boundary (`cut`) continues from exactly the state the old sound had
 * there. Then the meters get what is heard (`MeterTap`).
 */
export class PreviewMaster {
  readonly limiter: Limiter;
  readonly tap: MeterTap;
  /** The mixer's per-track meters (post-fader, before the limiter; `docs/features/mixer.md`). */
  readonly tracks: TrackMeterTap;
  /** Limiter state before each scheduled chunk, by its clock start (seconds). */
  private saves: { when: number; state: LimiterState }[] = [];
  private end: number | undefined;

  constructor(readonly rate: number) {
    this.limiter = new Limiter(rate);
    this.tap = new MeterTap(rate);
    this.tracks = new TrackMeterTap(rate);
  }

  /** Seconds the limited sound lags its input. */
  get lead(): number { return this.limiter.latency() / this.rate; }

  /** Limits a chunk that starts at clock time `when` (copies it: the caller's arrays stay as they were). Returns what to play and when. */
  process(left: Float32Array, right: Float32Array, when: number): { left: Float32Array; right: Float32Array; at: number; reduction: number } {
    // A gap (a late, trimmed chunk) or a jump: the delayed tail belongs to sound that is no longer next to this one.
    if (this.end !== undefined && Math.abs(when - this.end) > 0.05) this.reset();
    this.saves.push({ when, state: this.limiter.save() });
    if (this.saves.length > 16) this.saves.shift();
    const l = left.slice();
    const r = right.slice();
    this.limiter.process(l, r);
    const reduction = -20 * Math.log10(this.limiter.takeReduction());
    this.end = when + l.length / this.rate;
    const at = when - this.lead;
    this.tap.add(l, r, at);
    return { left: l, right: r, at, reduction: reduction > 0.01 ? reduction : 0 };
  }

  /** Sound from `from` on is replaced: rewind the limiter to the state it had there. */
  cut(from: number): void {
    const eps = 0.5 / this.rate;
    const i = this.saves.findIndex((s) => s.when >= from - eps);
    if (i >= 0) {
      this.limiter.load(this.saves[i]!.state);
      this.end = this.saves[i]!.when;
      this.saves.length = i;
    }
    this.tap.cut(from - this.lead);
    this.tracks.cut(from);
  }

  reset(): void {
    this.limiter.reset();
    this.saves = [];
    this.end = undefined;
  }

  stop(): void {
    this.reset();
    this.tap.stop();
    this.tracks.stop();
  }
}

/** The preview's output level (1 = as mixed). Voice-over recording (`record/controller.ts`) mutes or ducks the project while the microphone is open. */
let monitorLevel = 1;
let monitorNode: GainNode | undefined;
export function setMonitorGain(level: number): void {
  monitorLevel = level;
  const n = monitorNode;
  if (n) { n.gain.cancelScheduledValues(n.context.currentTime); n.gain.setTargetAtTime(level, n.context.currentTime, 0.02); }
}

/** `undefined` where the browser has no Web Audio (the player then plays silently against the performance clock). */
export function createWebAudio(sampleRate = 48_000): AudioOut | undefined {
  const Ctor = typeof AudioContext !== "undefined" ? AudioContext : undefined;
  if (!Ctor) return undefined;
  let ctx: AudioContext | undefined;
  /** Each playing or pending chunk and the clock time it was asked to start at (`cut` cancels by that time). */
  const live = new Map<AudioBufferSourceNode, number>();
  let out: GainNode | undefined;
  const get = () => (ctx ??= new Ctor({ sampleRate, latencyHint: "interactive" }));
  /** Every chunk plays through one gain node, so recording a voice-over can mute or duck the project (`setMonitorGain`). */
  const output = (c: AudioContext): AudioNode => {
    if (!out) { out = c.createGain(); out.gain.value = monitorLevel; out.connect(c.destination); monitorNode = out; }
    return out;
  };
  let clock: Clock | undefined;
  const master = new PreviewMaster(sampleRate);
  const clockNow = () => (clock ??= audibleClock(get())).now();
  setMasterTap(master.tap, clockNow, master.tracks);
  return {
    sampleRate,
    get clock() { return (clock ??= audibleClock(get())); },
    schedule(left, right, when, tracks) {
      const c = get();
      const limited = master.process(left, right, when);
      // A track sample mixed at chunk position 0 is heard at the chunk's clock start (the limiter's delay is scheduled early).
      master.tracks.add(tracks?.peaks ?? {}, tracks?.at ?? when, limited.reduction, left.length);
      let l = limited.left;
      let r = limited.right;
      let at = limited.at;
      // Never start in the past: trim the part that is already over, so the rest stays aligned with the clock instead of shifting later.
      if (at < c.currentTime) {
        const skip = Math.min(l.length, Math.ceil((c.currentTime - at) * c.sampleRate));
        l = l.subarray(skip);
        r = r.subarray(skip);
        at += skip / c.sampleRate;
      }
      if (l.length === 0) return;
      const buf = c.createBuffer(2, l.length, c.sampleRate);
      buf.copyToChannel(l as Float32Array<ArrayBuffer>, 0);
      buf.copyToChannel(r as Float32Array<ArrayBuffer>, 1);
      const src = c.createBufferSource();
      src.buffer = buf;
      src.connect(output(c));
      src.onended = () => live.delete(src);
      live.set(src, when);
      src.start(at);
    },
    stop() {
      for (const s of live.keys()) { try { s.stop(); } catch { /* already ended */ } }
      live.clear();
      master.stop();
    },
    cut(from) {
      // Half a sample of slack: chunk start times are computed, not copied.
      for (const [s, when] of live) {
        if (when < from - 0.5 / sampleRate) continue;
        try { s.stop(); } catch { /* already ended */ }
        live.delete(s);
      }
      master.cut(from);
    },
    async resume() {
      const c = get();
      if (c.state !== "running") await Promise.race([c.resume().catch(() => undefined), new Promise((r) => setTimeout(r, 400))]);
      return c.state === "running";
    },
  };
}
