/** M5 lane AG (Eshel, APK 3): blank space on the timeline (`timeline/blank.ts`) and marking moments (Remove all markers, Beats on a music clip, the strip's Blank). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { newProject, type Op, type Project } from "@app/engine-client";
import { BLANK_SECONDS, blankColourOf, blankFileName, blankFillPlan, blankInsertPlan } from "../../apps/web/src/timeline/blank";
import { clearAllMarkerOps } from "../../apps/web/src/timeline/markers";
import { clipMenuItems } from "../../apps/web/src/timeline/clipMenu";
import { stripMore } from "../../apps/web/src/layout/toolStrip";
import { buildScene, TICKS_PER_SECOND as TICKS } from "../../apps/web/src/timeline/scene";
import { fixtureProject } from "../../apps/web/src/timeline/fixture";
import { blockedLater, GAP_HINT_PX, longPress, pointerDown, pointerMove, pointerUp, type Ctx, type PEvent } from "../../apps/web/src/timeline/interact";
import { flagsOf } from "../../apps/web/src/timeline/edit";
import { timeToX, RULER, LANE, type View } from "../../apps/web/src/timeline/view";

const sec = (s: number) => s * TICKS;
const id = (s: string) => s.padStart(32, "0");
const clip = (name: string, media: string, start: number, dur: number, link?: string) => ({ id: id(name), media, start: sec(start), source_in: 0, duration: sec(dur), ...(link ? { link } : {}) });

/** V1: pictures 0-5 and 5-10 (linked sound on A1); a title 4-6 on a text track; A2: a 30 s song. */
function project(lockMain = false): Project {
  const p = structuredClone(newProject("x"));
  p.media.push({ id: "mv", name: "clip.mp4", uri: "u", duration: sec(20) } as never, { id: "mu", name: "song.mp3", uri: "u", duration: sec(30) } as never);
  const [v, a] = p.sequences[0]!.tracks;
  if (lockMain) v!.locked = true;
  v!.clips.push(clip("v1", "mv", 0, 5, "L1"), clip("v2", "mv", 5, 5, "L2"));
  a!.clips.push(clip("a1", "mv", 0, 5, "L1"), clip("a2", "mv", 5, 5, "L2"));
  p.sequences[0]!.tracks.push({ ...structuredClone(a!), id: id("t3"), clips: [clip("m1", "mu", 0, 30)] });
  p.sequences[0]!.tracks.push({ ...structuredClone(v!), id: id("t4"), locked: false, clips: [{ ...clip("ti", "0", 7, 2), text: { text: "Hi" } } as never] });
  return p;
}

type C = { id: string; track: string; start: number; end: number; link?: string };
/** A stand-in for the engine's split / move / insert that refuses overlaps the way the engine does, so the op order is checked too. */
function play(p: Project, ops: Op[]): C[] {
  const cs: C[] = p.sequences[0]!.tracks.flatMap((t) => t.clips.map((c) => ({ id: c.id, track: t.id, start: c.start, end: c.start + c.duration, ...(c.link ? { link: c.link } : {}) })));
  const free = (c: C) => assert.ok(!cs.some((x) => x !== c && x.track === c.track && x.start < c.end && c.start < x.end), `${c.id} lands in a free place`);
  for (const o of ops) {
    if (o.op === "split") {
      const c = cs.find((x) => x.id === o.clip)!;
      assert.ok(o.at > c.start && o.at < c.end, "split inside the clip");
      cs.push({ id: o.new_id, track: c.track, start: o.at, end: c.end, ...(o.new_link ?? c.link ? { link: (o.new_link ?? c.link)! } : {}) });
      c.end = o.at;
    } else if (o.op === "move") {
      const c = cs.find((x) => x.id === o.clip)!, len = c.end - c.start;
      c.start = o.start; c.end = o.start + len; c.track = o.track;
      free(c);
    } else if (o.op === "insert_clip") {
      const c = { id: o.clip.id, track: o.track, start: o.clip.start, end: o.clip.start + o.clip.duration };
      cs.push(c);
      free(c);
    } else assert.fail(`unexpected op ${o.op}`);
  }
  return cs;
}
const span = (cs: C[], name: string) => { const c = cs.find((x) => x.id === id(name))!; return [c.start / TICKS, c.end / TICKS]; };
let n = 0;
const newId = () => id(`n${++n}`);
const LEN = sec(BLANK_SECONDS);

