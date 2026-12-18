import assert from "node:assert/strict";
import { test } from "node:test";
import { flagsOf } from "../../apps/web/src/timeline/edit";
import { fixtureProject } from "../../apps/web/src/timeline/fixture";
import { longPress, pointerDown, pointerMove, pointerUp, type Ctx, type Gesture, type PEvent } from "../../apps/web/src/timeline/interact";
import { buildScene } from "../../apps/web/src/timeline/scene";
import { slotAt, slotLayout } from "../../apps/web/src/timeline/touch";
import { LANE, RULER, timeToX, type View } from "../../apps/web/src/timeline/view";

const scene = buildScene(fixtureProject({ tracks: 2, clipsPerTrack: 6 }));
const view: View = { pps: 24, scrollX: 0, scrollY: 0, width: 360, height: 400, gutter: 44, compact: true };
const touch = (x: number, y: number): PEvent => ({ x, y, kind: "touch", shift: false, additive: false });
const ctx = (sel: number[]): Ctx => ({ scene, view, selected: new Set(sel.map((i) => scene.id[i]!)), selFlags: flagsOf(scene, sel), playhead: null });
const row = RULER + LANE / 2;

test("slot layout: equal slots across the clip area, finger position picks the slot, clamped", () => {
  const s = slotLayout(view, 6);
  assert.equal(s.n, 6);
  assert.ok(s.x0 >= 44 && s.x0 + s.w * 6 <= view.width, "all six fit on a 360 px phone");
  assert.equal(slotAt(s, 0), 0);
  assert.equal(slotAt(s, s.x0 + s.w * 2.5), 2);
  assert.equal(slotAt(s, 9999), 5);
  assert.ok(slotLayout(view, 2).w <= 96, "a short project does not get huge slots");
});

test("long press + drag on a main-track clip collapses to the reorder strip; dropping on another slot is ONE reorder op", () => {
  const c = ctx([]);
  const x1 = timeToX(view, (scene.start[1]! + scene.end[1]!) / 2);
  const down = pointerDown(c, touch(x1, row));
  const lp = longPress(c, down.g)!;
  const lifted = { ...c, selected: new Set([scene.id[1]!]), selFlags: flagsOf(scene, [1]) };
  const s = slotLayout(view, 6);
  // lane AJ: the slot under the finger decides once the finger has been 56 px from where it went down (a shorter push right opens space)
  const away = pointerMove(lifted, lp.g, touch(x1 + 60, row));
  const r = pointerMove(lifted, away.g, touch(s.x0 + s.w * 3.5, row));
  assert.equal(r.g.k, "reorder");
  if (r.g.k !== "reorder") return;
  assert.equal(r.g.from, 1);
  assert.equal(r.g.to, 3);
  assert.equal(r.g.count, 6);
  const up = pointerUp(lifted, r.g, touch(s.x0 + s.w * 3.5, row));
  assert.deepEqual(up.fx.ops, [{ op: "reorder", clips: [scene.id[1]], n: 2, links: true }], "one linked reorder over two neighbours = one undo step");
});

test("dropping on its own slot does nothing; a plain (mouse) drag never collapses", () => {
  const lifted = ctx([2]);
  const down = pointerDown(ctx([]), touch(timeToX(view, (scene.start[2]! + scene.end[2]!) / 2), row));
  const lp = longPress(ctx([]), down.g)!;
  const s = slotLayout(view, 6);
  const r = pointerMove(lifted, lp.g, touch(s.x0 + s.w * 2.5, row));
  assert.equal(r.g.k, "reorder");
  assert.deepEqual(pointerUp(lifted, r.g, touch(s.x0 + s.w * 2.5, row)).fx.ops ?? [], []);
  const mouse = pointerDown(ctx([2]), { x: timeToX(view, scene.start[2]! + 0.5), y: row, kind: "mouse", shift: false, additive: false });
  const m = pointerMove(ctx([2]), mouse.g, { x: timeToX(view, scene.start[2]! + 2), y: row, kind: "mouse", shift: false, additive: false });
  assert.equal(m.g.k, "move");
});

test("FU-1: with many clips the strip keeps 44 px slots, scrolls under the finger, and a drop on a far slot picks it", async () => {
  const { scrollStrip } = await import("../../apps/web/src/timeline/interact");
  const many = slotLayout(view, 20);
  assert.equal(many.w, 44, "never narrower than a finger");
  assert.ok(many.max > 0, "the strip is wider than the screen");
  assert.equal(slotLayout(view, 20, 99999).x0, slotLayout(view, 20, many.max).x0, "the scroll is clamped");
  assert.equal(slotAt(slotLayout(view, 20, many.max), view.width - 1), 19, "scrolled to the end, the last slot is under the right edge");
  const g: Gesture = { k: "reorder", sel: [1], lead: 1, from: 1, to: 1, count: 20, x: 350, y: 0 };
  const g2 = scrollStrip(g, 120, view);
  assert.equal(g2.k === "reorder" && g2.off, 120);
  const g3 = scrollStrip(g2, 99999, view);
  assert.equal(g3.k === "reorder" && g3.off, many.max, "clamped to the end");
  assert.equal(scrollStrip(g, -50, view).k === "reorder" && (scrollStrip(g, -50, view) as { off: number }).off, 0, "never before the first slot");
});
