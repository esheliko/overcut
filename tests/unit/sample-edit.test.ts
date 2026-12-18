// M5P-49: the sample edit's plan and the names new projects get.
import assert from "node:assert/strict";
import { test } from "node:test";
import { newProject, type EffectManifest, type Op, type Project } from "@app/engine-client";
import { SAMPLE_ZOOM, SHOT_SECONDS, sampleFinishOps } from "../../apps/web/src/onboarding/sampleEdit";
import { isPlaceholderName, nameFromClip } from "../../apps/web/src/projectName";

const T = 705_600_000;
const id = (s: string) => s.padStart(32, "0");
/** Four 3 s shots one after another (as the import leaves them) and 12 s of music under them (the import fitted it to the shots). */
function imported(): Project {
  const p = structuredClone(newProject("x"));
  const [v, a] = p.sequences[0]!.tracks;
  for (let k = 0; k < 4; k++) {
    p.media.push({ id: `m${k}`, name: `s${k}.jpg`, uri: "u" } as never);
    v!.clips.push({ id: id(`c${k}`), media: `m${k}`, start: k * 3 * T, source_in: 0, duration: 3 * T });
  }
  p.media.push({ id: "mu", name: "music.m4a", uri: "u", duration: 16 * T } as never);
  a!.clips.push({ id: id("a"), media: "mu", start: 0, source_in: 0, duration: 12 * T });
  return p;
}
const dissolve = { id: "overcut.dissolve", kind: "transition", version: "1", params: [] } as unknown as EffectManifest;
let n = 0;
const newId = () => (++n).toString(16).padStart(32, "f");
const words = { title: "Our little trip", end: "See you next time", trackName: (k: number) => `Text ${k}` };

test("the sample's finish: four 4 s shots moved latest first, a push on each, a Dissolve on every cut, music to 16 s, two titles on one text track", () => {
  const p = imported(), shots = ["m0", "m1", "m2", "m3"];
  const ops = sampleFinishOps(p, shots, "mu", [dissolve], words, newId);
  const fr = (T * p.sequences[0]!.frame_rate.den) / p.sequences[0]!.frame_rate.num, len = Math.round(Math.round((SHOT_SECONDS * p.sequences[0]!.frame_rate.num) / p.sequences[0]!.frame_rate.den) * fr);
  const moves = ops.filter((o): o is Extract<Op, { op: "move" }> => o.op === "move");
  assert.deepEqual(moves.map((m) => m.clip), [id("c3"), id("c2"), id("c1")], "latest first, the first shot stays at 0");
  assert.deepEqual(moves.map((m) => m.start), [3 * len, 2 * len, len]);
  const trims = ops.filter((o): o is Extract<Op, { op: "trim_out" }> => o.op === "trim_out");
  assert.equal(trims.length, 5);
  assert.equal(trims.at(-1)!.clip, id("a"));
  assert.equal(trims.at(-1)!.end, 4 * len, "the music ends with the last shot");
  const keys = ops.filter((o): o is Extract<Op, { op: "set_keyframe" }> => o.op === "set_keyframe");
  assert.equal(keys.length, 16);
  assert.deepEqual(keys.filter((k) => k.clip === id("c0") && k.prop === "scale_x").map((k) => k.key.v), [1, SAMPLE_ZOOM], "the first shot pushes in");
  assert.deepEqual(keys.filter((k) => k.clip === id("c1") && k.prop === "scale_x").map((k) => k.key.v), [SAMPLE_ZOOM, 1], "the next pulls out");
  const tr = ops.filter((o): o is Extract<Op, { op: "set_clip_transition" }> => o.op === "set_clip_transition");
  assert.deepEqual(tr.map((o) => o.clip), [id("c1"), id("c2"), id("c3")]);
  assert.ok(tr.every((o) => o.transition?.effect === "overcut.dissolve"));
  const tracks = ops.filter((o) => o.op === "add_track");
  const titles = ops.filter((o): o is Extract<Op, { op: "insert_clip" }> => o.op === "insert_clip");
  assert.equal(tracks.length, 1, "both titles share one new text track");
  assert.equal(ops.find((o): o is Extract<Op, { op: "insert_clip" }> => o.op === "insert_clip")!.clip.start, 0, "FU-32: the title is on the first frame");
  assert.deepEqual(titles.map((o) => o.clip.text?.text), ["Our little trip", "See you next time"]);
  assert.ok(titles[1]!.clip.start >= 3 * len, "the end card is on the last shot");
});

test("the finish does nothing when the shots are not all there (the import failed or is still running), and skips the Dissolve without a catalogue", () => {
  assert.deepEqual(sampleFinishOps(imported(), ["m0", "m1", "m2", "missing"], "mu", [dissolve], words, newId), []);
  assert.deepEqual(sampleFinishOps(imported(), [], null, [dissolve], words, newId), []);
  assert.ok(!sampleFinishOps(imported(), ["m0", "m1", "m2", "m3"], null, [], words, newId).some((o) => o.op === "set_clip_transition"));
});

test("a new project is named from its first clip, or by date and time when the file is a camera's number", () => {
  const when = new Date(2026, 11, 14, 21, 40);
  assert.equal(nameFromClip("beach.mp4", when, "en-GB"), "beach - 14 Dec");
  assert.equal(nameFromClip("Our_trip_to_Eilat.mov", when, "en-GB"), "Our trip to Eilat - 14 Dec");
  for (const cam of ["IMG_2041.JPG", "VID-20261213-WA0003.mp4", "PXL_20261213_184512.mp4", "20261213_101010.mp4", "Screenshot 2026-12-13 at 10.10.10.png", ".mp4"]) assert.equal(nameFromClip(cam, when, "en-GB"), "14 Dec - 21:40", cam);
});

test("only a name nobody chose is replaced: none, or the projects home's \"Project 14 Dec\" (and \"... 2\") from the last year", () => {
  const now = new Date(2026, 11, 14);
  for (const yes of [null, "", "Project 14 Dec", "Project 14 Dec 2", "Project 3 Mar"]) assert.equal(isPlaceholderName(yes, "Project {date}", now, "en-GB"), true, String(yes));
  for (const no of ["My Project 14 Dec", "Project 14 Dec trip", "beach - 14 Dec", "Holiday"]) assert.equal(isPlaceholderName(no, "Project {date}", now, "en-GB"), false, no);
  // en-US puts the day last, so the date itself ends in a number (the journey found "Project Dec 14" never renamed).
  for (const yes of ["Project Dec 14", "Project Dec 14 2", "Project Dec 3"]) assert.equal(isPlaceholderName(yes, "Project {date}", now, "en-US"), true, yes);
  assert.equal(isPlaceholderName("Project Dec 1999", "Project {date}", now, "en-US"), false);
});
