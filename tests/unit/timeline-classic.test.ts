/** Classic edits from the editor (T2-03): the placement plan (which tracks, pre-splits, one undo step), extend, replace and the bin's choice.
 *  The ops themselves (insert, overwrite, extend, replace) are tested in Rust (`crates/timeline/src/tests.rs`). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { TICKS, insertOps, mediaRef, type Probed } from "../../apps/web/src/media/plan";
import { extendOps, placeOps, placementTracks, replaceOps, sourceOf, targetClip, type Source } from "../../apps/web/src/timeline/classicEdits";
import { binChoice, binHasAudio, setBinState } from "../../apps/web/src/timeline/binChoice";
import { clipMenuItems } from "../../apps/web/src/timeline/clipMenu";
import { stripMore, stripTools } from "../../apps/web/src/layout/toolStrip";
import { commandById, PRESETS, buildKeymap, findConflicts } from "../../apps/web/src/commands/registry";
import { newProject } from "../../packages/engine-client/src/project";
import type { Op, Project } from "../../packages/engine-client/src";

let n = 0;
const nid = () => (++n).toString(16).padStart(32, "0");
const video: Probed = { kind: "video", durationTicks: 10 * TICKS, width: 1920, height: 1080, rotation: 0, fps: { num: 30, den: 1 }, hasAudio: true, hasVideo: true };

/** V1 + A1: a 4 s video with sound (linked) at 0 and another at 4; media m2 (6 s video with sound), m3 (a photo), m4 (2 s music) in the bin. */
function timeline(): Project {
  const p = structuredClone(newProject("x"));
  const ref = mediaRef("m1", "v.mp4", "u", video, null);
  p.media.push(ref, { id: "m2", kind: "video", name: "b.mp4", uri: "u2", duration: 6 * TICKS }, { id: "m3", kind: "image", name: "c.jpg", uri: "u3" }, { id: "m4", kind: "audio", name: "d.mp3", uri: "u4", duration: 2 * TICKS });
  const [v, a] = p.sequences[0]!.tracks;
  for (const at of [0, 4]) for (const o of insertOps(p, ref, video, at * TICKS, nid)!) if (o.op === "insert_clip") (o.track === v!.id ? v! : a!).clips.push({ ...o.clip, duration: 4 * TICKS });
  return p;
}
const src = (p: Project, id: string, audio?: boolean): Source => sourceOf(p, id, audio)!;
const flat = (ops: Op[]): Op[] => ops.flatMap((o) => (o.op === "batch" ? flat(o.ops) : [o]));

test("placement plan: the selected track of the right kind, else the first unlocked one; a video's sound goes to audio", () => {
  const p = timeline();
  const [v, a] = p.sequences[0]!.tracks;
  assert.deepEqual(placementTracks(p, src(p, "m2", true), null), { video: v!.id, audio: a!.id });
  assert.deepEqual(placementTracks(p, src(p, "m2", false), null), { video: v!.id }, "no sound, no audio clip");
  assert.deepEqual(placementTracks(p, src(p, "m3"), a!.id), { video: v!.id }, "a still on the audio track's selection goes to the video track");
  assert.deepEqual(placementTracks(p, src(p, "m4"), null), { audio: a!.id });
  // A second video track, selected: it takes the picture.
  p.sequences[0]!.tracks.push({ id: "v2", kind: "video", name: "V2", locked: false, muted: false, clips: [] });
  assert.deepEqual(placementTracks(p, src(p, "m2", true), "v2"), { video: "v2", audio: a!.id });
  // Locked tracks are skipped; no unlocked audio track: the video's sound gets a new one, sound-only media is refused.
  a!.locked = true;
  assert.deepEqual(placementTracks(p, src(p, "m2", true), a!.id), { video: v!.id, newAudio: true });
  assert.deepEqual(placementTracks(p, src(p, "m4"), null), { why: "locked" });
  const r = placeOps(p, src(p, "m2", true), 0, "overwrite", null, nid);
  assert.ok("ops" in r);
  assert.equal(flat(r.ops)[0]!.op, "add_track");
});

