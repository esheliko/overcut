import test from "node:test";
import assert from "node:assert/strict";
import type { Clip, SpeedRamp } from "@app/engine-client";
import { addPoint, isValidRamp, paceAt, presetOf, rampOps, RAMP_PRESETS, removePoint, setPoint } from "../../apps/web/src/speed/rampModel";

const two: SpeedRamp = { points: [{ at: 0, speed: 200, smooth: true }, { at: 1000, speed: 1800 }] };

test("every preset is a ramp the engine accepts and is recognised again", () => {
  for (const p of RAMP_PRESETS) {
    assert.ok(isValidRamp({ points: p.points }), p.id);
    assert.equal(presetOf({ points: p.points }), p.id);
  }
  assert.equal(presetOf(setPoint(two, 0, { speed: 300 })), null);
  assert.equal(presetOf(null), null);
});

test("pace follows the straight line or the eased curve between points", () => {
  const line: SpeedRamp = { points: [{ at: 0, speed: 200 }, { at: 1000, speed: 1800 }] };
  assert.equal(paceAt(line, 0), 0.2);
  assert.equal(paceAt(line, 0.5), 1);
  assert.equal(paceAt(line, 1), 1.8);
  assert.equal(paceAt(two, 0.5), 1); // the eased curve crosses the middle at the middle
  assert.ok(paceAt(two, 0.1) < paceAt(line, 0.1)); // and hugs the start longer
});

test("editing keeps a ramp valid: the ends stay put, middle points stay between neighbours, pace stays in range", () => {
  const three = addPoint(two)!;
  assert.equal(three.points.length, 3);
  assert.equal(three.points[1]!.at, 500);
  assert.ok(Math.abs(three.points[1]!.speed - 1000) <= 1, "a new point sits on the curve");
  assert.ok(isValidRamp(three));
  assert.equal(setPoint(three, 0, { at: 300 }).points[0]!.at, 0);
  assert.equal(setPoint(three, 1, { at: -50 }).points[1]!.at, 1);
  assert.equal(setPoint(three, 1, { at: 5000 }).points[1]!.at, 999);
  assert.equal(setPoint(three, 1, { speed: 1 }).points[1]!.speed, 10);
  assert.equal(setPoint(three, 1, { speed: 99999 }).points[1]!.speed, 8000);
  assert.equal(setPoint(three, 2, { smooth: true }).points[2]!.smooth, undefined, "the last point never eases");
  assert.deepEqual(removePoint(three, 1)!.points.length, 2);
  assert.equal(removePoint(three, 0), null);
  assert.equal(removePoint(two, 1), null);
  let four = three;
  for (let i = 0; i < 5; i++) four = addPoint(four) ?? four;
  assert.equal(four.points.length, 4);
  assert.equal(addPoint(four), null);
  assert.ok(isValidRamp(four));
});

test("a ramp reaches every member of a linked group, and null takes it off", () => {
  const a = { id: "a" } as Clip, b = { id: "b" } as Clip;
  assert.deepEqual(rampOps([a, b], two), [{ op: "set_clip_ramp", clip: "a", ramp: two }, { op: "set_clip_ramp", clip: "b", ramp: two }]);
  assert.deepEqual(rampOps([a], null), [{ op: "set_clip_ramp", clip: "a" }]);
});

test("invalid ramps are refused", () => {
  assert.equal(isValidRamp({ points: [{ at: 0, speed: 1000 }] }), false);
  assert.equal(isValidRamp({ points: [{ at: 0, speed: 1000 }, { at: 900, speed: 1000 }] }), false);
  assert.equal(isValidRamp({ points: [{ at: 0, speed: 5 }, { at: 1000, speed: 1000 }] }), false);
  assert.equal(isValidRamp({ points: [{ at: 0, speed: 1000, smooth: true }, { at: 1000, speed: 1000, smooth: true }] }), false);
});
