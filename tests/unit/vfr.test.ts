import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { buildFrameTable, frameIndexAt } from "../../packages/engine-client/src/decode/frames";
import { frameAt, vfrTolerance, VFR_TOLERANCE_CAP_TICKS, VFR_TOLERANCE_CAP_US } from "../../packages/engine-client/src/decode/vfr";
import { frameIndexAtTicks } from "../../packages/engine-client/src/native-media";
import { frameIndexIn } from "../../apps/web/src/preview/nativeMedia";

/** ADR 0017: the TypeScript lookup (web decoder, desktop handle, desktop preview Worker) agrees with `app-media`'s `FrameTable`. */
const T = 705_600_000;
const contract = JSON.parse(readFileSync("tests/fixtures/vfr-contract.json", "utf8")) as { cases: { name: string; pts_us: number[]; tolerance_us: number; queries: [number, number][] }[] };
const usToTicks = (us: number) => (us * 3528) / 5; // exact: the contract's pts are multiples of 5 us

test("every backend's lookup gives the contract's picture for every query", () => {
  for (const c of contract.cases) {
    const web = buildFrameTable(c.pts_us.map((ts, i) => ({ offset: 0, size: 1, key: i === 0, ts, dur: 1 })));
    assert.equal(web.tolUs, c.tolerance_us, c.name);
    const ticks = [...c.pts_us].sort((a, b) => a - b).map(usToTicks);
    const tol = vfrTolerance(ticks, VFR_TOLERANCE_CAP_TICKS);
    for (const [t, want] of c.queries) {
      assert.equal(frameIndexAt(web, t), want, `${c.name}: web at ${t}`);
      assert.equal(frameIndexAtTicks(ticks, t, tol), want, `${c.name}: desktop at ${t}`);
      assert.equal(frameIndexIn(ticks, t, tol), want, `${c.name}: desktop Worker at ${t}`);
    }
  }
});

test("FMT-5: stepping the 30 fps grid over a millisecond-timescale clip shows a new picture every step (it repeated one every third step)", () => {
  const j = JSON.parse(readFileSync("tests/fixtures/vfr-step.json", "utf8")) as { pts_ms: number[] };
  const table = buildFrameTable(j.pts_ms.map((m, i) => ({ offset: 0, size: 1, key: i % 30 === 0, ts: m * 1000, dur: 1 })));
  const shown = Array.from({ length: 150 }, (_, n) => frameIndexAt(table, Math.floor((n * T) / 30)));
  assert.deepEqual(shown, Array.from({ length: 150 }, (_, n) => n));
  // The old rule (no tolerance) is the bug: picture 2 is stored at 67 ms, after the grid time 66.67 ms.
  assert.equal(frameAt(table.pts, Math.floor((2 * T) / 30 * 10 / 7056), 0), 1);
});

test("the tolerance is a quarter of the median step, capped at 4 ms, and never picks a real neighbour", () => {
  assert.equal(vfrTolerance([0, 33_333, 66_667, 100_000], VFR_TOLERANCE_CAP_US), 4_000);
  assert.equal(vfrTolerance([0, 10_000, 20_000], VFR_TOLERANCE_CAP_US), 2_500);
  assert.equal(vfrTolerance([0], VFR_TOLERANCE_CAP_US), 0);
  const p60 = Array.from({ length: 60 }, (_, i) => Math.round((i * 1e6) / 60));
  const tol = vfrTolerance(p60, VFR_TOLERANCE_CAP_US);
  for (let n = 0; n < 30; n++) assert.equal(frameAt(p60, Math.floor((n * 1e6) / 30), tol), 2 * n);
});
