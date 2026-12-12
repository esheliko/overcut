/** Editing polish round 12 (docs/m4/editing-polish.md, audit 6): with nothing selected, Delete lifts and Shift+Delete extracts the In/Out range (K2). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { newProject, type Op, type Project } from "@app/engine-client";
import { rangeCutOps } from "../../apps/web/src/timeline/rangeCut";
import { buildScene, TICKS_PER_SECOND as TICKS } from "../../apps/web/src/timeline/scene";

const sec = (s: number) => s * TICKS;
const id = (s: string) => s.padStart(32, "0");
const clip = (name: string, media: string, start: number, dur: number, link?: string) => ({ id: id(name), media, start: sec(start), source_in: 0, duration: sec(dur), ...(link ? { link } : {}) });

/** V1: pictures 0-5 and 5-10 (linked sound on A1); A2: a 30 s song. */
function project(lockSong = false): Project {
  const p = structuredClone(newProject("x"));
  p.media.push({ id: "mv", name: "clip.mp4", uri: "u", duration: sec(20) } as never, { id: "mu", name: "song.mp3", uri: "u", duration: sec(30) } as never);
  const [v, a] = p.sequences[0]!.tracks;
  v!.clips.push(clip("v1", "mv", 0, 5, "L1"), clip("v2", "mv", 5, 5, "L2"));
  a!.clips.push(clip("a1", "mv", 0, 5, "L1"), clip("a2", "mv", 5, 5, "L2"));
  p.sequences[0]!.tracks.push({ ...structuredClone(a!), id: id("t3"), ...(lockSong ? { locked: true } : {}), clips: [clip("m1", "mu", 0, 30)] });
  return p;
}

type C = { id: string; track: string; start: number; end: number; link?: string };
/** A tiny stand-in for the engine's split / delete / move, refusing overlaps the way the engine does, so the op order is checked too. */
function play(p: Project, ops: Op[]): C[] {
  const cs: C[] = p.sequences[0]!.tracks.flatMap((t) => t.clips.map((c) => ({ id: c.id, track: t.id, start: c.start, end: c.start + c.duration, ...(c.link ? { link: c.link } : {}) })));
  for (const o of ops) {
    if (o.op === "split") {
      const c = cs.find((x) => x.id === o.clip)!;
      assert.ok(o.at > c.start && o.at < c.end, "split inside the clip");
      cs.push({ id: o.new_id, track: c.track, start: o.at, end: c.end, ...(o.new_link ?? c.link ? { link: (o.new_link ?? c.link)! } : {}) });
      c.end = o.at;
    } else if (o.op === "delete") cs.splice(cs.findIndex((x) => x.id === o.clip), 1);
    else if (o.op === "move") {
      const c = cs.find((x) => x.id === o.clip)!, len = c.end - c.start;
      c.start = o.start; c.end = o.start + len; c.track = o.track;
      assert.ok(!cs.some((x) => x !== c && x.track === c.track && x.start < c.end && c.start < x.end), "move lands in a free place");
    }
  }
  return cs;
}
const span = (cs: C[], name: string) => { const c = cs.find((x) => x.id === id(name))!; return [c.start / TICKS, c.end / TICKS]; };
let n = 0;
const newId = () => id(`n${++n}`);

test("K2: lift (Delete) removes 3-7 s on every unlocked track and leaves the gap; linked halves get fresh links", () => {
  const p = project(), sc = buildScene(p);
  const ops = rangeCutOps(sc, { start: sec(3), end: sec(7) }, false, newId);
  assert.ok(!ops.some((o) => o.op === "move"));
  const cs = play(p, ops);
  assert.deepEqual(span(cs, "v1"), [0, 3]);
  assert.deepEqual(span(cs, "a1"), [0, 3]);
  assert.deepEqual(span(cs, "m1"), [0, 30], "the music plays on through the cut (audit 7, M1)");
  const rights = cs.filter((c) => c.start === sec(7)).map((c) => c.track);
  assert.equal(rights.length, 2, "the picture and its sound keep their piece after 7 s");
  // the picture and its sound after the cut are linked to each other, not to the left pieces
  const v = cs.find((c) => c.start === sec(7) && c.track === p.sequences[0]!.tracks[0]!.id)!, a = cs.find((c) => c.start === sec(7) && c.track === p.sequences[0]!.tracks[1]!.id)!;
  assert.ok(v.link && v.link === a.link && v.link !== "L2");
});

test("K2: extract (Shift+Delete) closes the gap on picture tracks and their sound, so they stay in sync; the music plays on", () => {
  const p = project(), sc = buildScene(p);
  const cs = play(p, rangeCutOps(sc, { start: sec(3), end: sec(7) }, true, newId));
  const ends = cs.map((c) => [c.track, c.start / TICKS, c.end / TICKS]).sort();
  const t = p.sequences[0]!.tracks.map((x) => x.id);
  assert.deepEqual(ends, [[t[0], 0, 3], [t[0], 3, 6], [t[1], 0, 3], [t[1], 3, 6], [t[2], 0, 30]].sort());
});

test("K2: a locked track is left alone; nothing in the range = no ops", () => {
  const p = project(true), sc = buildScene(p);
  const cs = play(p, rangeCutOps(sc, { start: sec(3), end: sec(7) }, true, newId));
  assert.deepEqual(span(cs, "v1"), [0, 3]);
  assert.deepEqual(rangeCutOps(buildScene(project()), { start: sec(40), end: sec(50) }, true, newId), []);
  assert.deepEqual(rangeCutOps(buildScene(project()), { start: sec(5), end: sec(5) }, false, newId), []);
});
