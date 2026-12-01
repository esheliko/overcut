import test from "node:test";
import assert from "node:assert/strict";
import { centreScroll, centreTime, centreX, clampScroll, maxScrollX, minScrollX, revealTime, timeToX, wantsCentre, xToTime, zoomCentre, zoomKeeping, type View } from "../../apps/web/src/timeline/view";

// Centre-playhead mode (T2-05, issue #250): a 390 px phone canvas with the compact header column.
const phone = (over: Partial<View> = {}): View => ({ pps: 40, scrollX: 0, scrollY: 0, width: 390, height: 300, gutter: 60, compact: true, centre: true, ...over });

test("centre mode is for touch screens narrower than 560 px only", () => {
  assert.equal(wantsCentre(390, true), true);
  assert.equal(wantsCentre(393, true), true);
  assert.equal(wantsCentre(844, true), false); // a phone in landscape keeps the free playhead
  assert.equal(wantsCentre(390, false), false); // a narrow desktop window keeps it too
});

test("time <-> x with a centred playhead: the centre line is the middle of the clip area", () => {
  const v = phone();
  assert.equal(centreX(v), 60 + 165);
  for (const sec of [0, 0.5, 3.25, 120]) {
    v.scrollX = centreScroll(v, sec);
    assert.ok(Math.abs(timeToX(v, sec) - centreX(v)) < 1e-9);
    assert.ok(Math.abs(centreTime(v) - sec) < 1e-9);
    assert.ok(Math.abs(xToTime(v, timeToX(v, sec + 1)) - (sec + 1)) < 1e-9);
  }
});

test("tick 0 and the end can both sit under the centre line (lead and tail of half a viewport)", () => {
  const v = phone();
  assert.equal(minScrollX(v), -165);
  v.scrollX = -1000;
  clampScroll(v, 10, 2);
  assert.equal(v.scrollX, -165);
  assert.equal(centreTime(v), 0);
  v.scrollX = 1e6;
  clampScroll(v, 10, 2);
  assert.equal(v.scrollX, maxScrollX(v, 10));
  assert.ok(Math.abs(centreTime(v) - 10) < 1e-9);
  // the free model is unchanged: scroll stays >= 0
  const d = phone({ centre: false, scrollX: -50 });
  clampScroll(d, 10, 2);
  assert.equal(d.scrollX, 0);
});

test("pinch zoom anchors on the playhead, wherever the fingers are", () => {
  const v = phone();
  v.scrollX = centreScroll(v, 7.3);
  for (const pps of [80, 400, 3, 0.5, 1200]) {
    zoomCentre(v, pps);
    assert.ok(Math.abs(centreTime(v) - 7.3) < 1e-9, `pps ${pps}`);
    assert.ok(Math.abs(timeToX(v, 7.3) - centreX(v)) < 1e-6);
  }
});

test("zoom from the slider and reveal keep the playhead centred", () => {
  const v = phone();
  zoomKeeping(v, 120, 4);
  assert.ok(Math.abs(timeToX(v, 4) - centreX(v)) < 1e-6);
  revealTime(v, 0);
  assert.equal(v.scrollX, minScrollX(v));
});
