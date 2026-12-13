// Device run 1: a starved decoder must not freeze the preview forever. guardStall rejects a wait whose progress stops, and tells the handler.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DecoderStallError, guardStall, onDecoderStall } from "../../packages/engine-client/src/decode/stall";

test("a wait with no progress rejects as a stall and the handler hears of it", async () => {
  let heard = "";
  onDecoderStall((codec) => { heard = codec; });
  try {
    await assert.rejects(guardStall(new Promise<void>(() => undefined), () => 0, "avc1.64001f", 120), DecoderStallError);
    assert.equal(heard, "avc1.64001f");
  } finally {
    onDecoderStall(undefined);
  }
});

test("a wait that keeps making progress is not a stall", async () => {
  let n = 0;
  const t = setInterval(() => n++, 20);
  try {
    const v = await guardStall(new Promise<string>((r) => setTimeout(() => r("done"), 400)), () => n, "vp09", 150);
    assert.equal(v, "done");
  } finally {
    clearInterval(t);
  }
});

test("a wait that fails passes its own error through", async () => {
  await assert.rejects(guardStall(Promise.reject(new Error("boom")), () => 0, "vp09", 1000), /boom/);
});
