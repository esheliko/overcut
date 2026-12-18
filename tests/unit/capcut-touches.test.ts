import test from "node:test";
import assert from "node:assert/strict";
import { DETENT, detentValue } from "../../apps/web/src/inspector/touchSlide";
import { panDetent } from "../../apps/web/src/timeline/touch";
import { isIos } from "../../apps/web/src/timeline/haptics";
import { snapRotation } from "../../apps/web/src/inspector/transformModel";

test("CapCut touches: a slow drag holds a cut on the centred playhead, then lets go past the snap distance", () => {
  const pps = 50, offset = 100, px = 8; // time under the line = (scroll + offset) / pps
  const starts = [0, 4, 9], ends = [4, 9, 12];
  const at = (sec: number) => sec * pps - offset; // the scroll that puts `sec` under the line
  // 3 px short of the 4 s cut: held exactly on it
  assert.deepEqual(panDetent(at(4) - 3, pps, offset, starts, ends, 3, 12, px), { x: at(4), cut: 4 });
  assert.deepEqual(panDetent(at(4) + px, pps, offset, starts, ends, 3, 12, px), { x: at(4), cut: 4 }, "inclusive at the snap distance");
  assert.deepEqual(panDetent(at(4) + px + 1, pps, offset, starts, ends, 3, 12, px), { x: at(4) + px + 1, cut: null }, "past it the content follows the finger");
  assert.deepEqual(panDetent(at(0) + 2, pps, offset, [], [], 0, 12, px), { x: at(0), cut: 0 }, "0:00 holds");
  assert.deepEqual(panDetent(at(12) - 5, pps, offset, [], [], 0, 12, px), { x: at(12), cut: 12 }, "the project's end holds");
  assert.deepEqual(panDetent(at(6), pps, offset, starts, ends, 3, 12, px), { x: at(6), cut: null }, "mid-clip: no pull");
  assert.deepEqual(panDetent(at(4) - 3, pps, offset, starts, ends, 3, 12, 0), { x: at(4) - 3, cut: null }, "snapping off: no detent");
  // two cuts in range: the nearer wins
  assert.equal(panDetent(at(4.15), pps, offset, [4, 4.2], [4.2, 5], 2, 5, 8).cut, 4.2);
});

test("CapCut touches: sliders stick at their default within DETENT of the range, only for a default inside the range", () => {
  const span = 400 - 1;
  assert.equal(detentValue(100 + DETENT * span - 0.01, 100, 1, 400), 100);
  assert.equal(detentValue(100 - DETENT * span + 0.01, 100, 1, 400), 100);
  assert.equal(detentValue(100 + DETENT * span + 1, 100, 1, 400), 100 + DETENT * span + 1);
  assert.equal(detentValue(98, 100, 0, 100), 98, "a default at the end of the range does not pull (the clamp holds there)");
  assert.equal(detentValue(3, Number.NaN, -180, 180), 3, "no data-detent: no pull");
  assert.equal(detentValue(-5, 0, -180, 180), 0, "rotation 0 holds within 7.2 degrees");
});

test("CapCut touches: the iPhone tick is only for iOS, iPadOS included", () => {
  assert.equal(isIos("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15", 5), true);
  assert.equal(isIos("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.1 Safari/605.1.15", 5), true, "iPadOS asks for the desktop site");
  assert.equal(isIos("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.1 Safari/605.1.15", 0), false, "a Mac");
  assert.equal(isIos("Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36", 5), false);
});

test("CapCut touches: a two-finger twist lands on a right angle from a wider window than the mouse handle", () => {
  assert.equal(snapRotation(4.5, false), 4.5, "the handle keeps 3 degrees");
  assert.equal(snapRotation(4.5, false, 5), 0);
  assert.equal(snapRotation(85.5, false, 5), 90);
  assert.equal(snapRotation(84, false, 5), 84);
});
