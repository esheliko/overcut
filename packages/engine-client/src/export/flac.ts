/**
 * A small FLAC encoder (T2-07, `docs/features/export.md` "Audio only"): 16-bit stereo, fixed block size, the stereo decorrelation that is
 * cheapest per block (left/right, left/side, side/right, mid/side) and, per channel, the cheapest fixed predictor (order 0 to 4) with a
 * partitioned Rice residual. No LPC, so files are a few percent bigger than `flac -5`, but it is pure TypeScript with no dependency, runs in
 * the export worker and on the desktop, and is lossless. FLAC is royalty-free (Xiph, BSD); ADR 0004.
 *
 * Use: `flacHeader(rate)` at byte 0, then `FlacEncoder.block(left, right, n)` per block (bytes to append), then `flacHeader(rate, info)` again
 * over byte 0 with what the encoder measured (total samples, frame sizes). MD5 is left 0 ("unknown", allowed by the format).
 */

export const FLAC_BLOCK = 4096;
/** `fLaC` + the STREAMINFO block (header 4 + 34 bytes). */
export const FLAC_HEADER_BYTES = 42;

export interface FlacInfo {
  totalSamples: number;
  minFrameBytes: number;
  maxFrameBytes: number;
}

/** `fLaC` and STREAMINFO for 16-bit stereo at `rate`. With `info` (after the last block) the sizes and the sample count are filled in. */
export function flacHeader(rate: number, info?: FlacInfo): Uint8Array {
  const w = new BitWriter(FLAC_HEADER_BYTES);
  w.bits(0x664c6143, 32); // "fLaC"
  w.bits(0x80, 8); // last metadata block, type 0 (STREAMINFO)
  w.bits(34, 24);
  w.bits(FLAC_BLOCK, 16); // minimum block size: the last block may be shorter, which the format allows
  w.bits(FLAC_BLOCK, 16);
  w.bits(info?.minFrameBytes ?? 0, 24);
  w.bits(info?.maxFrameBytes ?? 0, 24);
  w.bits(rate, 20);
  w.bits(1, 3); // channels - 1
  w.bits(15, 5); // bits per sample - 1
  const total = info?.totalSamples ?? 0;
  w.bits(Math.floor(total / 2 ** 32) & 0xf, 4);
  w.bits(total >>> 0, 32);
  for (let i = 0; i < 4; i++) w.bits(0, 32); // MD5 unknown
  return w.done();
}

/** -1..1 float to a 16-bit sample (rounded, clamped). */
export const toInt16 = (v: number): number => {
  const s = Math.round(v * 32767) | 0; // `| 0`: never -0
  return s > 32767 ? 32767 : s < -32768 ? -32768 : s;
};

const RATE_CODE: Record<number, number> = { 88200: 1, 176400: 2, 192000: 3, 8000: 4, 16000: 5, 22050: 6, 24000: 7, 32000: 8, 44100: 9, 48000: 10, 96000: 11 };

export class FlacEncoder {
  private frame = 0;
  private total = 0;
  private minBytes = Infinity;
  private maxBytes = 0;
  private readonly ch: Int32Array[];
  private readonly res = new Int32Array(FLAC_BLOCK);
  private readonly w = new BitWriter(FLAC_BLOCK * 6);

  constructor(readonly rate: number) {
    this.ch = [0, 1, 2, 3].map(() => new Int32Array(FLAC_BLOCK));
  }

