import assert from "node:assert/strict";
import { test } from "node:test";
import { fixtureProject } from "../../apps/web/src/timeline/fixture";
import { flagsOf, indicesOf } from "../../apps/web/src/timeline/edit";
import { applySelect, longPress, pointerDown, pointerUp, type Ctx, type PEvent } from "../../apps/web/src/timeline/interact";
import { buildScene } from "../../apps/web/src/timeline/scene";
import { gut, LANE, RULER, timeToX, type View } from "../../apps/web/src/timeline/view";

const sc = buildScene(fixtureProject({ tracks: 1, clipsPerTrack: 4 }));
const view: View = { pps: 50, scrollX: 0, scrollY: 0, width: 1200, height: 300 } as View;
const at = (i: number): PEvent => ({ x: timeToX(view, (sc.start[i]! + sc.end[i]!) / 2), y: RULER + LANE * sc.clipTrack[i]! + LANE / 2, kind: "touch", shift: false, additive: false });
const empty: PEvent = { x: timeToX(view, sc.end[3]! + 5), y: RULER + LANE / 2, kind: "touch", shift: false, additive: false };
const ctx = (sel: Set<string>, multi: boolean): Ctx => ({ scene: sc, view, selected: sel, selFlags: flagsOf(sc, indicesOf(sc, sel)), multi });
const tap = (sel: Set<string>, e: PEvent, multi = true): Set<string> => {
  const c = ctx(sel, multi);
  const d = pointerDown(c, e);
  let s = d.fx.select ? applySelect(sel, d.fx.select, sc) : sel;
  const u = pointerUp({ ...c, selected: s, selFlags: flagsOf(sc, indicesOf(sc, s)) }, d.g, e);
  if (u.fx.select) s = applySelect(s, u.fx.select, sc);
  return s;
};

test("W5-3: with Select several on, taps add and remove clips; a tap on empty space keeps the selection", () => {
  assert.ok(gut(view) > 0);
  let sel = new Set<string>();
  for (const i of [0, 1, 2]) sel = tap(sel, at(i));
  assert.deepEqual([...sel].sort(), [sc.id[0], sc.id[1], sc.id[2]].sort(), "three taps, three clips");
  sel = tap(sel, at(1));
  assert.deepEqual([...sel].sort(), [sc.id[0], sc.id[2]].sort(), "a second tap takes it out");
  sel = tap(sel, empty);
  assert.equal(sel.size, 2, "empty space does not clear");
  // Off: a tap selects only that clip, as before.
  assert.deepEqual([...tap(sel, at(3), false)], [sc.id[3]]);
});

test("W5-3: in Select several a drag still scrolls and a long press lifts the whole selection", () => {
  const sel = new Set([sc.id[0]!, sc.id[2]!]);
  const c = ctx(sel, true);
  const d = pointerDown(c, at(2));
  assert.equal(d.g.k === "press" && d.g.then, "pan");
  const lp = longPress(c, d.g)!;
  assert.equal(lp.g.k === "press" && lp.g.then, "move");
  assert.equal(lp.fx.select, undefined, "the selection is kept");
});
