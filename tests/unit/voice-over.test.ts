import assert from "node:assert/strict";
import test from "node:test";
import { encodeWav, formatElapsed, meterFill, micProblem, peakDb, takeName } from "../../apps/web/src/record/wav";
import { COMMANDS } from "../../apps/web/src/commands/registry";

test("encodeWav: a 16-bit mono PCM WAV whose length is the samples recorded", () => {
  const a = new Float32Array([0, 0.5, -0.5]);
  const b = new Float32Array([1, -1, 2]); // 2 is clipped to full scale
  const buf = encodeWav([a, b], 48_000);
  const v = new DataView(buf);
  const ascii = (at: number, n: number) => String.fromCharCode(...new Uint8Array(buf, at, n));
  assert.equal(ascii(0, 4), "RIFF");
  assert.equal(ascii(8, 4), "WAVE");
  assert.equal(v.getUint16(20, true), 1, "PCM");
  assert.equal(v.getUint16(22, true), 1, "mono");
  assert.equal(v.getUint32(24, true), 48_000);
  assert.equal(v.getUint16(34, true), 16);
  assert.equal(v.getUint32(40, true), 12, "6 samples x 2 bytes");
  assert.equal(buf.byteLength, 44 + 12);
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((i) => v.getInt16(44 + 2 * i, true)), [0, 16384, -16384, 32767, -32768, 32767]);
  assert.equal(encodeWav([], 44_100).byteLength, 44, "an empty take is a valid empty file");
});

test("takeName numbers takes after the ones the project has", () => {
  assert.equal(takeName([]), "Voice-over 1.wav");
  assert.equal(takeName(["music.mp3", "Voice-over 1.wav", "voice-over 4.wav"]), "Voice-over 5.wav");
});

test("elapsed time, level and meter", () => {
  assert.equal(formatElapsed(0), "0:00");
  assert.equal(formatElapsed(3_400), "0:03");
  assert.equal(formatElapsed(65_000), "1:05");
  assert.equal(peakDb(0), -60);
  assert.equal(Math.round(peakDb(0.5)), -6);
  assert.equal(meterFill(-60), 0);
  assert.equal(meterFill(0), 1);
});

test("a failed microphone request names what to do", () => {
  assert.equal(micProblem({ name: "NotAllowedError" }), "denied");
  assert.equal(micProblem({ name: "NotFoundError" }), "missing");
  assert.equal(micProblem({ name: "NotReadableError" }), "busy");
  assert.equal(micProblem({ name: "NotSupportedError" }), "unsupported");
  assert.equal(micProblem(new Error("x")), "failed");
});

test("Record voice-over is a global command with a default key", () => {
  const d = COMMANDS.find((c) => c.id === "record.voiceOver");
  assert.ok(d);
  assert.equal(d.context, "global");
  assert.deepEqual(d.keys, ["Shift+R"]);
  assert.deepEqual(d.command, { c: "record" });
});
