import test from "node:test";
import assert from "node:assert/strict";
import { PreviewMaster } from "../../apps/web/src/preview/audio";
import { MeterTap } from "../../apps/web/src/audio/meterTap";
import { limitAligned } from "../../packages/engine-client/src/audio-limiter";
import { fromDb, measure } from "../../packages/engine-client/src/audio-loudness";

const RATE = 48_000;
const CHUNK = 9600; // the player's 0.2 s chunks
const sine = (amp: number, n: number, from = 0): Float32Array => new Float32Array(n).map((_, i) => amp * Math.sin((2 * Math.PI * 997 * (from + i)) / RATE));

test("preview and export run the same limiter curve: chunked preview output = the exporter's aligned output, played `lead` early", () => {
  const n = CHUNK * 5;
  const src = sine(fromDb(6), n); // +6 dBFS: the limiter works the whole time
  const [ref] = limitAligned(src, src, RATE);
  const m = new PreviewMaster(RATE);
  const lat = m.limiter.latency();
  const heard = new Float32Array(n + CHUNK);
  for (let k = 0; k < 5; k++) {
    const when = 1 + (k * CHUNK) / RATE;
    const c = src.slice(k * CHUNK, (k + 1) * CHUNK);
    const out = m.process(c, c, when);
    assert.equal(c[100], src[k * CHUNK + 100], "the caller's chunk is not modified");
    const at = Math.round((out.at - 1) * RATE); // sample position on the output clock
    assert.equal(at, k * CHUNK - lat, "scheduled the limiter's delay early: the sound stays on the picture");
    heard.set(out.left, k * CHUNK); // the delayed stream as played
  }
  // what plays at output sample i + lat is input sample i, limited exactly as the exporter limits it
  for (let i = 0; i < n - lat; i++) assert.equal(heard[i + lat], ref[i], `sample ${i}`);
  assert.ok(measure(heard.subarray(lat, n), heard.subarray(lat, n), RATE).truePeakDb <= -1);
});

test("an edit while playing (cut at a chunk boundary) continues from the limiter state the old sound had there", () => {
  const src = sine(fromDb(4), CHUNK * 4);
  const a = new PreviewMaster(RATE);
  const outs: Float32Array[] = [];
  for (let k = 0; k < 4; k++) outs.push(a.process(src.slice(k * CHUNK, (k + 1) * CHUNK), src.slice(k * CHUNK, (k + 1) * CHUNK), 1 + (k * CHUNK) / RATE).left);
  // chunks 2 and 3 were scheduled ahead; an edit replaces them with the same sound: the result must be what was there
  a.cut(1 + (2 * CHUNK) / RATE);
  const again = a.process(src.slice(2 * CHUNK, 3 * CHUNK), src.slice(2 * CHUNK, 3 * CHUNK), 1 + (2 * CHUNK) / RATE).left;
  assert.deepEqual(again, outs[2]);
});

test("meter tap: reads only what was heard by `now`, holds peaks, integrates loudness, restarts after a stop", () => {
  const tap = new MeterTap(RATE);
  const tone = sine(fromDb(-20), RATE * 4);
  tap.add(tone, tone, 10);
  const before = tap.read(9.5);
  assert.equal(before.peak[0], -Infinity, "nothing heard before the chunk starts");
  assert.ok(before.active);
  const mid = tap.read(11);
  assert.ok(Math.abs(mid.peak[0] - -20) < 0.1, String(mid.peak[0]));
  assert.ok(Math.abs(mid.hold[1] - -20) < 0.1);
  const end = tap.read(14);
  assert.ok(Math.abs(end.integrated - -20) < 0.2, String(end.integrated));
  assert.ok(Math.abs(end.shortTerm - -20) < 0.2);
  // silence: the bar falls, the hold stays HOLD_SECONDS, then goes
  const later = tap.read(14.5);
  assert.ok(later.peak[0] < -25 && later.hold[0] > -20.2);
  assert.ok(tap.read(17).hold[0] < -40);
  assert.equal(tap.read(30).active, false);
  tap.stop();
  assert.ok(Math.abs(tap.read(31).integrated - -20) < 0.2, "the readout stays after a pause");
  tap.add(sine(fromDb(-30), RATE), sine(fromDb(-30), RATE), 40);
  assert.ok(Math.abs(tap.read(41).integrated - -30) < 0.5, "and starts over with the next playback");
  // an edit drops what was scheduled and not heard
  tap.add(tone, tone, 50);
  tap.cut(50);
  assert.equal(tap.read(52).peak[0] < -40, true);
});