test("insert at the playhead: one batch, the clip under the playhead and its linked sound split with a shared link, linked new pair", () => {
  const p = timeline();
  const [v, a] = p.sequences[0]!.tracks;
  const r = placeOps(p, src(p, "m2", true), 2 * TICKS, "insert", null, nid);
  assert.ok("ops" in r);
  assert.equal(r.ops.length, 1, "one undo step");
  assert.equal(r.ops[0]!.op, "batch");
  const ops = flat(r.ops);
  const splits = ops.filter((o) => o.op === "split");
  assert.deepEqual(splits.map((o) => (o.op === "split" ? o.clip : "")).sort(), [v!.clips[0]!.id, a!.clips[0]!.id].sort());
  assert.ok(splits.every((o) => o.op === "split" && o.at === 2 * TICKS && o.new_link && o.new_link === (splits[0] as { new_link?: string }).new_link));
  const ins = ops[ops.length - 1]!;
  assert.ok(ins.op === "insert_edit");
  assert.equal(ins.at, 2 * TICKS);
  assert.deepEqual(ins.clips.map((x) => x.track), [v!.id, a!.id]);
  assert.ok(ins.clips.every((x) => x.clip.duration === 6 * TICKS && x.clip.start === 2 * TICKS && x.clip.media === "m2" && x.clip.link && x.clip.link === ins.clips[0]!.clip.link));
  // At a cut nothing needs splitting.
  const at = placeOps(p, src(p, "m2", true), 4 * TICKS, "insert", null, nid);
  assert.ok("ops" in at && !flat(at.ops).some((o) => o.op === "split"));
});

test("overwrite: only a clip sticking out on both sides is split first; a still lasts 5 s", () => {
  const p = timeline();
  // 1 s of music over 1..2 s lies inside the first 4 s clip: it sticks out on both sides, so that clip (and its sound) is split.
  const inner = placeOps(p, src(p, "m4"), 1 * TICKS, "overwrite", null, nid);
  assert.ok("ops" in inner);
  const ops = flat(inner.ops);
  assert.equal(ops.filter((o) => o.op === "split").length, 2);
  assert.equal(ops[ops.length - 1]!.op, "overwrite_edit");
  // A 6 s clip from 2 s covers past the first clip's end: no split, the engine trims.
  const over = placeOps(p, src(p, "m2", true), 2 * TICKS, "overwrite", null, nid);
  assert.ok("ops" in over && !flat(over.ops).some((o) => o.op === "split"));
  const still = placeOps(p, src(p, "m3"), 0, "overwrite", null, nid);
  assert.ok("ops" in still);
  const last = flat(still.ops).pop()!;
  assert.ok(last.op === "overwrite_edit" && last.clips.length === 1 && last.clips[0]!.clip.duration === 5 * TICKS && !last.clips[0]!.clip.link);
});

test("extend edit: the selected clip's nearest edge moves to the playhead, with its linked sound; a picture before its sound", () => {
  const p = timeline();
  const [v, a] = p.sequences[0]!.tracks;
  const pair = new Set([v!.clips[1]!.id, a!.clips[1]!.id]);
  const t = targetClip(p, pair);
  assert.equal("why" in t ? "" : t.clip.id, v!.clips[1]!.id);
  assert.deepEqual(extendOps(p, pair, 5 * TICKS), { ops: [{ op: "extend_edit", clip: v!.clips[1]!.id, edge: "in", to: 5 * TICKS, links: true }] });
  assert.deepEqual(extendOps(p, pair, 7 * TICKS), { ops: [{ op: "extend_edit", clip: v!.clips[1]!.id, edge: "out", to: 7 * TICKS, links: true }] });
  assert.deepEqual(extendOps(p, pair, 10 * TICKS), { ops: [{ op: "extend_edit", clip: v!.clips[1]!.id, edge: "out", to: 10 * TICKS, links: true }] });
  assert.deepEqual(extendOps(p, pair, 4 * TICKS), { why: "atEdge" });
  assert.deepEqual(extendOps(p, new Set(), 4 * TICKS), { why: "select" });
  v!.locked = true; a!.locked = true;
  assert.deepEqual(extendOps(p, pair, 5 * TICKS), { why: "locked" });
});

