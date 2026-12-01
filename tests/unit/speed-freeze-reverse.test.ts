import test from "node:test";
import assert from "node:assert/strict";
import type { DecodedFrame, FrameStream, MediaHandle, Project } from "@app/engine-client";
import { ReverseReader, reverseChunk } from "@app/engine-client";
import { freezeAtFrame, freezeOps, frameTicks, loopOps, playTarget, reverseOps, sourceAt } from "../../apps/web/src/inspector/speedModel";

const S = 705_600_000;
const clip = (id: string, start: number, dur: number, extra: Record<string, unknown> = {}) => ({ id, media: "v", start, source_in: 0, duration: dur, speed: { num: 1, den: 1 }, ...extra });
const linked = (): Project =>
  ({
    media: [{ id: "v", kind: "video" }],
    sequences: [{ tracks: [
      { id: "V1", kind: "video", locked: false, clips: [clip("a", 0, 10 * S, { link: "L", source_in: 2 * S }), clip("n", 10 * S, 5 * S)] },
      { id: "A1", kind: "audio", locked: false, clips: [clip("b", 0, 10 * S, { link: "L", source_in: 2 * S })] },
    ] }],
  }) as unknown as Project;
const ids = () => { let n = 0; return () => `id${++n}`; };

test("sourceAt mirrors the engine: forward, reversed (mirrored window) and frozen", () => {
  assert.equal(sourceAt({ source_in: 100, speed: { num: 3, den: 2 } }, 5), 107);
  // Reversed window [10, 40) stored as source_in -40: the first tick shows tick 39, the last shows 10.
  assert.equal(sourceAt({ source_in: -40, speed: { num: 1, den: 1 }, reverse: true }, 0), 39);
  assert.equal(sourceAt({ source_in: -40, speed: { num: 1, den: 1 }, reverse: true }, 29), 10);
  assert.equal(sourceAt({ source_in: 7, speed: { num: 0, den: 1 } }, 123456), 7);
});

test("freeze at the playhead: split picture and sound, then ONE insert of a speed-0 hold (later clips and sound move)", () => {
  const p = linked();
  const t = playTarget(p, new Set(["b"]))!; // the sound selected: the picture is still found
  assert.equal(t.pic?.id, "a");
  const ops = freezeOps(p, t.pic!, t.picTrack!, 4 * S, 2 * S, ids())!;
  assert.equal(ops.length, 1);
  const batch = ops[0] as { op: "batch"; ops: { op: string; [k: string]: unknown }[] };
  assert.deepEqual(batch.ops.map((o) => [o.op, o.clip ?? null]), [["split", "a"], ["split", "b"], ["insert_edit", null]]);
  assert.equal(batch.ops[0]!.new_link, batch.ops[1]!.new_link, "the right halves stay linked to each other");
  const ins = batch.ops[2] as unknown as { at: number; clips: { track: string; clip: { speed: unknown; source_in: number; duration: number; link?: string } }[] };
  assert.equal(ins.at, 4 * S);
  assert.deepEqual(ins.clips[0]!.clip.speed, { num: 0, den: 1 });
  assert.equal(ins.clips[0]!.clip.source_in, 6 * S, "holds the frame at the playhead");
  assert.equal(ins.clips[0]!.clip.duration, 2 * S);
  assert.equal(ins.clips[0]!.clip.link, undefined, "the hold has no sound");
  // At the clip start nothing is split; off the clip nothing happens.
  const atStart = freezeOps(p, t.pic!, t.picTrack!, 0, S, ids())![0] as { ops: { op: string }[] };
  assert.deepEqual(atStart.ops.map((o) => o.op), ["insert_edit"]);
  assert.equal(freezeOps(p, t.pic!, t.picTrack!, 12 * S, S, ids()), null);
});

test("freeze of a reversed or 3/2x clip lands on an exact tick and holds the picture shown there", () => {
  const p = linked();
  const pic = { ...p.sequences[0]!.tracks[0]!.clips[0]!, speed: { num: 3, den: 2 }, reverse: true, source_in: -17 * S };
  const ops = freezeOps(p, pic, "V1", 3 * S + 1, S, ids())![0] as { ops: { op: string; at?: number; clips?: { clip: { source_in: number } }[] }[] };
  const ins = ops.ops.at(-1)!;
  assert.equal(ins.at! % 2, 0, "moved back to a tick 3/2x reads exactly");
  assert.equal(ins.clips![0]!.clip.source_in, sourceAt(pic, ins.at!));
});

test("a frozen clip offers no freeze; reverse is one linked op", () => {
  const p = linked();
  const pic = { ...p.sequences[0]!.tracks[0]!.clips[0]!, speed: { num: 0, den: 1 } };
  assert.equal(freezeOps(p, pic, "V1", S, S, ids()), null);
  assert.deepEqual(reverseOps(playTarget(p, new Set(["a"]))!.group, true), [{ op: "set_clip_reverse", clip: "a", reverse: true, links: true }]);
});

