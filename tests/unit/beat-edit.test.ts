/** Cut to the beat (AI-12), `docs/features/beat-edit.md`: the target, the beat step per pace and the one-batch plan. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Clip, Op, Project } from "../../packages/engine-client/src";
import { beatEditPlan, beatEditTarget, beatStep, markedBeats } from "../../apps/web/src/timeline/beatEdit";

const T = 705_600_000;
const F = T / 30;
const hex = (n: number) => n.toString(16).padStart(32, "0");

/** Five 4 s pictures on V1 (media 10 s, the first with its linked sound), a 30 s song on A1; beat markers (120 BPM from 0.2 s) when `marked`. */
function project(over: { marked?: boolean; locked?: boolean; song?: boolean } = {}): Project {
  const clip = (i: number, start: number, dur: number, media: string, link?: string): Clip => ({ id: hex(100 + i), media, start, source_in: 0, duration: dur, ...(link ? { link } : {}) }) as Clip;
  const pics = [0, 1, 2, 3, 4].map((i) => clip(i, i * 4 * T, 4 * T, hex(10 + i), i === 0 ? hex(900) : undefined));
  const markers = over.marked ? Array.from({ length: 60 }, (_, k) => ({ id: hex(500 + k), time: Math.round((0.2 + 0.5 * k) * 30) * F, kind: "beat" as const })) : [];
  return {
    schema_version: 16, id: hex(1), name: "P",
    media: [...[0, 1, 2, 3, 4].map((i) => ({ id: hex(10 + i), kind: "video", uri: "v", name: "v", duration: 10 * T, hash: null })), { id: hex(20), kind: "audio", uri: "a", name: "song.mp3", duration: 30 * T, hash: null }],
    sequences: [{ id: hex(2), name: "S", frame_rate: { num: 30, den: 1 }, resolution: { width: 1280, height: 720 }, sample_rate: 48_000, markers,
      tracks: [
        { id: hex(3), kind: "video", name: "V1", locked: !!over.locked, muted: false, hidden: false, clips: pics },
        { id: hex(4), kind: "audio", name: "A1", locked: false, muted: false, hidden: false, clips: [clip(50, 0, 4 * T, hex(10), hex(900))] },
        { id: hex(5), kind: "audio", name: "A2", locked: false, muted: false, hidden: false, clips: over.song === false ? [] : [clip(9, 0, 30 * T, hex(20))] },
      ] }],
  } as unknown as Project;
}
const beatsAt = (bpm: number, n = 60, from = 0.2) => Array.from({ length: n }, (_, k) => Math.round((from + (60 / bpm) * k) * T));

test("target: the song (unlinked sound), two or more selected pictures, else every main-track clip; refusals", () => {
  const p = project();
  const one = beatEditTarget(p, new Set([hex(101)]));
  assert.ok(!("why" in one));
  assert.equal(one.song.id, hex(109));
  assert.equal(one.all, true, "one picture selected: all main-track clips");
  assert.equal(one.clips.length, 5);
  const two = beatEditTarget(p, new Set([hex(101), hex(102)]));
  assert.ok(!("why" in two));
  assert.deepEqual(two.clips, [hex(101), hex(102)]);
  assert.equal(two.all, false);
  assert.deepEqual(beatEditTarget(project({ song: false }), new Set([hex(101)])), { why: "noSong" });
  assert.deepEqual(beatEditTarget(project({ locked: true }), new Set([hex(101)])), { why: "locked" });
});

test("beat step: shots of 1.5 s or more on a musical step; faster halves, slower doubles", () => {
  assert.deepEqual(beatStep(beatsAt(120), "normal").every, 4); // 2 s
  assert.equal(beatStep(beatsAt(120), "faster").every, 2); // 1 s
  assert.equal(beatStep(beatsAt(120), "slower").every, 8); // 4 s
  assert.equal(beatStep(beatsAt(60), "normal").every, 2); // 2 s
  assert.equal(beatStep(beatsAt(90), "normal").every, 4); // 2.67 s
  assert.equal(beatStep(beatsAt(180), "normal").every, 8); // 2.67 s
  for (const bpm of [70, 90, 100, 120, 128, 140, 160, 175]) {
    const s = beatStep(beatsAt(bpm), "normal").shotSec;
    assert.ok(s >= 1.5 && s <= 3.5, `${bpm} BPM: ${s.toFixed(2)} s per shot`);
  }
  assert.equal(beatStep(beatsAt(120), "faster").every, 2);
  assert.equal(beatStep(beatsAt(240), "faster").every, 4);
});

test("plan: one batch with the beat markers first, every shot starts and ends on a beat, linked sound follows, the song stays", () => {
  const p = project();
  const t = beatEditTarget(p, new Set([hex(100)]));
  assert.ok(!("why" in t));
  const beats = beatsAt(120);
  let n = 0;
  const plan = beatEditPlan(p, t, beats, "normal", F, () => hex(700 + n++), true);
  assert.equal(plan.every, 4);
  assert.equal(plan.cuts, 5);
  assert.equal(plan.ops.length, 1);
  const inner = (plan.ops[0] as { op: string; ops: Op[] }).ops as { op: string; clip?: string; start?: number; duration?: number }[];
  const marks = inner.filter((o) => o.op === "add_marker");
  assert.equal(marks.length, 60, "the song's beats are marked in the same step");
  assert.ok(inner.findIndex((o) => o.op === "set_clip") > marks.length - 1, "markers first");
  const geo = new Map<string, { start: number; duration: number }>();
  for (const o of inner) if (o.op === "set_clip") geo.set(o.clip!, { start: o.start!, duration: o.duration! });
  const grid = beats.map((b) => Math.round(b / F) * F);
  const pics = [0, 1, 2, 3, 4].map((i) => geo.get(hex(100 + i))!);
  assert.equal(pics[0]!.start, 0, "the first shot keeps its start (no black before the first beat)");
  for (const [i, g] of pics.entries()) {
    if (i) assert.ok(grid.includes(g.start), `shot ${i} starts on a beat`);
    assert.ok(grid.includes(g.start + g.duration), `shot ${i} ends on a beat`);
    assert.ok(Math.abs(g.duration / T - (i ? 2 : 2.2)) < 0.05, `shot ${i} is ~2 s (the first runs from 0 to its beat)`);
    if (i) assert.equal(g.start, pics[i - 1]!.start + pics[i - 1]!.duration, "back to back");
  }
  assert.deepEqual(geo.get(hex(150)), pics[0], "the linked sound follows its picture");
  assert.ok(!geo.has(hex(109)), "the song is not moved");
  // Marked beats are used as they are, with no new markers.
  const pm = project({ marked: true });
  assert.equal(markedBeats(pm, pm.sequences[0]!.tracks[2]!.clips[0]!).length, 60);
  const t2 = beatEditTarget(pm, new Set([hex(100)]));
  assert.ok(!("why" in t2));
  const again = beatEditPlan(pm, t2, markedBeats(pm, t2.song), "slower", F, () => "x", false);
  assert.equal(((again.ops[0] as { ops: Op[] }).ops as { op: string }[]).filter((o) => o.op === "add_marker").length, 0);
  assert.equal(again.every, 8);
  assert.equal(again.cuts, 5, "4 s shots: all five fit in the 30 s song");
  assert.ok(Math.abs(again.shotSec - 4) < 0.05);
});