test("replace keeps the source position when it fits, else starts at 0; refuses the wrong kind, too short, or the same media", () => {
  const p = timeline();
  const [v, a] = p.sequences[0]!.tracks;
  const second = v!.clips[1]!;
  second.source_in = 1 * TICKS;
  assert.deepEqual(replaceOps(p, second.id, src(p, "m2", true)), { ops: [{ op: "replace_media", clip: second.id, media: "m2", links: true }] });
  second.source_in = 3 * TICKS; // 3 + 4 > 6: from the start
  assert.deepEqual(replaceOps(p, second.id, src(p, "m2", true)), { ops: [{ op: "replace_media", clip: second.id, media: "m2", source_in: 0, links: true }] });
  assert.deepEqual(replaceOps(p, second.id, src(p, "m3")), { ops: [{ op: "replace_media", clip: second.id, media: "m3", links: false }] }, "a still leaves the sound");
  assert.deepEqual(replaceOps(p, second.id, src(p, "m4")), { why: "kind" });
  assert.deepEqual(replaceOps(p, a!.clips[0]!.id, src(p, "m3")), { why: "kind" });
  assert.deepEqual(replaceOps(p, a!.clips[0]!.id, src(p, "m4")), { why: "short" });
  assert.deepEqual(replaceOps(p, second.id, src(p, "m1")), { why: "same" });
});

test("the bin's choice: the picked ready card, else the newest ready one; sound from the bin, else from the timeline", () => {
  setBinState([{ id: "a", ready: false, hasAudio: false }, { id: "b", ready: true, hasAudio: true }, { id: "c", ready: true, hasAudio: false }], "c");
  assert.equal(binChoice(), "c");
  setBinState([{ id: "a", ready: false, hasAudio: false }, { id: "b", ready: true, hasAudio: true }], "a");
  assert.equal(binChoice(), "b");
  assert.equal(binHasAudio("b"), true);
  assert.equal(binHasAudio("zz"), undefined);
  setBinState([], null);
  assert.equal(binChoice(), null);
  const p = timeline();
  assert.equal(sourceOf(p, "m1")!.hasAudio, true, "a clip of it sits on an audio track");
  assert.equal(sourceOf(p, "m2")!.hasAudio, false);
  assert.equal(sourceOf(p, "nope"), null);
});

test("clip menu, phone strip and keys offer the classic edits; defaults and presets stay conflict-free", () => {
  const rows = clipMenuItems({ clips: 1, anyLinked: true, allLocked: false, still: false, sound: true, muted: false }).map((r) => r.id);
  assert.ok(rows.includes("replace") && rows.includes("extend"));
  const strip = [...stripTools({ count: 1, linked: true, overlay: true }), ...stripMore({ count: 1, linked: true, overlay: true })].map((x) => x.id); // M5 B0-13: under More
  assert.ok(strip.includes("replace") && strip.includes("extend"));
  assert.deepEqual([commandById("edit.insert")?.keys, commandById("edit.overwrite")?.keys, commandById("edit.extend")?.keys, commandById("clip.replace")?.keys], [[], ["D"], ["E"], []]); // EP-9 (stale: W was insert here): W is trim end in the default keys, insert only in the Final Cut preset
  for (const preset of PRESETS) assert.deepEqual(findConflicts(buildKeymap({ preset: preset.id, overrides: {} })), [], preset.id);
});
