import assert from "node:assert/strict";
import { test } from "node:test";
import type { Animated } from "../../packages/engine-client/src/model.generated";
import type { EffectManifest } from "../../packages/engine-client/src/types";
import { applyPresetOps, defaultValues, editedValue, keyAt, newEffect, presetOf, replaceWithPresetOps, slotsOf, toggledKey, valueAt, withKey, withoutKey } from "../../apps/web/src/effects/effectsModel";
import { MAX_PRESETS, PRESETS_KEY, loadPresets, savePresets, withPreset, withoutPreset } from "../../apps/web/src/effects/presets";

const manifest: EffectManifest = {
  format: 1, id: "overcut.vignette", version: "1.0.0", kind: "effect", name: "Vignette", category: "light",
  params: [
    { id: "amount", name: "Amount", type: "float", default: 0.6, min: 0, max: 1, step: 0.01, ui: {} },
    { id: "colour", name: "Colour", type: "colour", default: "#ff8000", ui: {} },
    { id: "centre", name: "Centre", type: "point", default: [0.25, 0.75], ui: {} },
    { id: "on", name: "On", type: "bool", default: true, ui: {} },
    { id: "mode", name: "Mode", type: "choice", default: "b", options: [{ id: "a", name: "A" }, { id: "b", name: "B" }], ui: {} },
  ],
};

test("defaults flatten in manifest order: colour 4 numbers, point 2, the rest 1", () => {
  const v = defaultValues(manifest);
  assert.deepEqual(slotsOf(manifest), [0, 1, 5, 7, 8]);
  assert.equal(v.length, 9);
  assert.equal(v[0], 0.6);
  assert.deepEqual(v.slice(1, 5).map((n) => Math.round(n * 255)), [255, 128, 0, 255]);
  assert.deepEqual(v.slice(5), [0.25, 0.75, 1, 1]);
});

test("a new effect is the manifest's id and version with plain values", () => {
  const e = newEffect(manifest, "e1");
  assert.equal(e.effect, "overcut.vignette");
  assert.equal(e.version, "1.0.0");
  assert.equal(e.values?.length, 9);
  assert.ok(e.values?.every((v) => !v.keys));
});

test("keys: add in order, replace at the same time, remove keeps the value, typing on an animated value writes a key at the playhead", () => {
  let a: Animated = { value: 0.2 };
  a = withKey(a, 100, 1);
  a = withKey(a, 0, 0);
  a = withKey(a, 100, 0.8);
  assert.deepEqual(a.keys?.map((k) => [k.t, k.v]), [[0, 0], [100, 0.8]]);
  assert.equal(valueAt(a, 50), 0.4);
  assert.equal(valueAt(a, 500), 0.8);
  assert.equal(keyAt(a, 102, 3)?.t, 100);
  assert.equal(keyAt(a, 110, 3), undefined);
  // the diamond adds a key holding what the line showed there, and removes it again
  const on = toggledKey(a, 50, 1);
  assert.deepEqual(on.keys?.map((k) => [k.t, k.v]), [[0, 0], [50, 0.4], [100, 0.8]]);
  assert.deepEqual(toggledKey(on, 50, 1).keys?.map((k) => k.t), [0, 100]);
  // typing: a plain value just changes; an animated one gets a key where the playhead is (or moves the key under it)
  assert.deepEqual(editedValue({ value: 1 }, 2, 10, 1), { value: 2 });
  assert.deepEqual(editedValue(a, 0.5, 100, 1).keys?.map((k) => [k.t, k.v]), [[0, 0], [100, 0.5]]);
  assert.deepEqual(editedValue(a, 0.5, 30, 1).keys?.map((k) => k.t), [0, 30, 100]);
  // the last key going away leaves the number where it was
  const one = withKey({ value: 0 }, 10, 0.7);
  assert.deepEqual(withoutKey(one, 10), { value: 0.7 });
});

test("a preset keeps the stack without ids and brings fresh ids back; replacing removes what was there", () => {
  const clip = { id: "c1", effects: [newEffect(manifest, "e1"), { ...newEffect(manifest, "e2"), effect: "overcut.rgb-split", enabled: false }] };
  const p = presetOf(clip, "p1", "  My look ");
  assert.equal(p.name, "My look");
  assert.equal(p.effects.length, 2);
  assert.ok(p.effects.every((e) => !("id" in e)));
  let n = 0;
  const ops = applyPresetOps({ id: "c2", effects: [] }, p, () => `n${++n}`);
  assert.deepEqual(ops.map((o) => o.op), ["add_effect", "add_effect"]);
  assert.equal((ops[0] as { effect: { id: string } }).effect.id, "n1");
  assert.equal((ops[1] as { effect: { enabled?: boolean } }).effect.enabled, false);
  // the preset is a copy: editing the clip afterwards does not change it
  (clip.effects[0]!.values![0] as Animated).value = 0;
  assert.equal(p.effects[0]!.values![0]!.value, 0.6);
  const replaced = replaceWithPresetOps(clip, p, () => `m${++n}`);
  assert.deepEqual(replaced.map((o) => o.op), ["remove_effect", "remove_effect", "add_effect", "add_effect"]);
  // the stack limit holds
  const full = { id: "c3", effects: Array.from({ length: 31 }, (_, i) => newEffect(manifest, `f${i}`)) };
  assert.equal(applyPresetOps(full, p, () => "x").length, 1);
});

test("presets persist as versioned JSON and a damaged store reads as empty", () => {
  const mem = new Map<string, string>();
  const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
  assert.deepEqual(loadPresets(store), []);
  const p = presetOf({ effects: [newEffect(manifest, "e1")] }, "p1", "One");
  assert.ok(savePresets(withPreset([], p)!, store));
  assert.deepEqual(loadPresets(store), [p]);
  // the same id replaces, another id adds, delete removes
  assert.equal(withPreset([p], { ...p, name: "Two" })!.length, 1);
  assert.equal(withPreset([p], { ...p, id: "p2" })!.length, 2);
  assert.deepEqual(withoutPreset([p], "p1"), []);
  assert.equal(withPreset(Array.from({ length: MAX_PRESETS }, (_, i) => ({ ...p, id: `q${i}` })), p), null);
  mem.set(PRESETS_KEY, "{not json");
  assert.deepEqual(loadPresets(store), []);
  mem.set(PRESETS_KEY, JSON.stringify({ v: 2, presets: [p] }));
  assert.deepEqual(loadPresets(store), [], "a newer format is not guessed at");
  mem.set(PRESETS_KEY, JSON.stringify({ v: 1, presets: [p, { id: 3 }, null] }));
  assert.deepEqual(loadPresets(store), [p], "bad entries are dropped, good ones kept");
  assert.equal(savePresets([p], { getItem: () => null, setItem: () => { throw new Error("full"); } }), false);
});
