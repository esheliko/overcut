import assert from "node:assert/strict";
import { test } from "node:test";
import { flagsOf } from "../../apps/web/src/timeline/edit";
import { fixtureProject } from "../../apps/web/src/timeline/fixture";
import { PEN_SLOP, TOUCH_SLOP, longPress, pointerDown, pointerMove, type Ctx, type PEvent, type PointerKind } from "../../apps/web/src/timeline/interact";
import { buildScene } from "../../apps/web/src/timeline/scene";
import { CUE, CUE_INSET, PALM_PX, PEN_GRACE_MS, cueAt, cueScroll, isPalm, newPalm, notePen, trimCues } from "../../apps/web/src/timeline/touch";
import { LANE, RULER, timeToX, type View } from "../../apps/web/src/timeline/view";

const scene = buildScene(fixtureProject({ tracks: 2, clipsPerTrack: 6 }));
const view: View = { pps: 40, scrollX: 0, scrollY: 0, width: 900, height: 400 };
const ev = (x: number, y: number, kind: PointerKind): PEvent => ({ x, y, kind, shift: false, additive: false });
const ctx = (sel: number[], v: View = view): Ctx => ({ scene, view: v, selected: new Set(sel.map((i) => scene.id[i]!)), selFlags: flagsOf(scene, sel), playhead: null });
const row = RULER + LANE / 2;

test("palm filter: touches are ignored while the pen is down or was near within 500 ms, and when the contact is palm-sized", () => {
  const s = newPalm();
  const finger = { pointerType: "touch", width: 14, height: 14 };
  assert.equal(isPalm(s, finger, 1000), false, "no pen yet: a finger works (pinch and pan stay)");
  assert.equal(isPalm(s, { pointerType: "touch", width: PALM_PX, height: 20 }, 1000), true, "a big contact is a palm");
  assert.equal(isPalm(s, { pointerType: "touch", width: 1, height: 1 }, 1000), false, "unknown size (1) is a finger");
  notePen(s, 2000, 1);
  assert.equal(isPalm(s, finger, 2100), true, "pen down");
  notePen(s, 2300, -1);
  assert.equal(isPalm(s, finger, 2300 + PEN_GRACE_MS), true, "just lifted: still within the grace");
  assert.equal(isPalm(s, finger, 2300 + PEN_GRACE_MS + 1), false, "grace over: fingers work again");
  notePen(s, 5000); // hover only
  assert.equal(isPalm(s, finger, 5400), true, "hovering pen counts");
  assert.equal(isPalm(s, { pointerType: "pen", width: 90, height: 90 }, 5400), false, "a pen is never a palm");
  assert.equal(isPalm(s, { pointerType: "mouse", width: 90, height: 90 }, 9999), false);
});

test("pen: a drag on a clip edge trims at once (no long press), with less slop than touch; a touch only pans", () => {
  const sel = 1, x = timeToX(view, scene.end[sel]!) - 3; // 3 px inside the end of a selected clip
  const pen = pointerDown(ctx([sel]), ev(x, row, "pen"));
  assert.equal(pen.g.k, "trim");
  const touchDown = pointerDown(ctx([sel]), ev(timeToX(view, scene.start[sel]! + (scene.end[sel]! - scene.start[sel]!) / 2), row, "touch"));
  assert.equal(touchDown.g.k, "press", "a finger on a body waits (pan, or long press to lift)");
  const penBody = pointerDown(ctx([]), ev(timeToX(view, scene.start[2]! + 1), row, "pen"));
  assert.equal(penBody.g.k === "press" ? penBody.g.then : "", "move", "a pen drag on a body moves it, no long press needed");
  assert.equal(longPress(ctx([]), penBody.g)?.g.k === "press" && (longPress(ctx([]), penBody.g)!.g as { lifted?: boolean }).lifted === true, false, "a pen press is never lifted by a hold");
  assert.ok(PEN_SLOP < TOUCH_SLOP);
  const small = pointerMove(ctx([2]), penBody.g, ev(penBody.g.k === "press" ? penBody.g.sx + PEN_SLOP + 1 : 0, row, "pen"));
  assert.equal(small.g.k, "move", "a pen starts a drag after a few px");
  const tinyTouch = pointerMove(ctx([]), pointerDown(ctx([]), ev(timeToX(view, scene.start[2]! + 1), row, "touch")).g, ev(timeToX(view, scene.start[2]! + 1) + PEN_SLOP + 1, row, "touch"));
  assert.equal(tinyTouch.g.k, "press", "the same travel does not start a touch drag");
});

test("trim cue: a selected clip whose end is off screen gets a 44 px button at the right edge; tapping scrolls the edge into reach", () => {
  const v: View = { pps: 40, scrollX: 0, scrollY: 0, width: 360, height: 400, gutter: 44, compact: true };
  const last = 5, far = timeToX(v, scene.end[last]!) > v.width ? last : -1;
  assert.equal(far, last, "fixture's last clip ends beyond a 360 px canvas");
  const cues = trimCues(scene, v, flagsOf(scene, [last]));
  const right = cues.find((c) => c.side === "right");
  assert.ok(right, "right cue");
  assert.ok(cueAt(cues, v, v.width - 5, right!.y + 5), "inside the button");
  assert.equal(cueAt(cues, v, 100, right!.y + 5), null, "elsewhere is the timeline");
  assert.ok(CUE >= 44);
  const after = { ...v, scrollX: cueScroll(v, right!) };
  const edgeX = timeToX(after, right!.sec);
  assert.equal(Math.round(edgeX), v.width - CUE_INSET, "the edge now sits inside the screen, a thumb's width from the side");
  assert.equal(trimCues(scene, after, flagsOf(scene, [last])).some((c) => c.side === "right"), false, "no cue once the edge is in view");
  assert.deepEqual(trimCues(scene, v, flagsOf(scene, [])), [], "nothing selected: no cue");
});

test("B0-20: on touch the whole header column is ONE target at least 44 px wide (mute / solo live in its menu, 44 px rows), never a 22 px switch", async () => {
  const { headerPart } = await import("../../apps/web/src/timeline/header");
  const { GUTTER_COMPACT } = await import("../../apps/web/src/timeline/view");
  const v: View = { pps: 40, scrollX: 0, scrollY: 0, width: 360, height: 400, gutter: GUTTER_COMPACT, compact: true };
  assert.ok(GUTTER_COMPACT >= 44);
  for (const x of [1, 10, 22, 30, GUTTER_COMPACT - 1]) for (const y of [2, 20, 40, 58]) assert.equal(headerPart(v, x, y, 1, LANE), "name", `audio header at ${x},${y}`);
  const wide: View = { ...v, gutter: 172, compact: false };
  assert.ok(["mute", "solo", "lock", "hide", "name"].includes(headerPart(wide, 150, 30, 1, LANE)!), "the mouse header keeps its switches (desktop unchanged)");
});