test("a blank in the middle of a clip splits it (and its sound) at the playhead; later clips, titles and sounds move on; the music stays", () => {
  const p = project(), sc = buildScene(p);
  const plan = blankInsertPlan(sc, sec(3), LEN, "mb", newId);
  assert.equal(plan.why, undefined);
  assert.equal(plan.at, sec(3));
  const cs = play(p, plan.ops);
  assert.deepEqual(span(cs, "v1"), [0, 3]);
  assert.deepEqual(span(cs, "a1"), [0, 3]);
  const blank = cs.find((c) => c.id === plan.clip)!;
  assert.deepEqual([blank.start / TICKS, blank.end / TICKS], [3, 5]);
  const v1b = cs.find((c) => c.start === sec(5) && c.track === p.sequences[0]!.tracks[0]!.id && c.id !== plan.clip)!;
  const a1b = cs.find((c) => c.start === sec(5) && c.track === p.sequences[0]!.tracks[1]!.id)!;
  assert.ok(v1b && a1b && v1b.link && v1b.link === a1b.link && v1b.link !== "L1", "the second halves keep a picture-and-sound pair of their own");
  assert.deepEqual([v1b.end, a1b.end].map((x) => x / TICKS), [7, 7]);
  assert.deepEqual(span(cs, "v2"), [7, 12]);
  assert.deepEqual(span(cs, "a2"), [7, 12]);
  assert.deepEqual(span(cs, "ti"), [9, 11], "a title after the point stays with its picture");
  assert.deepEqual(span(cs, "m1"), [0, 30], "the music plays on under the blank");
});

test("a blank at 0 goes before the first clip, one at a cut goes between, and one past the end follows the last clip", () => {
  const p = project(), sc = buildScene(p);
  let cs = play(p, blankInsertPlan(sc, 0, LEN, "mb", newId).ops);
  assert.deepEqual(span(cs, "v1"), [2, 7]);
  assert.deepEqual(span(cs, "a1"), [2, 7]);
  const cut = blankInsertPlan(sc, sec(5), LEN, "mb", newId);
  assert.ok(!cut.ops.some((o) => o.op === "split"), "at a cut nothing is split");
  cs = play(p, cut.ops);
  assert.deepEqual(span(cs, "v1"), [0, 5]);
  assert.deepEqual(span(cs, "v2"), [7, 12]);
  const end = blankInsertPlan(sc, sec(25), LEN, "mb", newId);
  assert.equal(end.at, sec(10), "past the end: right after the last picture, never leaving a gap");
  assert.deepEqual(end.ops.map((o) => o.op), ["insert_clip"]);
});

test("the playhead is put on a whole frame; a locked main track refuses and changes nothing", () => {
  const p = project(), sc = buildScene(p);
  const plan = blankInsertPlan(sc, sec(3) + 7, LEN, "mb", newId);
  assert.equal(plan.at % sc.frameTicks, 0);
  const locked = blankInsertPlan(buildScene(project(true)), sec(3), LEN, "mb", newId);
  assert.equal(locked.why, "locked");
  assert.deepEqual(locked.ops, []);
});

test("Fill with blank puts a blank exactly into a gap and moves nothing", () => {
  const p = project(), sc = buildScene(p);
  const plan = blankFillPlan(sc, { start: 10, end: 13.5 }, "mb", newId);
  assert.deepEqual(plan.ops.map((o) => o.op), ["insert_clip"]);
  const ins = plan.ops[0]!;
  assert.ok(ins.op === "insert_clip" && ins.clip.start === sec(10) && ins.clip.duration === sec(3.5));
});

