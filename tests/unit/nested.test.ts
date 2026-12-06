import assert from "node:assert/strict";
import { test } from "node:test";
import type { Clip, Project, Track } from "../../packages/engine-client/src/index";
import { addAdjustmentOps, adjustTicks, nameSynthetic, NO_MEDIA } from "../../apps/web/src/nested/adjustModel";

const SEC = 705_600_000;
const clip = (id: string, start: number, dur: number, over: Partial<Clip> = {}): Clip => ({ id, media: "m1", start, source_in: 0, duration: dur, speed: { num: 1, den: 1 }, ...over });
const track = (id: string, kind: Track["kind"], clips: Clip[], over: Partial<Track> = {}): Track => ({ id, kind, name: id, muted: false, locked: false, clips, ...over });
const project = (tracks: Track[]): Project => ({ sequences: [{ id: "s1", name: "Main", tracks, frame_rate: { num: 30, den: 1 } }, { id: "s2", name: "Intro", tracks: [], frame_rate: { num: 30, den: 1 } }] } as unknown as Project);
let n = 0;
const ids = () => `id${++n}`;

test("T2-03: an adjustment layer lasts whole frames close to 5 s", () => {
  assert.equal(adjustTicks({ num: 30, den: 1 }), 5 * SEC);
  assert.equal(adjustTicks({ num: 30000, den: 1001 }) % Math.round((SEC * 1001) / 30000), 0);
});

test("T2-03: it goes on the topmost video track where that is free, else on a new one just above it (titles stay above)", () => {
  const free = project([track("v1", "video", [clip("a", 0, 10 * SEC)]), track("v2", "video", [clip("b", 20 * SEC, SEC)]), track("t1", "text", []), track("a1", "audio", [])]);
  const one = addAdjustmentOps(free, 2 * SEC, 5 * SEC, ids, (k) => `V${k}`);
  assert.equal(one.ops.length, 1);
  assert.deepEqual(one.ops[0], { op: "insert_clip", track: "v2", clip: { id: one.clip, media: NO_MEDIA, start: 2 * SEC, source_in: 0, duration: 5 * SEC, speed: { num: 1, den: 1 }, adjustment: true } });

  const busy = project([track("v1", "video", [clip("a", 0, 10 * SEC)]), track("v2", "video", [clip("b", 4 * SEC, SEC)]), track("t1", "text", [])]);
  const two = addAdjustmentOps(busy, 2 * SEC, 5 * SEC, ids, (k) => `V${k}`);
  assert.equal(two.ops[0]!.op, "add_track");
  const add = two.ops[0] as { op: "add_track"; index: number; track: Track };
  assert.equal(add.index, 2, "right above V2, below the titles");
  assert.equal(add.track.name, "V3");
  assert.equal(add.track.kind, "video");
  assert.equal((two.ops[1] as { track: string }).track, add.track.id);

  const locked = project([track("v1", "video", [], { locked: true })]);
  assert.equal(addAdjustmentOps(locked, 0, SEC, ids, (k) => `V${k}`).ops[0]!.op, "add_track");
  const none = project([track("a1", "audio", [])]);
  assert.equal((addAdjustmentOps(none, 0, SEC, ids, (k) => `V${k}`).ops[0] as { index: number }).index, 0);
});

test("T2-03: the timeline names adjustment layers and nested clips (by their sequence)", () => {
  const p = project([track("v1", "video", [clip("a", 0, SEC), clip("adj", SEC, SEC, { media: NO_MEDIA, adjustment: true }), clip("nest", 2 * SEC, SEC, { media: NO_MEDIA, nested: "s2" })])]);
  const scene = { id: ["a", "adj", "nest"], name: ["a.mp4", "", ""] };
  const t = (k: string, v?: Record<string, string>) => (v ? `${k}:${v.name}` : k);
  nameSynthetic(scene, p, t);
  assert.deepEqual(scene.name, ["a.mp4", "nested.adjust.name", "nested.clip.name:Intro"]);
});