test("loop: one insert per repeat right after the clip, picture and sound together, the last part cut", () => {
  const p = linked();
  const group = playTarget(p, new Set(["a"]))!.group;
  const ops = loopOps(p, group, 2.5, ids())![0] as { ops: { op: string; at: number; clips: { track: string; clip: { id: string; start: number; duration: number; source_in: number; link?: string } }[] }[] };
  assert.deepEqual(ops.ops.map((o) => [o.at, o.clips.map((c) => [c.track, c.clip.duration])]), [
    [10 * S, [["V1", 10 * S], ["A1", 10 * S]]],
    [20 * S, [["V1", 5 * S], ["A1", 5 * S]]],
  ]);
  for (const o of ops.ops) {
    assert.ok(o.clips.every((c) => c.clip.source_in === 2 * S), "each repeat reads the same source range");
    assert.equal(o.clips[0]!.clip.link, o.clips[1]!.clip.link);
    assert.notEqual(o.clips[0]!.clip.link, "L");
  }
  for (const bad of [1, 0.5, 21, NaN]) assert.equal(loopOps(p, group, bad, ids()), null, String(bad));
});

// ---- the reverse reader, against a fake decoder that counts seeks and frames decoded ----

function fakeMedia(frames: number, gop: number) {
  const counts = { seeks: 0, decoded: 0, open: 0 };
  const frame = (index: number): DecodedFrame => {
    counts.open++;
    return { kind: "cpu", rgba: new Uint8Array(0), index, ptsTicks: index, width: 4, height: 4, release: () => void counts.open-- };
  };
  const media = {
    info: { video: { width: 1920, height: 1080 } },
    stream(start: number): FrameStream {
      counts.seeks++;
      let i = Math.floor(start / gop) * gop; // decodes from the keyframe, returns from `start`
      return {
        async next() {
          while (i < start) { counts.decoded++; i++; }
          if (i >= frames) return null;
          counts.decoded++;
          return frame(i++);
        },
        buffered: () => 0,
        close() {},
      };
    },
  } as unknown as MediaHandle;
  return { media, counts };
}

test("reverse reader: steady backward play decodes each frame about once, one seek per chunk, bounded cache", async () => {
  const { media, counts } = fakeMedia(300, 30);
  const r = new ReverseReader(media, 30);
  for (let i = 299; i >= 0; i--) {
    const f = await r.frame(i);
    assert.equal(f?.index, i);
  }
  await new Promise((res) => setTimeout(res, 0));
  assert.ok(counts.seeks <= 11, `seeks ${counts.seeks}`);
  assert.ok(counts.decoded <= 300 * 1.2, `decoded ${counts.decoded} for 300 frames`);
  assert.ok(r.stats.peakHeld <= 60, `peak ${r.stats.peakHeld}`);
  assert.equal(r.stats.misses, 1, "only the first frame waits");
  r.close();
  assert.equal(counts.open, 0, "every frame is released");
});

test("reverse reader: a jump restarts, chunk 1 holds one picture (freeze), chunk size follows the memory budget", async () => {
  const { media, counts } = fakeMedia(100, 10);
  const r = new ReverseReader(media, 1);
  for (let k = 0; k < 20; k++) assert.equal((await r.frame(42))?.index, 42);
  assert.equal(counts.seeks, 1, "a freeze decodes its picture once");
  assert.equal(r.stats.peakHeld, 1);
  r.close();
  const j = new ReverseReader(media, 8);
  await j.frame(90);
  await j.frame(20);
  assert.equal(j.stats.misses, 2);
  j.close();
  assert.equal(counts.open, 0);
  assert.equal(reverseChunk(96 * 1024 * 1024, 1920, 1080), 16);
  assert.equal(reverseChunk(1, 1920, 1080), 8);
  assert.equal(reverseChunk(1e12, 1920, 1080), 60);
});

test("FP-1: the Speed tab's freeze reads the playhead as a FRAME (5.8 s at 30 fps = frame 174), never as ticks", () => {
  const p = linked();
  (p.sequences[0] as unknown as { frame_rate: { num: number; den: number } }).frame_rate = { num: 30, den: 1 };
  const t = playTarget(p, new Set(["a"]))!;
  const batch = (freezeAtFrame(p, t.pic!, t.picTrack!, 174, 2 * S, ids())![0] as { ops: { op: string; at: number; clips?: { clip: { source_in: number; duration: number } }[] }[] }).ops;
  assert.deepEqual(batch.map((o) => o.op), ["split", "split", "insert_edit"]);
  const at = (174 * S) / 30;
  assert.ok(batch.every((o) => o.at === at), "split and hold at 5.8 s, not a few ticks after the start");
  assert.equal(batch[2]!.clips![0]!.clip.source_in, 2 * S + at, "the hold shows the picture at the playhead");
  // No piece is shorter than a frame: the left halves are 5.8 s long, the right halves 4.2 s.
  assert.ok(at >= S / 30 && 10 * S - at >= S / 30);
  // 29.97 fps: the frame start is floored like the preview's evaluation.
  (p.sequences[0] as unknown as { frame_rate: { num: number; den: number } }).frame_rate = { num: 30000, den: 1001 };
  assert.equal((frameTicks(p, 100)), Math.floor((100 * S * 1001) / 30000));
});
