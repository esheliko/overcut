/**
 * Loudness and true peak after ITU-R BS.1770-4 / EBU R128 (T1-09, `docs/features/loudness.md`): the twin of `app_audio::loudness`
 * (`crates/audio/src/loudness.rs`), same filters, gating and interpolator, all in f64. The preview meters and the exporter's normalization run
 * this; `tests/unit/audio-loudness.test.ts` pins it to the values the Rust tests print.
 */

export const ABSOLUTE_GATE_LUFS = -70;
export const RELATIVE_GATE_LU = -10;
/** Most gain normalization may add or take (a near-silent mix is not pushed into the limiter by 40 dB). */
export const MAX_NORMALIZE_GAIN_DB = 20;

export const powerToLufs = (p: number): number => (p <= 0 ? -Infinity : -0.691 + 10 * Math.log10(p));
const lufsToPower = (l: number): number => 10 ** ((l + 0.691) / 10);
export const toDb = (a: number): number => (a <= 0 ? -Infinity : 20 * Math.log10(a));
export const fromDb = (db: number): number => 10 ** (db / 20);

/** A biquad in transposed direct form II: [b0, b1, b2, a1, a2] plus its two state values. */
class Biquad {
  z1 = 0;
  z2 = 0;
  constructor(readonly b0: number, readonly b1: number, readonly b2: number, readonly a1: number, readonly a2: number) {}
  run(x: number): number {
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b2 * x - this.a2 * y;
    return y;
  }
}

/** The two K-weighting stages for `rate` Hz (shelf, then high pass). */
export function kWeighting(rate: number): [Biquad, Biquad] {
  let f0 = 1681.974450955533;
  const gain = 3.999843853973347;
  let q = 0.7071752369554196;
  let k = Math.tan((Math.PI * f0) / rate);
  const vh = 10 ** (gain / 20);
  const vb = vh ** 0.4996667741545416;
  let a0 = 1 + k / q + k * k;
  const shelf = new Biquad((vh + (vb * k) / q + k * k) / a0, (2 * (k * k - vh)) / a0, (vh - (vb * k) / q + k * k) / a0, (2 * (k * k - 1)) / a0, (1 - k / q + k * k) / a0);
  f0 = 38.13547087602444;
  q = 0.5003270373238773;
  k = Math.tan((Math.PI * f0) / rate);
  a0 = 1 + k / q + k * k;
  const hp = new Biquad(1, -2, 1, (2 * (k * k - 1)) / a0, (1 - k / q + k * k) / a0);
  return [shelf, hp];
}

export const TP_TAPS = 48;
export const TP_PHASES = 4;
export const TP_SPAN = TP_TAPS / TP_PHASES;

let coeffs: Float64Array | undefined;
/** The 4x interpolator: Blackman-windowed sinc, each phase passing DC at unity on average. */
export function tpCoefficients(): Float64Array {
  if (coeffs) return coeffs;
  const h = new Float64Array(TP_TAPS);
  const centre = (TP_TAPS - 1) / 2;
  const n = TP_TAPS - 1;
  let sum = 0;
  for (let k = 0; k < TP_TAPS; k++) {
    const x = (k - centre) / TP_PHASES;
    const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
    const w = 0.42 - 0.5 * Math.cos((2 * Math.PI * k) / n) + 0.08 * Math.cos((4 * Math.PI * k) / n);
    h[k] = sinc * w;
    sum += h[k]!;
  }
  for (let k = 0; k < TP_TAPS; k++) h[k] = (h[k]! * TP_PHASES) / sum;
  return (coeffs = h);
}

/** True-peak detector for one channel: `run` returns the largest magnitude among the sample and the four interpolated points. */
export class TruePeak {
  private readonly h = tpCoefficients();
  /** The last `TP_SPAN` samples, written twice (`pos` and `pos + TP_SPAN`) so the window is contiguous: no modulo in the inner loop. */
  private hist = new Float64Array(2 * TP_SPAN);
  private pos = 0;

  run(x: number): number {
    const hist = this.hist;
    const h = this.h;
    hist[this.pos] = x;
    hist[this.pos + TP_SPAN] = x;
    const top = this.pos + TP_SPAN; // hist[top - j] = x[n - j]
    let peak = Math.abs(x);
    for (let p = 0; p < TP_PHASES; p++) {
      let acc = 0;
      for (let j = 0; j < TP_SPAN; j++) acc += h[TP_PHASES * j + p]! * hist[top - j]!;
      const a = Math.abs(acc);
      if (a > peak) peak = a;
    }
    this.pos = this.pos + 1 === TP_SPAN ? 0 : this.pos + 1;
    return peak;
  }

  reset(): void {
    this.hist.fill(0);
    this.pos = 0;
  }

  save(): { hist: Float64Array; pos: number } {
    return { hist: this.hist.slice(), pos: this.pos };
  }

  load(s: { hist: Float64Array; pos: number }): void {
    this.hist.set(s.hist);
    this.pos = s.pos;
  }
}

