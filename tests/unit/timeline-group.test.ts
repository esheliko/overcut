/** Groups (T2-01): selecting one member selects the group with every linked sound, trims apply to all members, group / ungroup / batch ops.
 *  The engine side (ops, undo, property tests) is tested in Rust (`crates/timeline/src/tests.rs`). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { TICKS, insertOps, mediaRef, type Probed } from "../../apps/web/src/media/plan";
import { clipMenuItems } from "../../apps/web/src/timeline/clipMenu";
import { batchOp, expandLinks, groupOps, groupReps, linkedTrimOps, matesOf, trimRange, ungroupOps } from "../../apps/web/src/timeline/edit";
import { buildScene } from "../../apps/web/src/timeline/scene";
import { stripMore, stripTools } from "../../apps/web/src/layout/toolStrip";
import { newProject } from "../../packages/engine-client/src/project";
import type { Project } from "../../packages/engine-client/src";

let n = 0;
const nid = () => (++n).toString(16).padStart(32, "0");
const video: Probed = { kind: "video", durationTicks: 10 * TICKS, width: 1920, height: 1080, rotation: 0, fps: { num: 30, den: 1 }, hasAudio: true, hasVideo: true };

/** A 4 s video with sound (V1 + A1, linked) at 0, then two lone 2 s pictures at 6 and 10; `grouped`: the pair and the first lone one share a group. */
function timeline(grouped: boolean): Project {
  const p = structuredClone(newProject("x"));
  const ref = mediaRef("m1", "v.mp4", "u", video, null);
  p.media.push(ref);
  const [v, a] = p.sequences[0]!.tracks;
  for (const o of insertOps(p, ref, video, 0, nid)!) if (o.op === "insert_clip") (o.track === v!.id ? v! : a!).clips.push({ ...o.clip, duration: 4 * TICKS });
  v!.clips.push({ id: nid(), media: "m1", start: 6 * TICKS, source_in: 0, duration: 2 * TICKS, speed: { num: 1, den: 1 } });
  v!.clips.push({ id: nid(), media: "m1", start: 10 * TICKS, source_in: 0, duration: 2 * TICKS, speed: { num: 1, den: 1 } });
  if (grouped) for (const c of [v!.clips[0]!, v!.clips[1]!, a!.clips[0]!]) c.group = "g1";
  return p;
}
const plain = buildScene(timeline(false));
const scene = buildScene(timeline(true));
const idx = (track: number, clip: number) => scene.trackFirst[track]! + clip;
const [pic, b, c, snd] = [idx(0, 0), idx(0, 1), idx(0, 2), idx(1, 0)];

test("a group selects, counts and trims as one; the clip outside it does not", () => {
  assert.deepEqual([...expandLinks(scene, [scene.id[b]!])].sort(), [pic, b, snd].map((i) => scene.id[i]!).sort());
  assert.deepEqual(matesOf(scene, c), []);
  assert.deepEqual(groupReps(scene, [pic, b, snd, c]), [pic, c]);
  // Trimming b's end by -1 s trims every member's end by -1 s (one list = one undo step).
  const ops = linkedTrimOps(scene, b, "end", 7 * TICKS);
  assert.deepEqual(ops.map((o) => (o.op === "trim_out" ? [o.clip, o.end] : null)).sort(), [[scene.id[b]!, 7 * TICKS], [scene.id[pic]!, 3 * TICKS], [scene.id[snd]!, 3 * TICKS]].sort());
  // The range is what ALL members allow: b may grow to c (10 s), but the pair stops before b at 6 s, so b's end may grow by only 2 s.
  assert.equal(trimRange(plain, b, "end").max, 10 * TICKS);
  assert.equal(trimRange(scene, b, "end").max, 8 * TICKS + 2 * TICKS);
  assert.equal(trimRange(scene, pic, "end").max, 6 * TICKS);
});

test("group needs two clips (a linked pair counts once) and ungroup needs a grouped one", () => {
  assert.equal(groupOps(plain, [pic, snd], "g").why, "few");
  assert.deepEqual(groupOps(plain, [pic, snd, c], "g2"), { ops: [{ op: "group", clips: [plain.id[pic]!, plain.id[snd]!, plain.id[c]!], group: "g2" }], why: null });
  assert.equal(groupOps(scene, [pic, b, snd], "g").why, "grouped");
  assert.equal(groupOps(scene, [pic, b, snd, c], "g").why, null, "adding a clip to a group is a new group of all");
  assert.deepEqual(ungroupOps(plain, [pic, c]), []);
  assert.deepEqual(ungroupOps(scene, [b, c]), [{ op: "ungroup", clips: [scene.id[b]!] }]);
});

test("batch wraps several ops into one and passes one through", () => {
  const a = { op: "delete" as const, clip: "1" }, z = { op: "delete" as const, clip: "2" };
  assert.deepEqual(batchOp([a]), [a]);
  assert.deepEqual(batchOp([a, z]), [{ op: "batch", ops: [a, z] }]);
});

test("the clip menu and the phone strip offer Group and Ungroup", () => {
  const base = { clips: 2, anyLinked: false, allLocked: false, still: false, sound: false, muted: false };
  const rows = clipMenuItems({ ...base, group: null, grouped: false });
  assert.deepEqual(rows.filter((r) => r.id === "group" || r.id === "ungroup").map((r) => [r.id, r.disabled, r.why]), [["group", false, undefined], ["ungroup", true, "ungrouped"]]);
  assert.ok(!clipMenuItems(base).some((r) => r.id === "group"), "not offered when the caller does not ask");
  const ids = (s: Parameters<typeof stripTools>[0]) => [...stripTools(s), ...stripMore(s)].map((t) => t.id); // M5 B0-13: on the strip or under its More
  assert.ok(ids({ count: 2, linked: false, overlay: false, group: true }).includes("group"));
  assert.ok(ids({ count: 1, linked: false, overlay: false, grouped: true }).includes("ungroup"));
  assert.ok(!ids({ count: 1, linked: false, overlay: false }).includes("group"));
});
