/** Beat markers and Cut to beat (M3 T3-03, `docs/features/markers.md` "Beat markers"): planning, the beat Worker's clip isolation and API. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Clip, Op, Project } from "../../packages/engine-client/src";
import { createBeatsApi, soloClip, BeatError, type BeatsWorkerIn, type BeatsWorkerOut } from "../../packages/engine-client/src";
import { beatMarkerOps, beatTimes, clearBeatOps, cutToBeatPlan } from "../../apps/web/src/timeline/markersBeats";
import { buildScene } from "../../apps/web/src/timeline/scene";
import { segmentFx } from "../../packages/engine-client/src/audio-stretch";

const T = 705_600_000;
const F = T / 30;
const hex = (n: number) => n.toString(16).padStart(32, "0");

/** Four 3 s pictures on V1 (each with media of 10 s), a 30 s song on A1, beats every 0.5 s (120 BPM) from 0.2 s. */
function project(over: { short?: boolean; linked?: boolean } = {}): Project {
  const clip = (i: number, start: number, dur: number, media: string, link?: string): Clip => ({ id: hex(100 + i), media, start, source_in: 0, duration: dur, ...(link ? { link } : {}) }) as Clip;
  const pics = [0, 1, 2, 3].map((i) => clip(i, i * 3 * T, 3 * T, hex(10 + i), over.linked && i === 0 ? hex(900) : undefined));
  const sounds = over.linked ? [clip(50, 0, 3 * T, hex(10), hex(900))] : [];
  const markers = Array.from({ length: 60 }, (_, k) => ({ id: hex(500 + k), time: Math.round((0.2 + 0.5 * k) * 30) * F, kind: "beat" as const }));
  return {
    schema_version: 16, id: hex(1), name: "P",
    media: [...[0, 1, 2, 3].map((i) => ({ id: hex(10 + i), kind: "video", uri: "v", name: "v", duration: (over.short && i === 2 ? 1.2 : 10) * T, hash: null })), { id: hex(20), kind: "audio", uri: "a", name: "a", duration: 30 * T, hash: null }],
    sequences: [{ id: hex(2), name: "S", frame_rate: { num: 30, den: 1 }, resolution: { width: 1280, height: 720 }, sample_rate: 48_000, markers,
      tracks: [
        { id: hex(3), kind: "video", name: "V1", locked: false, muted: false, hidden: false, clips: pics },
        { id: hex(4), kind: "audio", name: "A1", locked: false, muted: false, hidden: false, clips: [clip(9, 0, 30 * T, hex(20)), ...sounds].sort((a, b) => a.start - b.start) },
      ] }],
  } as unknown as Project;
}

/** Applies the plan's `set_clip` ops in order (what the engine does with the batch) and returns the final geometry. */
function applied(p: Project, ops: Op[]): Map<string, { start: number; duration: number }> {
  const out = new Map(p.sequences[0]!.tracks.flatMap((t) => t.clips.map((c) => [c.id, { start: c.start, duration: c.duration }] as const)));
  assert.equal(ops.length, 1, "one batch: one undo step");
  const batch = ops[0] as { op: string; ops: Op[] };
  assert.equal(batch.op, "batch");
  for (const o of batch.ops as { op: string; clip: string; start: number; duration: number }[]) {
    assert.equal(o.op, "set_clip");
    out.set(o.clip, { start: o.start, duration: o.duration });
  }
  return out;
}

const onBeat = (beats: number[], t: number) => beats.some((b) => Math.abs(b - t) <= F);

test("cut to beat lays the selected clips on every Nth beat, one batch, from the beat nearest the first", () => {
  const p = project();
  const beats = beatTimes(p.sequences[0]!);
  const pics = p.sequences[0]!.tracks[0]!.clips;
  for (const every of [1, 2, 4] as const) {
    const plan = cutToBeatPlan(p, 0, new Set(pics.map((c) => c.id)), every);
    assert.equal(plan.placed, 4);
    assert.equal(plan.why, undefined);
    const g = applied(p, plan.ops);
    let at = beats[0]!; // nearest the first clip's start (0) is the beat at 0.2 s
    for (const c of pics) {
      const n = g.get(c.id)!;
      assert.equal(n.start, at, `every ${every}: ${c.id} starts on the beat`);
      assert.ok(onBeat(beats, n.start + n.duration), `every ${every}: the cut after ${c.id} is on a beat`);
      assert.equal(beats.indexOf(n.start + n.duration) - beats.indexOf(n.start), every);
      at = n.start + n.duration;
    }
    // Phase 1 parks every clip past the sequence's end, so no step collides with another selected clip.
    const parked = ((plan.ops[0] as { ops: { start: number }[] }).ops).slice(0, 4);
    assert.ok(parked.every((o) => o.start >= 30 * T));
  }
});

test("a clip whose media is too short ends on the last beat it can reach; linked sound follows its picture", () => {
  const p = project({ short: true, linked: true });
  const beats = beatTimes(p.sequences[0]!);
  const pics = p.sequences[0]!.tracks[0]!.clips;
  const plan = cutToBeatPlan(p, 0, new Set(pics.map((c) => c.id)), 4);
  const g = applied(p, plan.ops);
  const short = g.get(pics[2]!.id)!;
  assert.ok(short.duration <= 1.2 * T && onBeat(beats, short.start + short.duration), "1.2 s of media: two beats, not four");
  assert.equal(beats.indexOf(short.start + short.duration) - beats.indexOf(short.start), 2);
  const pic0 = g.get(pics[0]!.id)!;
  const snd = g.get(hex(150))!;
  assert.equal(snd.start, pic0.start, "the linked sound moved with its picture");
  assert.equal(snd.duration, pic0.duration);
});