test("Remove all markers is one batch (one undo step) over every marker, beats and chapters too", () => {
  const p = project();
  p.sequences[0]!.markers = [{ id: id("k1"), time: sec(1) }, { id: id("k2"), time: sec(2), kind: "beat" }, { id: id("k3"), time: sec(3), kind: "chapter" }] as never;
  const ops = clearAllMarkerOps(buildScene(p));
  assert.equal(ops.length, 1);
  const b = ops[0]!;
  assert.ok(b.op === "batch" && b.ops.length === 3 && b.ops.every((o) => o.op === "delete_marker"));
  assert.deepEqual(clearAllMarkerOps(buildScene(project())), []);
});

test("Blank space is first in the phone's More with nothing selected; a music clip's menu offers Detect beats", () => {
  assert.equal(stripMore({ count: 0, linked: false, overlay: false })[0]!.id, "blank");
  const base = { clips: 1, anyLinked: false, allLocked: false, still: false, sound: true, muted: false };
  assert.ok(clipMenuItems({ ...base, beats: true }).some((x) => x.id === "beats" && !x.disabled));
  assert.ok(!clipMenuItems(base).some((x) => x.id === "beats"));
});

test("blank colours: black is Blank.png, the others are named by colour, and only those names count as blanks", () => {
  assert.equal(blankFileName("black"), "Blank.png");
  assert.equal(blankFileName("blue"), "Blank blue.png");
  assert.equal(blankColourOf("Blank.png"), "black");
  assert.equal(blankColourOf("Blank pink.png"), "pink");
  for (const n of ["Blank teal.png", "blank.png", "Blank.jpg", "My Blank.png", undefined]) assert.equal(blankColourOf(n), null, String(n));
});

// ---- M5 lane AG follow-up: a findable way to leave space with Magnetic on ----

const fx = buildScene(fixtureProject({ tracks: 2, clipsPerTrack: 6 }));
const view: View = { pps: 40, scrollX: 0, scrollY: 0, width: 900, height: 400 };
const mouse = (x: number): PEvent => ({ x, y: RULER + LANE / 2, kind: "mouse", shift: false, additive: false });
const ctx = (sel: number[]): Ctx => ({ scene: fx, view, selected: new Set(sel.map((i) => fx.id[i]!)), selFlags: flagsOf(fx, sel), playhead: null, magnetic: true });
const drag = (i: number, px: number) => {
  const c = ctx([i]), x0 = timeToX(view, (fx.tStart[i]! + fx.tDur[i]! / 2) / TICKS);
  const d = pointerDown(c, mouse(x0));
  const m = pointerMove(c, d.g, mouse(x0 + px));
  return pointerUp(c, m.g, mouse(x0 + px));
};

test("a drag to the right that the next main-track clip holds back offers space before the clip; a drag that gets there, or jumps over, does not", () => {
  const room = (fx.tStart[2]! - (fx.tStart[1]! + fx.tDur[1]!)) / TICKS; // fixture: a gap after every clip
  const held = drag(1, room * view.pps + GAP_HINT_PX + 16);
  assert.equal(held.fx.gapHint, fx.id[1], "held back past the room: opens a gap before the dragged clip");
  assert.ok((held.fx.gapTicks ?? 0) > 0, "and says how much");
  assert.ok(held.fx.ops?.length, "it still moved as far as it could");
  assert.equal(drag(1, room * view.pps - 8).fx.gapHint, undefined, "within the room: a plain move");
  assert.equal(drag(1, -30).fx.gapHint, undefined, "to the left: no hint");
  const mid = (fx.tStart[2]! + fx.tDur[2]! / 2 - fx.tStart[1]! - fx.tDur[1]!) / TICKS;
  const hop = drag(1, (mid + 0.3) * view.pps);
  assert.equal(hop.fx.gapHint, undefined, "past the neighbour's middle it reorders (pros keep that)");
  assert.deepEqual(hop.fx.ops?.map((o) => o.op), ["reorder"]);
  assert.equal(drag(5, 300).fx.gapHint, undefined, "the last clip has room to the right: it just moves");
});

