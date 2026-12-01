import assert from "node:assert/strict";
import { test } from "node:test";
import { fixtureProject } from "../../apps/web/src/timeline/fixture";
import { closeSelectedGapOps, gapAt, gapSelection, liveGap, pictureGaps } from "../../apps/web/src/timeline/gaps";
import { buildScene, TICKS_PER_SECOND } from "../../apps/web/src/timeline/scene";

// T2-06: "Show first gap" selects the gap, Delete closes it on the main track with linked partners following.
const holed = () => {
  const p = fixtureProject({ tracks: 1, clipsPerTrack: 2, clipSec: 4 });
  const c = p.sequences[0]!.tracks[0]!.clips;
  c[1]!.start = c[0]!.start + c[0]!.duration + 2 * TICKS_PER_SECOND; // a 2 s hole
  return p;
};

test("a gap is found by time and survives an edit that resizes it", () => {
  const p = holed();
  const s = buildScene(p);
  const g = pictureGaps(s)[0]!;
  assert.deepEqual(gapAt(s, (g.start + g.end) / 2), g);
  assert.equal(gapAt(s, g.start - 0.5), null);
  p.sequences[0]!.tracks[0]!.clips[1]!.start -= TICKS_PER_SECOND; // the hole shrinks to 1 s: the selection follows it
  const s2 = buildScene(p);
  assert.ok(Math.abs(liveGap(s2, g)!.end - liveGap(s2, g)!.start - 1) < 0.01);
  p.sequences[0]!.tracks[0]!.clips[1]!.start -= TICKS_PER_SECOND; // filled: nothing is selected any more
  assert.equal(liveGap(buildScene(p), g), null);
});

test("closing the selected gap is one linked close_gap in its middle; nothing for a locked track or a filled gap", () => {
  const p = holed();
  const s = buildScene(p);
  const g = pictureGaps(s)[0]!;
  const ops = closeSelectedGapOps(s, 0, g);
  assert.equal(ops.length, 1);
  const op = ops[0]!;
  assert.equal(op.op, "close_gap");
  if (op.op === "close_gap") {
    assert.equal(op.links, true);
    assert.equal(op.track, s.trackId[0]);
    assert.ok(op.at > g.start * TICKS_PER_SECOND && op.at < g.end * TICKS_PER_SECOND);
  }
  assert.deepEqual(closeSelectedGapOps(s, 0, null), []);
  assert.deepEqual(closeSelectedGapOps(s, -1, g), []);
  s.trackLocked[0] = 1;
  assert.deepEqual(closeSelectedGapOps(s, 0, g), []);
});

test("the gap store notifies once per change", () => {
  let n = 0;
  const off = gapSelection.subscribe(() => { n++; });
  gapSelection.set({ start: 1, end: 2 });
  gapSelection.set({ start: 1, end: 2 });
  gapSelection.set(null);
  off();
  assert.equal(n, 2);
  assert.equal(gapSelection.get(), null);
});
