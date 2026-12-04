import test from "node:test";
import assert from "node:assert/strict";
import { correctGainDb, fromDb, kWeighting, LoudnessMeter, measure, normalizeGainDb, tpCoefficients } from "../../packages/engine-client/src/audio-loudness";

/** Same fixtures as `crates/audio/src/loudness.rs` (f64 sine, stored as f32). */
const sine = (freq: number, amp: number, rate: number, seconds: number): Float32Array => {
  const out = new Float32Array(Math.floor(seconds * rate));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / rate);
  return out;
};

test("K-weighting at 48 kHz has the published BS.1770-4 coefficients", () => {
  const [shelf, hp] = kWeighting(48_000);
  assert.ok(Math.abs(shelf.b0 - 1.53512485958697) < 1e-9);
  assert.ok(Math.abs(shelf.a1 - -1.69065929318241) < 1e-9);
  assert.ok(Math.abs(hp.a1 - -1.99004745483398) < 1e-9);
  assert.ok(Math.abs(hp.a2 - 0.99007225036621) < 1e-9);
});

test("the twin gives the values the Rust meter gives (cargo test -p app-audio twin -- --nocapture)", () => {
  const s = sine(1000, 0.5, 48_000, 2);
  const m = new LoudnessMeter(48_000);
  m.push(s, s);
  assert.ok(Math.abs(m.integrated() - -6.013913229328092) < 1e-6, String(m.integrated()));
  assert.ok(Math.abs(m.momentary() - -6.013895599867186) < 1e-6);
  assert.ok(Math.abs(m.shortTerm() - -6.013955540326286) < 1e-6);
  const st = new Float32Array(4800).map((_, i) => Math.sin(Math.PI * (i / 2 + 0.25)));
  assert.ok(Math.abs(measure(st, st, 48_000).truePeakDb - -0.07700458845693886) < 1e-6);
  assert.ok(Math.abs(tpCoefficients()[23]! - 0.9725854703540306) < 1e-12);
});

test("a 1 kHz sine reads its level in LUFS; silence is -Infinity and gets no gain", () => {
  for (const [db, rate] of [[-20, 48_000], [-6, 44_100]] as const) {
    const s = sine(997, fromDb(db), rate, 5);
    assert.ok(Math.abs(measure(s, s, rate).integrated - db) < 0.1);
  }
  const z = new Float32Array(48_000);
  assert.equal(measure(z, z, 48_000).integrated, -Infinity);
  assert.equal(normalizeGainDb(-Infinity, -14), 0);
  assert.equal(normalizeGainDb(-60, -14), 20);
  assert.equal(normalizeGainDb(-20, -14), 6);
  assert.equal(correctGainDb(6, -15, -14), 7);
  assert.equal(correctGainDb(6, -Infinity, -14), 6);
});

test("pushing in pieces equals pushing at once", () => {
  const s = sine(440, 0.3, 48_000, 1.3);
  const a = new LoudnessMeter(48_000);
  a.push(s, s);
  const b = new LoudnessMeter(48_000);
  for (let i = 0; i < s.length; i += 1234) b.push(s, s, i, Math.min(s.length, i + 1234));
  assert.equal(a.integrated(), b.integrated());
  assert.equal(a.truePeak(), b.truePeak());
});
