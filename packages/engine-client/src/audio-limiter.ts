/**
 * The master limiter (T1-07 part, `docs/features/loudness.md`): the twin of `app_audio::limiter` (`crates/audio/src/limiter.rs`). Stereo-linked,
 * true-peak, look-ahead brickwall at a ceiling (default -1 dBTP). Preview (`apps/web/src/preview/audio.ts`) and export
 * (`export/pipeline.ts`) both run this class, so what you hear is the curve that is exported; `tests/unit/audio-limiter.test.ts` pins it to
 * the Rust values. Allocation-free after construction.
 */
import { fromDb, TruePeak, TP_SPAN } from "./audio-loudness";

export const DEFAULT_CEILING_DB = -1;
export const LOOKAHEAD_SECONDS = 0.005;
export const RELEASE_SECONDS = 0.06;
export const SAFETY_DB = 0.1;

/** Everything `Limiter` carries from one block to the next (`save`/`load`: the preview rewinds it when an edit replaces scheduled sound). */
export interface LimiterState {
  tp: ReturnType<TruePeak["save"]>[];
  dl: Float32Array[];
  dlPos: number;
  dqIdx: Float64Array;
  dqVal: Float64Array;
  dqHead: number;
  dqLen: number;
  n: number;
  release: number;
  box: Float64Array;
  boxPos: number;
  boxSum: number;
}

export class Limiter {
  private readonly threshold: number;
  readonly lookahead: number;
  private readonly delay: number;
  private readonly window: number;
  private readonly alpha: number;
  private readonly tp = [new TruePeak(), new TruePeak()] as const;
  private readonly dl: [Float32Array, Float32Array];
  private dlPos = 0;
  private readonly dqIdx: Float64Array;
  private readonly dqVal: Float64Array;
  private dqHead = 0;
  private dqLen = 0;
  private n = 0;
  private release = 1;
  private readonly box: Float64Array;
  private boxPos = 0;
  private boxSum: number;
  private minGain = 1;

  constructor(readonly rate: number, ceilingDb = DEFAULT_CEILING_DB) {
    this.threshold = fromDb(ceilingDb - SAFETY_DB);
    this.lookahead = Math.max(1, Math.round(LOOKAHEAD_SECONDS * rate));
    this.delay = this.lookahead + TP_SPAN;
    this.window = this.delay + 1;
    this.alpha = 1 - Math.exp(-1 / (RELEASE_SECONDS * rate));
    this.dl = [new Float32Array(this.delay), new Float32Array(this.delay)];
    this.dqIdx = new Float64Array(this.window);
    this.dqVal = new Float64Array(this.window).fill(1);
    this.box = new Float64Array(this.lookahead).fill(1);
    this.boxSum = this.lookahead;
  }

  /** Samples the output lags the input by. */
  latency(): number { return this.delay; }

  reset(): void {
    for (const t of this.tp) t.reset();
    for (const d of this.dl) d.fill(0);
    this.dlPos = 0;
    this.dqHead = 0;
    this.dqLen = 0;
    this.n = 0;
    this.release = 1;
    this.box.fill(1);
    this.boxPos = 0;
    this.boxSum = this.lookahead;
    this.minGain = 1;
  }

  /** The smallest gain applied since the last call (1 = no reduction), then starts over. */
  takeReduction(): number {
    const g = this.minGain;
    this.minGain = 1;
    return g;
  }

  /** Limits `left`/`right` in place over `[from, to)`; the output is the input delayed by `latency()` samples. */
  process(left: Float32Array, right: Float32Array, from = 0, to = left.length): void {
    const w = this.window;
    const [tl, tr] = this.tp;
    const [dl0, dl1] = this.dl;
    const { dqIdx, dqVal, box } = this;
    for (let i = from; i < to; i++) {
      const xl = left[i]!;
      const xr = right[i]!;
      const d = Math.max(tl.run(xl), tr.run(xr));
      const need = d > this.threshold ? this.threshold / d : 1;
      while (this.dqLen > 0 && dqVal[(this.dqHead + this.dqLen - 1) % w]! >= need) this.dqLen--;
      const slot = (this.dqHead + this.dqLen) % w;
      dqIdx[slot] = this.n;
      dqVal[slot] = need;
      this.dqLen++;
      while (dqIdx[this.dqHead]! + w <= this.n) {
        this.dqHead = (this.dqHead + 1) % w;
        this.dqLen--;
      }
      const held = dqVal[this.dqHead]!;
      this.release = held < this.release ? held : this.release + (held - this.release) * this.alpha;
      this.boxSum += this.release - box[this.boxPos]!;
      box[this.boxPos] = this.release;
      if (++this.boxPos === this.lookahead) {
        this.boxPos = 0;
        let s = 0;
        for (let k = 0; k < this.lookahead; k++) s += box[k]!;
        this.boxSum = s;
      }
      const g = Math.min(1, this.boxSum / this.lookahead);
      if (g < this.minGain) this.minGain = g;
      const ol = dl0[this.dlPos]!;
      const or = dl1[this.dlPos]!;
      dl0[this.dlPos] = xl;
      dl1[this.dlPos] = xr;
      this.dlPos = (this.dlPos + 1) % this.delay;
      left[i] = ol * g;
      right[i] = or * g;
      this.n++;
    }
  }

  save(): LimiterState {
    return {
      tp: this.tp.map((t) => t.save()), dl: this.dl.map((d) => d.slice()), dlPos: this.dlPos, dqIdx: this.dqIdx.slice(), dqVal: this.dqVal.slice(),
      dqHead: this.dqHead, dqLen: this.dqLen, n: this.n, release: this.release, box: this.box.slice(), boxPos: this.boxPos, boxSum: this.boxSum,
    };
  }

  load(s: LimiterState): void {
    this.tp.forEach((t, i) => t.load(s.tp[i]!));
    this.dl.forEach((d, i) => d.set(s.dl[i]!));
    this.dlPos = s.dlPos;
    this.dqIdx.set(s.dqIdx);
    this.dqVal.set(s.dqVal);
    this.dqHead = s.dqHead;
    this.dqLen = s.dqLen;
    this.n = s.n;
    this.release = s.release;
    this.box.set(s.box);
    this.boxPos = s.boxPos;
    this.boxSum = s.boxSum;
  }
}

/** Limits whole buffers with the delay removed (sample `i` out lines up with sample `i` in). For tests and one-shot use. */
export function limitAligned(left: Float32Array, right: Float32Array, rate: number, ceilingDb = DEFAULT_CEILING_DB): [Float32Array, Float32Array] {
  const lim = new Limiter(rate, ceilingDb);
  const lat = lim.latency();
  const l = new Float32Array(left.length + lat);
  const r = new Float32Array(right.length + lat);
  l.set(left);
  r.set(right);
  lim.process(l, r);
  return [l.subarray(lat), r.subarray(lat)];
}
