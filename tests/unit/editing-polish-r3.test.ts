import assert from "node:assert/strict";
import { test } from "node:test";
import type { EffectManifest, Project } from "@app/engine-client";
import { QUICK_TOOLS, groupedLooks, isQuickTool, lookGroup, quickOp, quickPos } from "../../apps/web/src/colour/colourModel";
import { withoutEffects } from "../../apps/web/src/colour/compare";

// Editing polish round 3, EP-16: Adjust sliders, look groups and the before/after copy of the project.
const manifest = (id: string, params = 2): EffectManifest => ({
  format: 1, id, version: "1.0.0", kind: "effect", name: id, category: "colour", description: "",
  params: Array.from({ length: params }, (_, i) => ({ id: `p${i}`, name: `p${i}`, type: "float", default: i === 1 ? 1 : 0, min: -4, max: 4, step: 0.01 })),
} as unknown as EffectManifest);

test("EP-16: an Adjust slider sets the tool's first value, or adds the tool with it; its position is clamped to the span", () => {
  assert.equal(QUICK_TOOLS.length, 4);
  assert.ok(isQuickTool("overcut.colour-temperature"));
  assert.ok(!isQuickTool("overcut.curves"));
  assert.equal(quickPos(0, 1.5), 0);
  assert.equal(quickPos(0.75, 1.5), 50);
  assert.equal(quickPos(4, 1.5), 100); // a value set past the slider's reach (under More) pins it at the end
  assert.equal(quickPos(-0.4, 1), -40);
  const m = manifest("overcut.colour-exposure");
  const add = quickOp({ id: "c1" }, m, null, 40, 1.5, "e1") as { op: string; clip: string; effect: { id: string; values: { value: number }[] } };
  assert.equal(add.op, "add_effect");
  assert.equal(add.effect.id, "e1");
  assert.deepEqual(add.effect.values.map((v) => v.value), [0.6, 1]); // first value from the slider, the rest at their defaults
  const set = quickOp({ id: "c1" }, m, { id: "e1" }, -150, 1.5, "unused") as { op: string; effect: string; value: number; to: { value: number } };
  assert.deepEqual([set.op, set.effect, set.value, set.to.value], ["set_effect_value", "e1", 0, -1.5]);
});

test("EP-16: looks are grouped Warm, Cool, Black & white, Film, Bright; a group chip keeps one group", () => {
  const ids = ["overcut.look-autumn", "overcut.look-noir", "overcut.look-cool-night", "overcut.look-warm-film", "overcut.look-vivid-pop", "overcut.look-new-one"];
  const looks = ids.map((id) => manifest(id, 1));
  assert.deepEqual(groupedLooks(looks).map((m) => m.id), ["overcut.look-autumn", "overcut.look-warm-film", "overcut.look-cool-night", "overcut.look-noir", "overcut.look-new-one", "overcut.look-vivid-pop"]);
  assert.deepEqual(groupedLooks(looks, "warm").map((m) => m.id), ["overcut.look-autumn", "overcut.look-warm-film"]);
  assert.equal(lookGroup("overcut.look-new-one"), "film");
});

test("EP-16: Compare shows the clip without its effects; the rest of the project keeps its objects", () => {
  const a = { id: "a", effects: [{ id: "x", effect: "overcut.look-noir", version: "1", values: [] }] };
  const b = { id: "b", effects: [{ id: "y", effect: "overcut.look-noir", version: "1", values: [] }] };
  const other = { id: "v2", kind: "video", clips: [b] };
  const p = { sequences: [{ id: "s", tracks: [{ id: "v1", kind: "video", clips: [a] }, other] }] } as unknown as Project;
  const q = withoutEffects(p, "a");
  const tracks = q.sequences[0]!.tracks as unknown as { clips: { id: string; effects?: unknown[] }[] }[];
  assert.equal(tracks[0]!.clips[0]!.effects, undefined);
  assert.equal(tracks[1], other); // untouched track: same object, so its cached JSON is reused
  assert.equal(a.effects.length, 1); // the project itself is not changed
  assert.equal(withoutEffects(p, "nope"), p);
});
