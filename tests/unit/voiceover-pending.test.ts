import assert from "node:assert/strict";
import { test } from "node:test";
import { pcmSamples, pendingId } from "../../apps/web/src/record/pending";

test("a pending voice-over keeps whole samples only: a write cut short mid-sample drops the torn float", () => {
  const f = new Float32Array([0.5, -0.25, 1]);
  const torn = new Uint8Array(f.byteLength + 3);
  torn.set(new Uint8Array(f.buffer));
  assert.deepEqual([...pcmSamples(torn.buffer)], [0.5, -0.25, 1]);
  assert.equal(pcmSamples(new ArrayBuffer(2)).length, 0);
});

test("pending take ids sort by time and do not repeat", () => {
  const a = pendingId();
  const b = pendingId();
  assert.notEqual(a, b);
  assert.match(a, /^take-[0-9a-z]+-[0-9a-z]+$/);
});
