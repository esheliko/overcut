import assert from "node:assert/strict";
import { test } from "node:test";
import type { Clip } from "../../packages/engine-client/src/model.generated";
import type { EffectManifest } from "../../packages/engine-client/src/types";
import { LOOK_TAG, lookToClipsOps, applyLookOps, colourOnClip, colourTools, lookOnClip, lookStrengthOp, myLooks, removeLookOps, savedLookOps, scaledPreset, starterLooks, strengthOf } from "../../apps/web/src/colour/colourModel";
import { MAX_EFFECTS } from "../../apps/web/src/effects/effectsModel";

const m = (id: string, category: string): EffectManifest => ({
  format: 1, id, version: "1.0.0", kind: "effect", name: id, category,
  params: [{ id: "strength", name: "Strength", type: "float", default: 1, min: 0, max: 1, step: 0.01, ui: {} }],
});
const catalog = [m("overcut.vignette", "light"), m("overcut.colour-exposure", "colour"), m("overcut.look-noir", "look"), m("overcut.look-sepia", "look")];
const looks = starterLooks(catalog);
const fx = (id: string, effect: string, v = 1) => ({ id, effect, version: "1.0.0", values: [{ value: v }] });
const clip = (effects: ReturnType<typeof fx>[]) => ({ id: "c1", effects }) as unknown as Clip;

test("the catalogue splits into colour tools and starter looks by category", () => {
  assert.deepEqual(colourTools(catalog).map((x) => x.id), ["overcut.colour-exposure"]);
  // a LUT effect is category colour too, but needs a file: not a colour tool
  const lut: EffectManifest = { ...m("overcut.lut", "colour"), format: 2, params: [{ id: "lut", name: "LUT", type: "lut", dims: 3, default: "identity", ui: {} }] };
  assert.deepEqual(colourTools([...catalog, lut]).map((x) => x.id), ["overcut.colour-exposure"]);
  assert.deepEqual(looks.map((x) => x.id), ["overcut.look-noir", "overcut.look-sepia"]);
});

test("choosing a look on a clip without one adds it at full strength, last", () => {
  const ops = applyLookOps(clip([fx("a", "overcut.vignette")]), looks[0]!, looks, 1, "n1")!;
  assert.equal(ops.length, 1);
  assert.equal(ops[0]!.op, "add_effect");
});

test("choosing another look replaces the current one in place and keeps its strength", () => {
  const c = clip([fx("a", "overcut.look-noir", 0.4), fx("b", "overcut.vignette")]);
  const have = lookOnClip(c, looks)!;
  assert.equal(have.index, 0);
  const ops = applyLookOps(c, looks[1]!, looks, strengthOf(have.effect), "n2")!;
  assert.deepEqual(ops.map((o) => o.op), ["remove_effect", "add_effect"]);
  const add = ops[1] as unknown as { at: number; effect: { effect: string; values: { value: number }[] } };
  assert.equal(add.at, 0);
  assert.equal(add.effect.effect, "overcut.look-sepia");
  assert.equal(add.effect.values[0]!.value, 0.4);
});

test("a full stack refuses a new look but still swaps an existing one", () => {
  const full = Array.from({ length: MAX_EFFECTS }, (_, i) => fx(`e${i}`, "overcut.vignette"));
  assert.equal(applyLookOps(clip(full), looks[0]!, looks, 1, "n"), null);
  assert.ok(applyLookOps(clip([fx("l", "overcut.look-noir"), ...full.slice(1)]), looks[1]!, looks, 1, "n"));
});

test("strength is clamped to 0..1 and an unreadable value reads as full", () => {
  assert.equal(strengthOf(fx("a", "x", 7)), 1);
  assert.equal(strengthOf(fx("a", "x", -3)), 0);
  assert.equal(strengthOf({ id: "a", effect: "x", version: "1", values: [] }), 1);
  const op = lookStrengthOp({ id: "c1" }, fx("a", "x") as never, 2) as unknown as { to: { value: number }; value: number };
  assert.equal(op.to.value, 1);
  assert.equal(op.value, 0);
});

test("removing the look removes only the look; no look, no ops", () => {
  assert.equal(removeLookOps(clip([fx("a", "overcut.vignette")]), looks).length, 0);
  assert.equal(removeLookOps(clip([fx("a", "overcut.look-noir")]), looks).length, 1);
});