test("T2-03: Details shows an adjustment layer or a nested clip like a photo: where it sits and its length, no speed", async () => {
  const { detailsKind, pickedClips, tabsOf } = await import("../../apps/web/src/inspector/detailsModel");
  const p = { ...project([track("v1", "video", [clip("a", 0, SEC), clip("adj", SEC, SEC, { media: NO_MEDIA, adjustment: true })])]), media: [{ id: "m1", kind: "video" }] } as unknown as Project;
  assert.equal(detailsKind(pickedClips(p, new Set(["a"]))), "video");
  const kind = detailsKind(pickedClips(p, new Set(["adj"])));
  assert.equal(kind, "layer");
  assert.deepEqual(tabsOf(kind), ["video", "duration"]);
});

test("T2-03: Make nested clip moves the selection and its linked sound into a new sequence, one batch, the clip where they were", async () => {
  const { makeNestedOps, innerTicks, outerTicks } = await import("../../apps/web/src/nested/nestModel");
  const p = { ...project([
    track("v1", "video", [clip("a", 0, 2 * SEC, { link: "L" }), clip("b", 2 * SEC, 2 * SEC), clip("c", 6 * SEC, SEC)]),
    track("v2", "video", [clip("x", 3 * SEC, 2 * SEC)]),
    track("a1", "audio", [clip("as", 0, 2 * SEC, { link: "L" })]),
  ]), media: [] } as unknown as Project;
  let k = 0;
  const r = makeNestedOps(p, new Set(["a", "b"]), () => `n${++k}`, "Nested 2", (n) => `V${n}`);
  assert.ok(!("why" in r));
  const ops = (r.ops[0] as { op: "batch"; ops: { op: string; [k: string]: unknown }[] }).ops;
  assert.deepEqual(ops.filter((o) => o.op === "delete").map((o) => o.clip), ["a", "b", "as"]);
  const add = ops.find((o) => o.op === "add_sequence") as unknown as { sequence: { id: string; name: string; tracks: Track[] }; index: number };
  assert.equal(add.index, 2);
  assert.equal(add.sequence.name, "Nested 2");
  assert.deepEqual(add.sequence.tracks.map((t) => [t.kind, t.name, t.clips.map((c) => [c.id, c.start / SEC])]), [["video", "v1", [["a", 0], ["b", 2]]], ["audio", "a1", [["as", 0]]]]);
  const ins = ops[ops.length - 1] as unknown as { op: string; track: string; clip: Clip };
  assert.equal(ins.op, "insert_clip");
  assert.equal(ins.track, "v1", "where the clips were: that track is free there once they are gone");
  assert.deepEqual([ins.clip.start, ins.clip.duration, ins.clip.nested, ins.clip.media], [0, 4 * SEC, add.sequence.id, NO_MEDIA]);
  assert.equal(r.clip, ins.clip.id);

  // A clip left behind on that track in the span: the nested clip goes on a new top video track.
  const busy = makeNestedOps(p, new Set(["a", "c"]), () => `m${++k}`, "N", (n) => `V${n}`);
  const bops = (busy as { ops: { op: "batch"; ops: { op: string; index?: number }[] }[] }).ops[0]!.ops;
  assert.equal(bops.find((o) => o.op === "add_track")?.index, 2);
  assert.deepEqual(makeNestedOps(p, new Set(), () => "z", "N", String), { why: "none" });

  const c = clip("n", 10 * SEC, 4 * SEC, { source_in: SEC });
  assert.equal(innerTicks(c, 12 * SEC), 3 * SEC);
  assert.equal(outerTicks(c, 3 * SEC), 12 * SEC);
  assert.equal(innerTicks(c, 0), SEC, "before the clip: its first frame");
});

test("T2-03: the store's nested view lists the open sequence first and keeps every sequence object", async () => {
  const { nestView } = await import("../../apps/web/src/store/projectStore");
  const p = project([track("v1", "video", [])]);
  assert.equal(nestView(p, []).project, p);
  const v = nestView(p, ["s2"]);
  assert.deepEqual(v.project.sequences.map((s) => s.id), ["s2", "s1"]);
  assert.equal(v.project.sequences[0], p.sequences[1]);
  assert.deepEqual(nestView(p, ["gone"]).path, [], "a sequence that was removed (undo) closes");
  assert.deepEqual(nestView(p, ["s1"]).path, [], "the main sequence is never a nested one");
});
