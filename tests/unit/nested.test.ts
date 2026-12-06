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
