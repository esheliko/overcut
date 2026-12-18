/** Detach and attach audio (T2-02): which ops the editor sends for a selection, and why it refuses. The engine side is tested in crates/timeline. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { TICKS, mediaRef, type Probed } from "../../apps/web/src/media/plan";
import { attachOps, detachOps } from "../../apps/web/src/timeline/detach";
import { clipMenuItems } from "../../apps/web/src/timeline/clipMenu";
import { buildScene } from "../../apps/web/src/timeline/scene";
import { stripMore, stripTools } from "../../apps/web/src/layout/toolStrip";
import { newProject } from "../../packages/engine-client/src/project";

const video: Probed = { kind: "video", durationTicks: 20 * TICKS, width: 1920, height: 1080, rotation: 0, fps: { num: 30, den: 1 }, hasAudio: true, hasVideo: true };
const id = (n: string) => n.padStart(32, "0");
/** V1: a linked picture a (0-4 s, source 0) and a lone picture c (6-8 s, source 2 s). A1: a's sound b, and e: c's sound, unlinked and 1 s late. */
function build() {
  const p = structuredClone(newProject("x"));
  p.media.push(mediaRef("m1", "v.mp4", "u", video, null), mediaRef("m2", "w.mp4", "u2", video, null));
  const [v1, a1] = p.sequences[0]!.tracks as [typeof p.sequences[0]["tracks"][0], typeof p.sequences[0]["tracks"][0]];
  const c = (n: string, start: number, src: number, dur: number, link?: string, media = "m1") => ({ id: id(n), media, start: start * TICKS, source_in: src * TICKS, duration: dur * TICKS, speed: { num: 1, den: 1 }, ...(link ? { link } : {}) });
  v1.clips.push(c("a", 0, 0, 4, id("f1")), c("c", 6, 2, 2));
  a1.clips.push(c("b", 0, 0, 4, id("f1")), c("e", 7, 2, 2));
  return p;
}
const project = build();
const scene = buildScene(project);
const at = (n: string) => scene.id.indexOf(id(n));
const [a, b, c, e] = [at("a"), at("b"), at("c"), at("e")];
let n = 0;
const fresh = () => id(`9${n++}`);

test("detach: a linked picture sends one detach_audio (its sound stays a clip of its own); a sound alone is refused", () => {
  assert.deepEqual(detachOps(scene, project, [a, b], fresh), { ops: [{ op: "detach_audio", clip: id("a") }], why: null });
  assert.deepEqual(detachOps(scene, project, [b], fresh), { ops: [], why: "picture" });
  assert.deepEqual(detachOps(scene, project, [], fresh), { ops: [], why: "select" });
  // Once detached, the picture's sound is still there (unlinked, lined up): no second detach, no second copy of the sound.
  const p2 = structuredClone(project);
  for (const tr of p2.sequences[0]!.tracks) for (const cl of tr.clips) if (cl.link === id("f1")) delete cl.link;
  const s2 = buildScene(p2);
  assert.deepEqual(detachOps(s2, p2, [s2.id.indexOf(id("a"))], fresh), { ops: [], why: "detached" });
});

test("detach: a picture whose sound is gone gets a new sound clip on a free audio track (a new track when A1 is busy there)", () => {
  const r = detachOps(scene, project, [c], fresh);
  // A1 holds e at 7-9 s, so c's new sound (6-8 s) needs A2: add_track first, same undo step.
  assert.equal(r.ops[0]!.op, "add_track");
  const d = r.ops[1]!;
  assert.ok(d.op === "detach_audio" && d.sound && d.track, "a new clip id and the new track");
  if (d.op === "detach_audio" && r.ops[0]!.op === "add_track") assert.equal(d.track, r.ops[0]!.track.id);
});

test("attach: a picture and its sound out of line move into line first, then link (one list); other files are refused", () => {
  const r = attachOps(scene, [c, e], id("f2"));
  assert.deepEqual(r.ops, [
    { op: "move", clip: id("e"), track: scene.trackId[scene.clipTrack[e]!], start: 6 * TICKS },
    { op: "attach_audio", picture: id("c"), sound: id("e"), link: id("f2") },
  ]);
  assert.equal(attachOps(scene, [a, b], "x").why, "pair", "already linked");
  assert.deepEqual(attachOps(scene, [c], id("f2")).ops, r.ops, "one picture alone (a phone selects one clip) finds its sound");
  assert.deepEqual(attachOps(scene, [e], id("f2")).ops, r.ops, "and one sound alone its picture");
  assert.equal(attachOps(scene, [a], "x").why, "pair", "a is joined to b already");
  assert.equal(attachOps(scene, [a, e], "x").why, "sync", "e would land on b");
});

test("the clip menu and the phone strip offer Detach and Attach with the reason when they cannot run", () => {
  const base = { clips: 1, anyLinked: true, allLocked: false, still: false, sound: true, muted: false };
  const items = clipMenuItems({ ...base, detach: null, attach: "pair" });
  assert.equal(items.find((i) => i.id === "detachAudio")!.disabled, false);
  assert.equal(items.find((i) => i.id === "attachAudio")!.why, "pair");
  assert.ok(!clipMenuItems(base).some((i) => i.id === "detachAudio"), "not offered when the caller does not say");
  const ids = (o: Parameters<typeof stripTools>[0]) => [...stripTools(o), ...stripMore(o)].map((t) => t.id); // M5 B0-13: on the strip or under its More
  assert.ok(ids({ count: 1, linked: false, overlay: true, detach: true }).includes("detach"));
  assert.ok(ids({ count: 2, linked: false, overlay: true, detach: false, attach: true }).includes("attach"));
  assert.ok(!ids({ count: 1, linked: false, overlay: true, detach: false }).includes("detach"));
});