  /** Encodes one block of `n` (1..FLAC_BLOCK) stereo samples (floats -1..1) and returns the frame's bytes (a view, valid until the next call). */
  block(left: Float32Array, right: Float32Array, n: number): Uint8Array {
    if (n < 1 || n > FLAC_BLOCK) throw new RangeError(`FLAC block of ${n} samples`);
    const [l, r, m, s] = this.ch as [Int32Array, Int32Array, Int32Array, Int32Array];
    for (let i = 0; i < n; i++) {
      const a = toInt16(left[i] ?? 0);
      const b = toInt16(right[i] ?? 0);
      l[i] = a;
      r[i] = b;
      m[i] = (a + b) >> 1;
      s[i] = a - b;
    }
    // Cost of each channel alone (bits), then the cheapest of the four stereo assignments.
    const cost = [this.plan(l, n, 16), this.plan(r, n, 16), this.plan(m, n, 16), this.plan(s, n, 17)];
    const [cl, cr, cm, cs] = cost.map((c) => c.bits) as [number, number, number, number];
    const modes: Array<[number, number, number]> = [[1, cl + cr, 0], [8, cl + cs, 1], [9, cs + cr, 2], [10, cm + cs, 3]];
    let best = modes[0]!;
    for (const mo of modes) if (mo[1] < best[1]) best = mo;
    const assign = best[0];
    const [pl, pr, pm, ps] = cost.map((c) => c.order) as [number, number, number, number];
    const pairs: Array<[Int32Array, number, number]> = best[2] === 0 ? [[l, 16, pl], [r, 16, pr]] : best[2] === 1 ? [[l, 16, pl], [s, 17, ps]] : best[2] === 2 ? [[s, 17, ps], [r, 16, pr]] : [[m, 16, pm], [s, 17, ps]];

    const w = this.w;
    w.reset();
    w.bits(0xfff8, 16); // sync, fixed block size
    const sizeCode = n === FLAC_BLOCK ? 12 : 7; // 12 = 256 * 2^4 = 4096; 7 = 16-bit (n - 1) after the frame number
    w.bits(sizeCode, 4);
    w.bits(RATE_CODE[this.rate] ?? 0, 4); // 0 = take it from STREAMINFO
    w.bits(assign, 4);
    w.bits(4, 3); // 16 bits per sample
    w.bits(0, 1);
    utf8Number(w, this.frame);
    if (sizeCode === 7) w.bits(n - 1, 16);
    w.bits(crc8(w.buf, w.byteLength()), 8);
    for (const [data, bps, order] of pairs) this.subframe(data, n, bps, order);
    w.align();
    const crc = crc16(w.buf, w.byteLength());
    w.bits(crc, 16);
    const out = w.done();
    this.frame++;
    this.total += n;
    this.minBytes = Math.min(this.minBytes, out.length);
    this.maxBytes = Math.max(this.maxBytes, out.length);
    return out;
  }

  info(): FlacInfo {
    return { totalSamples: this.total, minFrameBytes: this.minBytes === Infinity ? 0 : this.minBytes, maxFrameBytes: this.maxBytes };
  }

  /** The cheapest fixed order and its cost in bits (verbatim when nothing predicts better). */
  private plan(x: Int32Array, n: number, bps: number): { bits: number; order: number } {
    let constant = true;
    for (let i = 1; i < n; i++) if (x[i] !== x[0]) { constant = false; break; }
    if (constant) return { bits: 8 + bps, order: -1 };
    let order = 0;
    let bestSum = Infinity;
    for (let o = 0; o <= Math.min(4, n - 1); o++) {
      let sum = 0;
      for (let i = o; i < n; i++) sum += Math.abs(residual(x, i, o));
      if (sum < bestSum) { bestSum = sum; order = o; }
    }
    const res = this.res;
    for (let i = order; i < n; i++) res[i - order] = residual(x, i, order);
    const rice = bestRice(res, n, order);
    const bits = 8 + order * bps + 6 + rice.bits;
    const verbatim = 8 + n * bps;
    return bits < verbatim ? { bits, order } : { bits: verbatim, order: -2 };
  }

  private subframe(x: Int32Array, n: number, bps: number, order: number): void {
    const w = this.w;
    if (order === -1) {
      w.bits(0, 8); // pad, type 000000 constant, no wasted bits
      w.signed(x[0]!, bps);
      return;
    }
    if (order === -2) {
      w.bits(0b00000010, 8); // verbatim
      for (let i = 0; i < n; i++) w.signed(x[i]!, bps);
      return;
    }
    w.bits((0b001000 | order) << 1, 8); // fixed predictor of `order`
    for (let i = 0; i < order; i++) w.signed(x[i]!, bps);
    const res = this.res;
    for (let i = order; i < n; i++) res[i - order] = residual(x, i, order);
    const rice = bestRice(res, n, order);
    w.bits(0, 2); // Rice, 4-bit parameters
    w.bits(rice.partitionOrder, 4);
    const parts = 1 << rice.partitionOrder;
    const per = n >> rice.partitionOrder;
    let at = 0;
    for (let p = 0; p < parts; p++) {
      const count = p === 0 ? per - order : per;
      const k = rice.params[p]!;
      w.bits(k, 4);
      for (let i = 0; i < count; i++) {
        const v = res[at++]!;
        const u = v >= 0 ? v * 2 : -v * 2 - 1;
        w.unary(Math.floor(u / 2 ** k));
        if (k > 0) w.bits(u & ((1 << k) - 1), k);
      }
    }
  }
}

function residual(x: Int32Array, i: number, order: number): number {
  switch (order) {
    case 0: return x[i]!;
    case 1: return x[i]! - x[i - 1]!;
    case 2: return x[i]! - 2 * x[i - 1]! + x[i - 2]!;
    case 3: return x[i]! - 3 * x[i - 1]! + 3 * x[i - 2]! - x[i - 3]!;
    default: return x[i]! - 4 * x[i - 1]! + 6 * x[i - 2]! - 4 * x[i - 3]! + x[i - 4]!;
  }
}