test("cut to beat says why when it cannot: no beats, nothing selected, a locked track, the beats run out", () => {
  const p = project();
  const ids = new Set(p.sequences[0]!.tracks[0]!.clips.map((c) => c.id));
  const none = structuredClone(p); none.sequences[0]!.markers = [];
  assert.equal(cutToBeatPlan(none, 0, ids, 1).why, "noBeats");
  assert.equal(cutToBeatPlan(p, 0, new Set(), 1).why, "none");
  const locked = structuredClone(p); locked.sequences[0]!.tracks[0]!.locked = true;
  assert.equal(cutToBeatPlan(locked, 0, ids, 1).why, "locked");
  const few = structuredClone(p); few.sequences[0]!.markers = few.sequences[0]!.markers!.slice(0, 5);
  const plan = cutToBeatPlan(few, 0, ids, 2);
  assert.equal(plan.placed, 2);
  assert.equal(plan.why, "outOfBeats");
});

test("detect beats replaces the beat markers inside the clip, on whole frames, and leaves other markers alone", () => {
  const p = project();
  const seq = p.sequences[0]!;
  seq.markers!.push({ id: hex(800), time: 1 * T, name: "Drop" });
  let n = 0;
  const ops = beatMarkerOps(seq, 0, 10 * T, [0.21 * T, 0.71 * T, 0.71 * T + 5], F, () => hex(1000 + n++));
  const batch = (ops[0] as { ops: Op[] }).ops;
  const dels = batch.filter((o) => o.op === "delete_marker");
  const adds = batch.filter((o) => o.op === "add_marker") as { marker: { time: number; kind: string } }[];
  assert.equal(dels.length, 20, "the 20 old beats in the first 10 s");
  assert.deepEqual(adds.map((a) => a.marker.time / F), [6, 21], "on whole frames, one per frame");
  assert.ok(adds.every((a) => a.marker.kind === "beat"));
  assert.ok(!dels.some((o) => (o as { marker: string }).marker === hex(800)), "the plain marker stays");
  assert.equal(((clearBeatOps(seq)[0] as { ops: Op[] }).ops).length, 60);
  assert.deepEqual(clearBeatOps({ ...seq, markers: [] }), []);
});

test("the scene marks beat markers; the beat worker mixes only the one clip", () => {
  const p = project();
  const sc = buildScene(p);
  assert.ok(sc.markers.every((m) => m.beat));
  const solo = soloClip(p, hex(2), hex(109));
  assert.equal(solo.project.sequences[0]!.tracks.length, 1);
  assert.deepEqual(solo.project.sequences[0]!.tracks[0]!.clips.map((c) => c.id), [hex(109)]);
  assert.equal(solo.duration, 30 * T);
  assert.throws(() => soloClip(p, hex(2), hex(999)), BeatError);
});

test("the beats API runs one Worker per detection and passes errors and cancel through", async () => {
  const fake = (reply: BeatsWorkerOut | null) => {
    const sent: BeatsWorkerIn[] = [];
    let terminated = false;
    const w = { onmessage: null as ((e: { data: BeatsWorkerOut }) => void) | null, onerror: null, terminate: () => { terminated = true; }, postMessage: (m: BeatsWorkerIn) => { sent.push(m); if (m.type === "start" && reply) queueMicrotask(() => w.onmessage?.({ data: reply })); } };
    return { w, sent, done: () => terminated };
  };
  const input = { projectJson: "{}", sequence: "s", clip: "c", sources: {} };
  const ok = fake({ type: "done", bpm: 120, beats: [1, 2], seconds: 3, mixMs: 1, detectMs: 2 });
  assert.deepEqual(await createBeatsApi(() => ok.w).detect(input), { bpm: 120, beats: [1, 2], seconds: 3, mixMs: 1, detectMs: 2 });
  assert.ok(ok.done());
  const bad = fake({ type: "error", code: "no_beat", message: "none" });
  await assert.rejects(createBeatsApi(() => bad.w).detect(input), (e: unknown) => e instanceof BeatError && e.code === "no_beat");
  const slow = fake(null);
  const ctl = new AbortController();
  const run = createBeatsApi(() => slow.w).detect(input, { signal: ctl.signal });
  ctl.abort();
  await assert.rejects(run, (e: unknown) => e instanceof BeatError && e.code === "cancelled");
  assert.equal(slow.sent.at(-1)?.type, "cancel");
});

test("a clip's voice effect runs after its preset and its track's", () => {
  assert.deepEqual(segmentFx({ fx: { preset: "podcast", amount: 1 }, track_fx: { preset: "gate", amount: 0.5 }, voice: { effect: "robot", amount: 0.7 } }).map((s) => ("preset" in s ? s.preset : s.effect)), ["podcast", "gate", "robot"]);
  assert.deepEqual(segmentFx({ voice: { effect: "echo", amount: 0 } }), []);
});
