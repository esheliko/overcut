import assert from "node:assert/strict";
import { test } from "node:test";
import type { Op, Project } from "@app/engine-client";
import { TICKS, dropInsertOps, insertOps, mainInsert, mediaRef, type Probed } from "../../apps/web/src/media/plan";
import { parseSeconds, parseTiming, secondsLabel } from "../../apps/web/src/timecode";
import { newProject as emptyProject } from "../../packages/engine-client/src/project";

// Editing polish round 4, from the second persona audit (docs/m4/editing-polish.md).

test("R4: a plain number typed into a timing field is seconds; a timecode still works", () => {
  assert.equal(parseSeconds("3", 30), 90);
  assert.equal(parseSeconds("2.5", 30), 75);
  assert.equal(parseSeconds("2,5", 30), 75); // a decimal comma
  assert.equal(parseSeconds(" 3 s ", 30), 90);
  assert.equal(parseSeconds("1 second", 30), 30);
  assert.equal(parseSeconds("0.01", 30), 0); // under half a frame
  assert.equal(parseSeconds("00:03:00", 30), null);
  assert.equal(parseSeconds("-3", 30), null);
  assert.equal(parseSeconds("abc", 30), null);
  assert.equal(parseTiming("3", 30), 90);
  assert.equal(parseTiming("00:03:00", 30), 90);
  assert.equal(parseTiming("00:00:15", 30), 15);
  assert.equal(parseTiming("nonsense", 30), null);
  assert.equal(secondsLabel(90, 30), "3 s");
  assert.equal(secondsLabel(75, 30), "2.5 s");
  assert.equal(secondsLabel(1, 30), "0.03 s");
});

test("R7: a picture dropped on the main track goes in before the first clip whose middle is after the drop", () => {
  const clips = [{ start: 0, duration: 3 }, { start: 3, duration: 2 }, { start: 5, duration: 4 }];
  assert.deepEqual(mainInsert(clips, 0), { at: 0, k: 3 });
  assert.deepEqual(mainInsert(clips, 1.4), { at: 0, k: 3 });
  assert.deepEqual(mainInsert(clips, 1.6), { at: 3, k: 2 }); // past A's middle: after A
  assert.deepEqual(mainInsert(clips, 6.9), { at: 5, k: 1 });
  assert.deepEqual(mainInsert(clips, 7.1), { at: 9, k: 0 }); // past the last middle: at the end
  assert.deepEqual(mainInsert(clips, 100), { at: 9, k: 0 });
  assert.deepEqual(mainInsert([], 4), { at: 0, k: 0 });
});

test("R7: the drop adds the clip at the end and ONE linked reorder moves it in (its sound comes along); none when it already ends up there", () => {
  const video: Probed = { kind: "video", durationTicks: 2 * TICKS, width: 1080, height: 1920, rotation: 0, fps: { num: 30, den: 1 }, hasAudio: true, hasVideo: true };
  const p0 = emptyProject("x");
  const [v, a] = p0.sequences[0]!.tracks;
  const clip = (id: string, start: number) => ({ id, media: "m0", start: start * TICKS, source_in: 0, duration: 3 * TICKS });
  const p: Project = { ...p0, sequences: [{ ...p0.sequences[0]!, tracks: [{ ...v!, clips: [clip("a", 0), clip("b", 3)] }, { ...a!, clips: [] }] }] };
  const ref = mediaRef("m1", "v.mp4", "u", video, null);
  let n = 0;
  const ops = insertOps(p, ref, video, 6 * TICKS, () => (++n).toString(16).padStart(32, "0"))!;
  const into = dropInsertOps(p, ops, 1 * TICKS)!;
  assert.equal(into.length, ops.length + 1);
  const last = into[into.length - 1] as Extract<Op, { op: "reorder" }>;
  const ins = ops.find((o) => o.op === "insert_clip" && o.track === v!.id) as Extract<Op, { op: "insert_clip" }>;
  assert.deepEqual(last, { op: "reorder", clips: [ins.clip.id], n: -2, links: true });
  assert.deepEqual(dropInsertOps(p, ops, 4 * TICKS)!.at(-1), { op: "reorder", clips: [ins.clip.id], n: -1, links: true });
  assert.equal(dropInsertOps(p, ops, 5 * TICKS), null); // past B's middle: the end, as before
  const onOther = ops.map((o) => (o.op === "insert_clip" ? { ...o, track: "elsewhere" } : o));
  assert.equal(dropInsertOps(p, onOther, 0), null); // not on the main track (an overlay lane): no reorder
});

test("L1: edge auto-scroll waits until the drag heads toward that edge (a trim grabbed near the phone's right edge and dragged left stays put)", async () => {
  const { edgeSpeedFrom, edgeSpeed } = await import("../../apps/web/src/timeline/interact");
  const w = 390;
  assert.ok(edgeSpeed(370, 44, w) > 0); // the plain zone: scrolls even when the finger moves left
  assert.equal(edgeSpeedFrom(366, 372, 44, w), 0); // pressed at 372, now 6 px to the left: no scroll
  assert.equal(edgeSpeedFrom(376, 372, 44, w), 0); // within the slop toward the edge: not yet
  assert.ok(edgeSpeedFrom(385, 372, 44, w) > 0); // heading right, past the slop: scrolls
  assert.ok(edgeSpeedFrom(60, 200, 44, w) < 0); // a drag that came from the middle into the left zone scrolls left
  assert.equal(edgeSpeedFrom(200, 200, 44, w), 0); // outside both zones
});