export const SHORT_TERM_SUBS = 30;
export const MOMENTARY_SUBS = 4;

/** A stereo loudness meter (the twin of `LoudnessMeter`). */
export class LoudnessMeter {
  private readonly filters: [Biquad, Biquad][];
  private readonly tp = [new TruePeak(), new TruePeak()] as const;
  private readonly subLen: number;
  private subFill = 0;
  private subAcc = 0;
  private readonly subs = new Float64Array(SHORT_TERM_SUBS);
  private subsSeen = 0;
  /** Power of every complete 400 ms block (75 % overlap). */
  private blockPowers: number[] = [];
  private tpMax = 0;
  private spMax = 0;

  constructor(readonly rate: number) {
    this.filters = [kWeighting(rate), kWeighting(rate)];
    this.subLen = Math.max(1, Math.round(rate / 10));
  }

  /** Adds stereo samples (`right` may be `left` for mono); `from`/`to` select a range. */
  push(left: Float32Array, right: Float32Array, from = 0, to = left.length): void {
    const [fl, fr] = this.filters as [[Biquad, Biquad], [Biquad, Biquad]];
    const [tl, tr] = this.tp;
    for (let i = from; i < to; i++) {
      const l = left[i]!;
      const r = right[i]!;
      const al = Math.abs(l);
      const ar = Math.abs(r);
      if (al > this.spMax) this.spMax = al;
      if (ar > this.spMax) this.spMax = ar;
      const p = Math.max(tl.run(l), tr.run(r));
      if (p > this.tpMax) this.tpMax = p;
      const yl = fl[1].run(fl[0].run(l));
      const yr = fr[1].run(fr[0].run(r));
      this.subAcc += yl * yl + yr * yr;
      if (++this.subFill === this.subLen) this.endSub();
    }
  }

  private endSub(): void {
    this.subs[this.subsSeen % SHORT_TERM_SUBS] = this.subAcc / this.subLen;
    this.subsSeen++;
    this.subAcc = 0;
    this.subFill = 0;
    if (this.subsSeen >= MOMENTARY_SUBS) this.blockPowers.push(this.meanOfLast(MOMENTARY_SUBS));
  }

  private meanOfLast(n: number): number {
    const k = Math.min(n, this.subsSeen);
    if (k === 0) return 0;
    let sum = 0;
    for (let i = 0; i < k; i++) sum += this.subs[(this.subsSeen - 1 - i) % SHORT_TERM_SUBS]!;
    return sum / k;
  }

  /** Complete 100 ms sub-blocks so far. */
  get subBlocks(): number { return this.subsSeen; }

  momentary(): number {
    return this.subsSeen < MOMENTARY_SUBS ? -Infinity : powerToLufs(this.meanOfLast(MOMENTARY_SUBS));
  }

  shortTerm(): number {
    return this.subsSeen < MOMENTARY_SUBS ? -Infinity : powerToLufs(this.meanOfLast(SHORT_TERM_SUBS));
  }

  integrated(): number {
    return gatedLoudness(this.blockPowers);
  }

  /** Largest true peak so far (linear). */
  truePeak(): number { return this.tpMax; }
  /** Largest sample magnitude so far (linear). */
  samplePeak(): number { return this.spMax; }
}

/** BS.1770 two-stage gating over block powers. */
export function gatedLoudness(blocks: ArrayLike<number>): number {
  const abs = lufsToPower(ABSOLUTE_GATE_LUFS);
  let sum = 0;
  let n = 0;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]!;
    if (b > abs) { sum += b; n++; }
  }
  if (n === 0) return -Infinity;
  const gate = Math.max(abs, lufsToPower(powerToLufs(sum / n) + RELATIVE_GATE_LU));
  sum = 0;
  n = 0;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]!;
    if (b > gate) { sum += b; n++; }
  }
  return n === 0 ? -Infinity : powerToLufs(sum / n);
}

export interface Measurement { integrated: number; truePeakDb: number; samplePeakDb: number }

export function measure(left: Float32Array, right: Float32Array, rate: number): Measurement {
  const m = new LoudnessMeter(rate);
  m.push(left, right);
  return { integrated: m.integrated(), truePeakDb: toDb(m.truePeak()), samplePeakDb: toDb(m.samplePeak()) };
}

const clampGain = (db: number): number => Math.min(MAX_NORMALIZE_GAIN_DB, Math.max(-MAX_NORMALIZE_GAIN_DB, db));

/** The gain (dB) that brings `integrated` to `target`; 0 for a silent mix. */
export const normalizeGainDb = (integrated: number, target: number): number => (Number.isFinite(integrated) ? clampGain(target - integrated) : 0);

/** Second pass: `gainDb` was tried and the limited result measured `measured`; add the shortfall the limiter took. */
export const correctGainDb = (gainDb: number, measured: number, target: number): number => (Number.isFinite(measured) ? clampGain(gainDb + target - measured) : gainDb);
