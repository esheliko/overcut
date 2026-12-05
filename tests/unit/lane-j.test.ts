import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { copiedEffects, defaultValues, presetToClipsOps, parseColour } from "../../apps/web/src/effects/effectsModel";
import { cancelPick, finishPick, setPixelSampler, startPick } from "../../apps/web/src/effects/eyedropper";
import { firstControlOf } from "../../apps/web/src/effects/focusAfter";
import { testPicture } from "../../apps/web/src/colour/lookThumbs";

test("chroma key: the default key colour is pure green, so a pure green screen is keyed fully (UX-6)", () => {
  const m = JSON.parse(readFileSync("crates/fx/effects/chroma-key/manifest.json", "utf8")) as { params: { id: string; default: unknown }[] };
  assert.equal(m.params.find((p) => p.id === "key")!.default, "#00ff00");
  assert.deepEqual(parseColour("#00ff00"), [0, 1, 0, 1]);
  assert.deepEqual(defaultValues(m as never).slice(0, 4), [0, 1, 0, 1]);
});

test("copy effects: a clip with a stack copies it; a clip without copies nothing; paste replaces the target's stack (UX-7)", () => {
  assert.equal(copiedEffects({ effects: [] }), null);
  assert.equal(copiedEffects({}), null);
  const src = { effects: [{ id: "a", effect: "x.y", version: "1.0.0", values: [{ value: 0.5 }] }] };
  const held = copiedEffects(src)!;
  assert.equal(held.effects.length, 1);
  assert.equal("id" in held.effects[0]!, false); // ids are made when it is pasted
  let n = 0;
  const target = { id: "c2", effects: [{ id: "old", effect: "x.z", version: "1.0.0", values: [] }] };
  const ops = presetToClipsOps([target as never], held, () => `n${++n}`);
  assert.deepEqual(ops.map((o) => o.op), ["remove_effect", "add_effect"]);
});

test("eyedropper: a pick resolves with the sampled colour, cancel resolves null, a failing sampler resolves null", async () => {
  setPixelSampler(async (u, v) => [u, v, 0.5]);
  const a = startPick();
  await finishPick(0.25, 0.75);
  assert.deepEqual(await a, [0.25, 0.75, 0.5]);
  const b = startPick();
  cancelPick();
  assert.equal(await b, null);
  setPixelSampler(async () => { throw new Error("no frame"); });
  const c = startPick();
  await finishPick(0.5, 0.5);
  assert.equal(await c, null);
  setPixelSampler(null);
});

test("focus after add: the selector names the effect's first enabled control", () => {
  assert.match(firstControlOf("e1"), /data-effect-id="e1"/);
  assert.match(firstControlOf("e1"), /input/);
});

test("look thumbnails: the test picture is opaque RGBA of the stated size", () => {
  const px = testPicture();
  assert.equal(px.length, 72 * 40 * 4);
  for (let i = 3; i < px.length; i += 4) assert.equal(px[i], 255);
});
