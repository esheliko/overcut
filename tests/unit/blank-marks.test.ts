/** M5 lane AG (Eshel, APK 3): blank space on the timeline (`timeline/blank.ts`) and marking moments (Remove all markers, Beats on a music clip, the strip's Blank). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { newProject, type Op, type Project } from "@app/engine-client";
import { BLANK_SECONDS, blankColourOf, blankFileName, blankFillPlan, blankInsertPlan } from "../../apps/web/src/timeline/blank";
import { clearAllMarkerOps } from "../../apps/web/src/timeline/markers";
import { clipMenuItems } from "../../apps/web/src/timeline/clipMenu";
import { stripMore } from "../../apps/web/src/layout/toolStrip";
import { buildScene, TICKS_PER_SECOND as TICKS } from "../../apps/web/src/timeline/scene";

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