test("blockedLater ignores a selection with nothing on the main track", () => {
  const audio = fx.trackFirst[1]! + 1;
  const c = { ...ctx([audio]) };
  const g = { k: "move" as const, sx: 0, sel: [audio], room: { left: 0, right: 0 }, delta: 0, track: 1, from: 1, mv: null, to: null };
  assert.equal(blockedLater(c, g, mouse(200)), null);
});

test("Add space before / after: in the clip menu and the phone's clip More only when a main-track clip is selected", () => {
  const base = { clips: 1, anyLinked: false, allLocked: false, still: false, sound: true, muted: false };
  const ids = clipMenuItems({ ...base, space: true }).map((x) => x.id);
  assert.ok(ids.includes("spaceBefore") && ids.includes("spaceAfter"));
  assert.ok(!clipMenuItems(base).some((x) => x.id === "spaceBefore"));
  const more = stripMore({ count: 1, linked: true, overlay: false, sound: true, main: true }).map((x) => x.id);
  assert.ok(more.includes("spaceBefore") && more.includes("spaceAfter"));
  assert.ok(!stripMore({ count: 1, linked: false, overlay: false, sound: true, picture: false }).some((x) => x.id === "spaceBefore"));
});

test("Space before a clip that starts at a cut splits nothing: the clip and everything after move on by the blank's length", () => {
  const p = project(), sc = buildScene(p);
  const m = sc.trackFirst[0]! + 1; // the second main-track clip
  const plan = blankInsertPlan(sc, sc.tStart[m]!, BLANK_SECONDS * TICKS, "mb", newId);
  assert.ok(!plan.ops.some((o) => o.op === "split"));
  const ins = plan.ops.find((o) => o.op === "insert_clip");
  assert.ok(ins && ins.op === "insert_clip" && ins.clip.start === sc.tStart[m]);
});

test("touch: a short push right of a long-pressed main-track clip keeps its slot and opens space; a long drag still reorders", () => {
  const sc = buildScene(fixtureProject({ tracks: 1, clipsPerTrack: 3 }));
  const v: View = { pps: 25.7, scrollX: 0, scrollY: 0, width: 320, height: 300 };
  const run = (dist: number) => {
    const c: Ctx = { scene: sc, view: v, selected: new Set(), selFlags: flagsOf(sc, []), playhead: null, magnetic: true };
    const x0 = timeToX(v, (sc.tStart[0]! + sc.tDur[0]! * 0.2) / TICKS), y = RULER + LANE / 2;
    const ev = (x: number): PEvent => ({ x, y, kind: "touch", shift: false, additive: false });
    const d = pointerDown(c, ev(x0)), lp = longPress(c, d.g)!;
    c.selected = new Set([sc.id[0]!]); c.selFlags = flagsOf(sc, [0]);
    let g = lp.g;
    for (let k = 1; k <= 8; k++) g = pointerMove(c, g, ev(x0 + (dist * k) / 8)).g;
    return pointerUp(c, g, ev(x0 + dist));
  };
  assert.equal(run(10).fx.gapHint, undefined, "a wobble does nothing");
  for (const d of [30, 45]) { const r = run(d); assert.equal(r.fx.gapHint, sc.id[0], `${d} px right opens space`); assert.ok(!r.fx.ops, `${d} px does not reorder`); }
  assert.deepEqual(run(120).fx.ops?.map((o) => o.op), ["reorder"], "a long drag reorders");
});