/** Exact Rice cost of `count` residuals from `at` with parameter `k`. */
function riceBits(res: Int32Array, at: number, count: number, k: number): number {
  let bits = count * (k + 1);
  for (let i = at; i < at + count; i++) {
    const v = res[i]!;
    const u = v >= 0 ? v * 2 : -v * 2 - 1;
    bits += Math.floor(u / 2 ** k);
  }
  return bits;
}

/** The partition order (0..4) and per-partition parameters (0..14) that make the residual smallest. */
function bestRice(res: Int32Array, n: number, order: number): { bits: number; partitionOrder: number; params: number[] } {
  let best = { bits: Infinity, partitionOrder: 0, params: [] as number[] };
  for (let po = 0; po <= 4; po++) {
    if (n % (1 << po) !== 0 || (n >> po) <= order) break;
    const parts = 1 << po;
    const per = n >> po;
    let bits = 0;
    const params: number[] = [];
    let at = 0;
    for (let p = 0; p < parts; p++) {
      const count = p === 0 ? per - order : per;
      let sum = 0;
      for (let i = at; i < at + count; i++) { const v = res[i]!; sum += v >= 0 ? v * 2 : -v * 2 - 1; }
      const mean = count > 0 ? sum / count : 0;
      const guess = mean > 1 ? Math.min(14, Math.floor(Math.log2(mean))) : 0;
      let bk = guess;
      let bb = Infinity;
      for (let k = Math.max(0, guess - 1); k <= Math.min(14, guess + 1); k++) {
        const b = riceBits(res, at, count, k);
        if (b < bb) { bb = b; bk = k; }
      }
      bits += 4 + bb;
      params.push(bk);
      at += count;
    }
    if (bits < best.bits) best = { bits, partitionOrder: po, params };
  }
  return best;
}

/** Frame number in FLAC's UTF-8-like coding. */
function utf8Number(w: BitWriter, v: number): void {
  if (v < 0x80) return w.bits(v, 8);
  let bytes = 2;
  while (bytes < 7 && v >= 2 ** (5 * bytes + 1)) bytes++;
  const lead = (0xff00 >> bytes) & 0xff;
  w.bits(lead | Math.floor(v / 2 ** (6 * (bytes - 1))), 8);
  for (let i = bytes - 2; i >= 0; i--) w.bits(0x80 | (Math.floor(v / 2 ** (6 * i)) & 0x3f), 8);
}

function crc8(buf: Uint8Array, len: number): number {
  let c = 0;
  for (let i = 0; i < len; i++) {
    c ^= buf[i]!;
    for (let b = 0; b < 8; b++) c = c & 0x80 ? ((c << 1) ^ 0x07) & 0xff : (c << 1) & 0xff;
  }
  return c;
}

const CRC16 = (() => {
  const t = new Uint16Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i << 8;
    for (let b = 0; b < 8; b++) c = c & 0x8000 ? ((c << 1) ^ 0x8005) & 0xffff : (c << 1) & 0xffff;
    t[i] = c;
  }
  return t;
})();

function crc16(buf: Uint8Array, len: number): number {
  let c = 0;
  for (let i = 0; i < len; i++) c = ((c << 8) & 0xffff) ^ CRC16[((c >> 8) ^ buf[i]!) & 0xff]!;
  return c;
}

/** MSB-first bit writer over a growable buffer. */
class BitWriter {
  buf: Uint8Array;
  private pos = 0;
  private acc = 0;
  private nacc = 0;
  constructor(size: number) {
    this.buf = new Uint8Array(size);
  }
  reset(): void {
    this.pos = 0;
    this.acc = 0;
    this.nacc = 0;
  }
  private put(byte: number): void {
    if (this.pos === this.buf.length) {
      const b = new Uint8Array(this.buf.length * 2);
      b.set(this.buf);
      this.buf = b;
    }
    this.buf[this.pos++] = byte;
  }
  /** Low `n` bits of `v` (n <= 32; `v` read as unsigned). */
  bits(v: number, n: number): void {
    if (n > 16) {
      this.bits(Math.floor((v >>> 0) / 65536), n - 16);
      this.bits(v & 0xffff, 16);
      return;
    }
    this.acc = (this.acc << n) | (v & ((1 << n) - 1));
    this.nacc += n;
    while (this.nacc >= 8) {
      this.nacc -= 8;
      this.put((this.acc >>> this.nacc) & 0xff);
    }
    this.acc &= (1 << this.nacc) - 1;
  }
  signed(v: number, n: number): void {
    this.bits(v < 0 ? v + 2 ** n : v, n);
  }
  /** `q` zeros, then a one. */
  unary(q: number): void {
    while (q >= 16) { this.bits(0, 16); q -= 16; }
    this.bits(1, q + 1);
  }
  align(): void {
    if (this.nacc > 0) this.bits(0, 8 - this.nacc);
  }
  byteLength(): number {
    return this.pos;
  }
  done(): Uint8Array {
    this.align();
    return this.buf.subarray(0, this.pos);
  }
}
