import assert from "node:assert/strict";
import { test } from "node:test";
import type { Animated, Project } from "../../packages/engine-client/src/model.generated";
import type { EffectManifest } from "../../packages/engine-client/src/types";
import { pictureClips, cutClips, effectToClipsOps, transitionToCutsOps, addToClipsOps, clearClipsOps, groupByCategory, pickerGroups, POPULAR_EFFECTS, presetToClipsOps, MAX_EFFECTS, applyPresetOps, choiceOfTransition, cutHandleTicks, touchingAfter, filterEffects, defaultValues, easingOfPicker, pickerEasingOf, touchingBefore, transitionOfChoice, editedValue, keyAt, newEffect, newEffectFromCatalogue, presetOf, replaceWithPresetOps, slotsOf, toggledKey, valueAt, withKey, withoutKey } from "../../apps/web/src/effects/effectsModel";
import { clipToOffer } from "../../apps/web/src/effects/effectsTool";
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

test("a lut parameter (format 2) takes no numbers: the slots of the others do not move", () => {
  const m: EffectManifest = {
    format: 2, id: "overcut.lut", version: "1.0.0", kind: "effect", name: "LUT", category: "colour",
    params: [{ id: "lut", name: "LUT", type: "lut", dims: 3, default: "identity", ui: {} }, { id: "strength", name: "Strength", type: "float", default: 1, min: 0, max: 1, ui: {} }],
  };
  assert.deepEqual(slotsOf(m), [0, 0]);
  assert.deepEqual(defaultValues(m), [1]);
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


const S = 705_600_000;
const proj = (prev: object = {}): Project => ({
  schema_version: 18, id: "p", name: "p",
  media: [{ id: "m", kind: "video", name: "m", uri: "m", duration: 10 * S }],
  sequences: [{ id: "s", name: "s", frame_rate: { num: 30, den: 1 }, resolution: { width: 1920, height: 1080 }, sample_rate: 48000, tracks: [{ id: "t", kind: "video", name: "V1", muted: false, locked: false, clips: [
    { id: "a", media: "m", start: 0, source_in: 2 * S, duration: S, speed: { num: 1, den: 1 }, ...prev },
    { id: "b", media: "m", start: S, source_in: 0, duration: S, speed: { num: 1, den: 1 } },
    { id: "c", media: "m", start: 3 * S, source_in: 0, duration: S, speed: { num: 1, den: 1 } },
  ] }] }],
}) as unknown as Project;

test("the footage a cut transition can use before the outgoing clip's edge frame is held (M4 UX-1)", () => {
  assert.equal(touchingBefore(proj(), { id: "b" })?.id, "a");
  assert.equal(touchingBefore(proj(), { id: "c" }), null, "a gap is not a cut");
  assert.equal(touchingBefore(proj(), { id: "a" }), null);
  assert.equal(cutHandleTicks(proj(), { id: "b" }), 7 * S, "10 s source, a reads 2..3 s: 7 s left");
  assert.equal(cutHandleTicks(proj({ reverse: true, source_in: -3 * S }), { id: "b" }), 2 * S, "reversed: reads 2..3 s backwards, 2 s left before it");
  assert.equal(cutHandleTicks(proj({ speed: { num: 2, den: 1 } }), { id: "b" }), 3 * S, "speed 2 reads 2 s of source: 6 s left, 3 s of timeline");
  assert.equal(cutHandleTicks(proj({ speed: { num: 0, den: 1 } }), { id: "b" }), Infinity, "a freeze frame can be held");
  assert.equal(cutHandleTicks(proj(), { id: "c" }), Infinity, "no cut: nothing to cap");
  assert.equal(touchingAfter(proj(), { id: "a" })?.id, "b", "a is the outgoing side of the cut at 1 s");
  assert.equal(touchingAfter(proj(), { id: "b" }), null, "a gap after b");
});

test("the picker's choice becomes a stored transition within the clip (no handle limit: the edge frame is held), and reads back", () => {
  const t = transitionOfChoice({ id: "overcut.wipe", version: "1.0.0", values: [45], duration: 2, easing: "ease-in-out" }, S);
  assert.equal(t.duration, S, "cut to the clip's length");
  assert.equal(transitionOfChoice({ id: "x", version: "1", values: [], duration: 3, easing: "linear" }, 9 * S).duration, 3 * S, "longer than any handle: kept (UX-1)");
  assert.deepEqual(t.values, [{ value: 45 }]);
  assert.deepEqual(choiceOfTransition(t), { id: "overcut.wipe", version: "1.0.0", values: [45], duration: 1, easing: "ease-in-out" });
  for (const e of ["linear", "ease-in", "ease-out", "ease-in-out"] as const) assert.equal(pickerEasingOf(easingOfPicker(e)), e);
});

test("the picker groups effects by category (looks last, transitions left out)", () => {
  const m = (id: string, category: string, kind = "effect") => ({ id, category, kind }) as { id: string; category: string; kind: string };
  const g = groupByCategory([m("a", "look"), m("b", "colour"), m("c", "light"), m("d", "colour"), m("t", "basic", "transition")]);
  assert.deepEqual(g.map((x) => x.category), ["colour", "light", "look"]);
  assert.deepEqual(g[0]!.items.map((x) => x.id), ["b", "d"]);
});

test("the catalogue opens on popular effects, then friendly categories first, each effect once", () => {
  const m = (id: string, category: string, name = id) => ({ id, category, kind: "effect", name, description: "" });
  const cat = [m("overcut.blur-radial", "blur"), m("overcut.blur-gaussian", "blur", "Gaussian blur"), m("overcut.chroma-key", "key"), m("overcut.look-noir", "look", "Noir"), m("overcut.look-sepia", "look")];
  const all = pickerGroups(cat, null, "");
  assert.deepEqual(all.map((g) => g.category), ["popular", "look", "blur", "key"]);
  assert.deepEqual(all[0]!.items.map((x) => x.id), ["overcut.look-noir", "overcut.blur-gaussian"]); // POPULAR_EFFECTS order
  const ids = all.flatMap((g) => g.items.map((x) => x.id));
  assert.equal(new Set(ids).size, ids.length); // no effect twice (its test id stays unique)
  assert.deepEqual(pickerGroups(cat, "popular", "").map((g) => g.category), ["popular"]);
  assert.deepEqual(pickerGroups(cat, "blur", "").flatMap((g) => g.items.map((x) => x.id)), ["overcut.blur-radial", "overcut.blur-gaussian"]); // a chip shows its whole category
  assert.deepEqual(pickerGroups(cat, null, "gaussian").map((g) => g.category), ["blur"]); // a search is not split into popular
  assert.ok(POPULAR_EFFECTS.length >= 8);
});

test("a multi-clip batch gives every clip its own instance, skips a full stack, and clears them all", () => {
  let n = 0;
  const next = () => `id${n++}`;
  const man = { id: "x.y", version: "1.0.0", kind: "effect", name: "Y", category: "light", description: "", params: [], bleed: 0 } as unknown as EffectManifest;
  const full = Array.from({ length: MAX_EFFECTS }, (_, i) => ({ id: `f${i}`, effect: "x.y", version: "1.0.0", values: [] }));
  const clips = [{ id: "c1", effects: [] }, { id: "c2" }, { id: "c3", effects: full }] as never[];
  const ops = addToClipsOps(clips, man, next);
  assert.equal(ops.length, 2);
  assert.notEqual((ops[0] as { effect: { id: string } }).effect.id, (ops[1] as { effect: { id: string } }).effect.id);
  const preset = { id: "p", name: "P", effects: [{ effect: "x.y", version: "1.0.0", values: [] }] };
  // UX-7: a preset REPLACES a clip's stack (the full clip loses its 32 effects and gets the one), it never piles up
  const applied = presetToClipsOps(clips, preset, next);
  assert.equal(applied.length, 1 + 1 + MAX_EFFECTS + 1);
  assert.equal(applied.filter((o) => o.op === "add_effect").length, 3);
  assert.equal(applied.filter((o) => o.op === "remove_effect").length, MAX_EFFECTS);
  assert.equal(clearClipsOps(clips).length, MAX_EFFECTS);
});

test("M4 UX-2: the effect search matches every word in the name, description or category (also its shown name); a category narrows it", () => {
  const cat = [
    { kind: "effect", category: "key", name: "Chroma key", description: "Removes a green or blue screen" },
    { kind: "effect", category: "blur", name: "Gaussian blur", description: "Soft blur" },
    { kind: "effect", category: "look", name: "Teal and orange", description: "" },
    { kind: "transition", category: "basic", name: "Dissolve", description: "Blur between" },
  ];
  const names = (q: string, c: string | null = null) => filterEffects(cat, c, q, (x) => (x === "blur" ? "Blur and sharpen" : x)).map((m) => m.name);
  assert.deepEqual(names("green"), ["Chroma key"], "description");
  assert.deepEqual(names("BLUR"), ["Gaussian blur"], "any case; transitions are not effects");
  assert.deepEqual(names("sharpen"), ["Gaussian blur"], "the category's shown name");
  assert.deepEqual(names("orange teal"), ["Teal and orange"], "any order");
  assert.deepEqual(names("", "look"), ["Teal and orange"]);
  assert.deepEqual(names("green", "look"), []);
  assert.equal(names("").length, 3);
});

test("M4 UX-2: an empty Effects tool offers the top clip under the playhead, else the first picture", () => {
  const p = {
    sequences: [{ tracks: [
      { kind: "video", clips: [{ id: "v1", start: 0, duration: 10 }, { id: "v2", start: 10, duration: 10 }] },
      { kind: "audio", clips: [{ id: "a1", start: 0, duration: 30 }] },
      { kind: "video", clips: [{ id: "top", start: 5, duration: 3 }] },
    ] }],
  } as unknown as Project;
  assert.deepEqual(clipToOffer(p, 6), { id: "top", at: "playhead" }, "the track drawn on top wins");
  assert.deepEqual(clipToOffer(p, 12), { id: "v2", at: "playhead" });
  assert.deepEqual(clipToOffer(p, 25), { id: "v1", at: "first" }, "past the end: the first picture");
  assert.equal(clipToOffer(null, 0), null);
});

test("apply to all (M5A-2, M5A-12): pictures only, the other clips get the effect and the cuts get the transition", () => {
  const p = proj();
  const seq = p.sequences[0]!;
  seq.tracks[0]!.clips.push({ id: "t", start: 0, duration: S, text: { content: "hi" } } as never, { id: "adj", start: 0, duration: S, adjustment: true } as never);
  assert.deepEqual(pictureClips(p).map((c) => c.id), ["a", "b", "c"], "titles and adjustment layers keep their own look");
  assert.deepEqual(cutClips(p).map((c) => c.id), ["b"], "only b starts at a cut (a has nothing before it, c follows a gap)");
  const e = { ...newEffect(manifest, "e1"), values: [{ value: 0.4 }] };
  let n = 0;
  const ops = effectToClipsOps(pictureClips(p), { id: "a", effect: e }, () => `n${++n}`);
  assert.deepEqual(ops.map((o) => (o as { clip: string }).clip), ["b", "c"], "not back onto the clip it came from");
  assert.deepEqual(ops.map((o) => (o as { effect: { id: string } }).effect.id), ["n1", "n2"], "each clip gets its own instance id");
  assert.equal((ops[0] as { effect: { values: { value: number }[] } }).effect.values[0]!.value, 0.4);
  const tr = transitionToCutsOps(p, { id: "overcut.dissolve", version: "1.0.0", values: [0.5], duration: 5, easing: "linear" });
  assert.equal(tr.length, 1);
  assert.deepEqual({ op: tr[0]!.op, clip: (tr[0] as { clip: string }).clip, duration: (tr[0] as { transition: { duration: number } }).transition.duration }, { op: "set_clip_transition", clip: "b", duration: S }, "kept within the clip it leads into");
});

test("a colour tool added from the catalogue starts at a visible setting; other effects keep their defaults (owner journeys 2026-12-13)", () => {
  const colour = { id: "overcut.colour-wheels", version: "1", name: "Colour wheels", kind: "effect", category: "colour", params: [
    { id: "shadows", type: "colour", default: "#ffffff" }, { id: "shadows_level", type: "float", default: 0, min: -1, max: 1 },
    { id: "mids", type: "colour", default: "#ffffff" }, { id: "mids_level", type: "float", default: 0, min: -1, max: 1 },
    { id: "other", type: "float", default: 0.5, min: 0, max: 1 },
  ] } as unknown as EffectManifest;
  const e = newEffectFromCatalogue(colour, "e1");
  assert.equal(e.values!.length, defaultValues(colour).length, "same flat layout as the defaults");
  assert.deepEqual(e.values!.slice(0, 5).map((v) => v.value), [0.4, 0.65, 1, 1, -0.05]);
  assert.deepEqual(e.values!.slice(5, 10).map((v) => v.value), [1, 0.78, 0.55, 1, 0.12], "M5F-14: the midtones move too");
  assert.deepEqual(e.values!.slice(10).map((v) => v.value), [0.5], "params without a starter keep their defaults");
  const plain = { id: "overcut.vignette", version: "1", name: "Vignette", kind: "effect", category: "stylize", params: [{ id: "amount", type: "float", default: 0.85, min: 0, max: 1 }] } as unknown as EffectManifest;
  assert.deepEqual(newEffectFromCatalogue(plain, "e2"), newEffect(plain, "e2"));
});

test("renamedPreset: trims and keeps 60 characters, ignores an empty name or an unknown id", async () => {
  const { renamedPreset } = await import("../../apps/web/src/effects/presets");
  const list = [{ id: "a", name: "One", effects: [] }, { id: "b", name: "Two", effects: [] }] as never;
  assert.deepEqual((renamedPreset(list, "a", "  Warm  ") as { name: string }[]).map((p) => p.name), ["Warm", "Two"]);
  assert.equal((renamedPreset(list, "a", "x".repeat(80)) as { name: string }[])[0]!.name.length, 60);
  assert.deepEqual(renamedPreset(list, "a", "   "), list);
  assert.deepEqual(renamedPreset(list, "zzz", "Q"), list);
});
