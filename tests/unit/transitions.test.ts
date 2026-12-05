/** Transition picker model (M4 T1-05): easing fixed points, filtering, flat value defaults and edits. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { EffectManifest } from "@app/engine-client";
import en from "../../apps/web/src/i18n/en";
import { EASINGS, categoriesOf, defaultValues, ease, filterTransitions, sliceOf, transitionsOf, withParam } from "../../apps/web/src/transitions/model";

const m = (id: string, category: string, params: EffectManifest["params"] = [], kind: "effect" | "transition" = "transition"): EffectManifest =>
  ({ format: 1, id: `overcut.${id}`, version: "1.0.0", kind, name: id.toUpperCase(), category, description: `${id} thing`, params });
const P = (p: Partial<EffectManifest["params"][number]> & { id: string; type: EffectManifest["params"][number]["type"] }): EffectManifest["params"][number] => ({ name: p.id, default: 0, ui: {}, ...p });
const fancy = m("fancy", "shape", [
  P({ id: "c", type: "colour", default: "#ff8000" }),
  P({ id: "a", type: "float", default: 0.25, min: 0, max: 1 }),
  P({ id: "p", type: "point", default: [0.2, 0.8] }),
  P({ id: "d", type: "choice", default: "b", options: [{ id: "a", name: "A" }, { id: "b", name: "B" }] }),
  P({ id: "t", type: "bool", default: true }),
]);

test("every easing starts at 0 and ends at 1 and never decreases", () => {
  for (const e of EASINGS) {
    assert.equal(ease(e, 0), 0);
    assert.equal(ease(e, 1), 1);
    let last = 0;
    for (let i = 0; i <= 100; i++) { const v = ease(e, i / 100); assert.ok(v >= last - 1e-12, e); last = v; }
    assert.equal(ease(e, -3), 0);
    assert.equal(ease(e, 7), 1);
  }
});

test("only transitions are listed, categories keep pack order, filters match name, category and description", () => {
  const all = [m("cut", "basic"), m("blur", "light", [], "effect"), m("wipe", "wipe"), m("fade", "basic")];
  const t = transitionsOf(all);
  assert.deepEqual(t.map((x) => x.id), ["overcut.cut", "overcut.wipe", "overcut.fade"]);
  assert.deepEqual(categoriesOf(t), ["basic", "wipe"]);
  assert.deepEqual(filterTransitions(t, "basic", "").map((x) => x.id), ["overcut.cut", "overcut.fade"]);
  assert.deepEqual(filterTransitions(t, null, " WIPE ").map((x) => x.id), ["overcut.wipe"]);
  assert.deepEqual(filterTransitions(t, "wipe", "fade"), []);
});

test("defaults flatten like the engine does and edits replace one parameter", () => {
  const d = defaultValues(fancy);
  assert.deepEqual(d.map((x) => Math.round(x * 1000) / 1000), [1, 0.502, 0, 1, 0.25, 0.2, 0.8, 1, 1]);
  assert.deepEqual(sliceOf(fancy, d, 2), [0.2, 0.8]);
  assert.deepEqual(sliceOf(fancy, [], 1), [0.25]); // a short list reads as defaults
  const e = withParam(fancy, d, 2, [0.5, 0.5]);
  assert.deepEqual(e.slice(5, 7), [0.5, 0.5]);
  assert.equal(e.length, d.length);
  assert.equal(d[5], 0.2, "the input is not mutated");
});

test("the picker's strings exist", () => {
  const tr = en as Record<string, string>;
  for (const c of ["all", "basic", "slide", "wipe", "zoom", "glitch", "shape"]) assert.ok(tr[`transitions.cat.${c}`], c);
  for (const e of EASINGS) assert.ok(tr[`transitions.ease.${e}`], e);
});