test("colour tools on a clip come in stack order; my looks are the presets tagged look", () => {
  const c = clip([fx("a", "overcut.vignette"), fx("b", "overcut.colour-exposure")]);
  assert.deepEqual(colourOnClip(c, colourTools(catalog)).map((x) => x.effect.id), ["b"]);
  const presets = [{ id: "1", name: "A", effects: [] }, { id: "2", name: "B", tag: LOOK_TAG, effects: [] }];
  assert.deepEqual(myLooks(presets).map((p) => p.id), ["2"]);
});

test("a saved look at strength 0 is neutral, at 1 as saved, and in between halfway", () => {
  const tool: EffectManifest = {
    ...m("overcut.colour-exposure", "colour"),
    params: [
      { id: "stops", name: "Stops", type: "float", default: 0, min: -3, max: 3, step: 0.01, ui: {} },
      { id: "tint", name: "Tint", type: "colour", default: "#ffffff", ui: {} },
      { id: "on", name: "On", type: "bool", default: false, ui: {} },
    ],
  };
  const look = m("overcut.look-noir", "look");
  const cat = [tool, look];
  const preset = { id: "p", name: "Mine", tag: LOOK_TAG, effects: [
    { effect: tool.id, version: "1.0.0", values: [{ value: 2, keys: [{ t: 0, v: 2 }, { t: 10, v: -2 }] }, { value: 0 }, { value: 0 }, { value: 0 }, { value: 1 }, { value: 1 }] },
    { effect: look.id, version: "1.0.0", values: [{ value: 0.8 }] },
  ] };
  const half = scaledPreset(preset, 0.5, cat).effects;
  assert.equal(half[0]!.values![0]!.value, 1);
  assert.deepEqual(half[0]!.values![0]!.keys!.map((k) => k.v), [1, -1]); // keyframes scale too
  assert.deepEqual(half[0]!.values!.slice(1, 5).map((v) => v.value), [0.5, 0.5, 0.5, 1]); // colour fades toward white, alpha stays
  assert.equal(half[0]!.values![5]!.value, 1); // a switch is kept
  assert.equal(half[1]!.values![0]!.value, 0.4); // a look's own strength scales
  assert.equal(scaledPreset(preset, 0, cat).effects[0]!.values![0]!.value, 0);
  assert.equal(scaledPreset(preset, 0, cat).effects[1]!.values![0]!.value, 0);
  assert.deepEqual(scaledPreset(preset, 1, cat).effects, preset.effects);
  // an effect missing from the catalogue is kept as saved
  assert.deepEqual(scaledPreset(preset, 0.5, [look]).effects[0], preset.effects[0]);
});

test("applying a saved look replaces the whole stack with the scaled effects", () => {
  const look = m("overcut.look-noir", "look");
  const preset = { id: "p", name: "Mine", effects: [{ effect: look.id, version: "1.0.0", values: [{ value: 1 }] }] };
  let n = 0;
  const ops = savedLookOps(clip([fx("old", "overcut.vignette")]), preset, 0.25, [look], () => `n${++n}`);
  assert.deepEqual(ops.map((o) => o.op), ["remove_effect", "add_effect"]);
  assert.equal((ops[1] as unknown as { effect: { values: { value: number }[] } }).effect.values[0]!.value, 0.25);
});

test("a look on all clips (M5A-2): each clip's own look is replaced, a full stack is skipped", () => {
  const full = Array.from({ length: MAX_EFFECTS }, (_, i) => fx(`f${i}`, "overcut.vignette"));
  const clips = [{ id: "c1", effects: [fx("a", "overcut.look-sepia")] }, { id: "c2", effects: [] }, { id: "c3", effects: full }] as unknown as Clip[];
  let n = 0;
  const ops = lookToClipsOps(clips, looks[0]!, looks, 0.6, () => `n${++n}`);
  assert.deepEqual(ops.map((o) => o.op), ["remove_effect", "add_effect", "add_effect"], "c1 swaps its look, c2 gains one, c3 has no room");
  assert.deepEqual(ops.filter((o) => o.op === "add_effect").map((o) => (o as { clip: string }).clip), ["c1", "c2"]);
});
