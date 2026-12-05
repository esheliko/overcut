import test from "node:test";
import assert from "node:assert/strict";
import { fromDb, measure } from "../../packages/engine-client/src/audio-loudness";
import { DEFAULT_CEILING_DB, Limiter, limitAligned } from "../../packages/engine-client/src/audio-limiter";

const sine = (freq: number, amp: number, rate: number, seconds: number): Float32Array => {
  const out = new Float32Array(Math.floor(seconds * rate));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / rate);
  return out;
};
const concat = (...a: Float32Array[]): Float32Array => {
  const out = new Float32Array(a.reduce((n, x) => n + x.length, 0));
  let o = 0;
  for (const x of a) { out.set(x, o); o += x.length; }
  return out;
};

test("the twin limits like the Rust limiter, sample for sample (cargo test -p app-audio twin -- --nocapture)", () => {
  const rate = 48_000;
  const l = concat(sine(997, fromDb(-12), rate, 0.25), sine(997, fromDb(6), rate, 0.25));
  const r = l.map((v) => v * 0.5);
  assert.equal(new Limiter(rate).latency(), 252);
  const [ol, or] = limitAligned(l, r, rate);
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} vs ${b}`);
  assert.equal(ol[12_000], 0);
  near(ol[12_100]!, 4.1022265e-1);
  near(ol[13_000]!, -8.7349415e-1);
  near(ol[20_000]!, 7.6299566e-1);
  near(or[20_000]!, 3.8149783e-1);
  const m = measure(ol, or, rate);
  near(m.truePeakDb, -1.0999997746272623);
  near(m.integrated, -5.821575743403289);
});

test("a +6 dB overshoot comes out at or under -1 dBTP; audio under the ceiling passes unchanged", () => {
  const rate = 48_000;
  const l = concat(sine(997, fromDb(-12), rate, 1), sine(997, fromDb(6), rate, 1), sine(997, fromDb(-12), rate, 1));
  const r = l.map((v) => v * 0.5);
  const [ol, or] = limitAligned(l, r, rate);
  assert.ok(measure(ol, or, rate).truePeakDb <= DEFAULT_CEILING_DB);
  for (let i = 0; i < 24_000; i++) assert.equal(ol[i], l[i]);
});

test("block by block equals all at once, and save/load rewinds exactly", () => {
  const rate = 48_000;
  const a = sine(440, 1.6, rate, 0.5);
  const b = sine(660, 0.4, rate, 0.5);
  const [l1, r1] = [a.slice(), b.slice()];
  new Limiter(rate).process(l1, r1);
  const lim = new Limiter(rate);
  const [l2, r2] = [a.slice(), b.slice()];
  for (let i = 0; i < a.length; i += 777) lim.process(l2, r2, i, Math.min(a.length, i + 777));
  assert.deepEqual(l2, l1);
  assert.deepEqual(r2, r1);
  // rewind: process a block, restore, process it again: same output
  const x = new Limiter(rate);
  const [p, q] = [a.slice(0, 9600), b.slice(0, 9600)];
  x.process(p, q);
  const s = x.save();
  const [c1, d1] = [a.slice(9600, 19_200), b.slice(9600, 19_200)];
  x.process(c1, d1);
  x.load(s);
  const [c2, d2] = [a.slice(9600, 19_200), b.slice(9600, 19_200)];
  x.process(c2, d2);
  assert.deepEqual(c2, c1);
  assert.deepEqual(d2, d1);
});
