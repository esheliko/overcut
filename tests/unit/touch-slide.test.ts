import test from "node:test";
import assert from "node:assert/strict";
import { intentOf, slideValue, SLOP } from "../../apps/web/src/inspector/touchSlide";

test("a touch edits only after a clear sideways move; a vertical swipe is a scroll", () => {
  assert.equal(intentOf(0, 0), "pending");
  assert.equal(intentOf(SLOP - 1, 2), "pending"); // jitter while the finger lands
  assert.equal(intentOf(4, SLOP), "scroll"); // the owner's case: scrolling the panel over a slider or number
  assert.equal(intentOf(-SLOP, -SLOP), "scroll"); // a 45 degree swipe is not an edit
  assert.equal(intentOf(SLOP, 2), "edit");
  assert.equal(intentOf(-SLOP - 5, 3), "edit");
  assert.equal(intentOf(SLOP + 2, SLOP - 1), "pending"); // diagonal: undecided until clear
  assert.equal(intentOf(2 * SLOP, 2 * SLOP - 5), "scroll");
});

test("a touch slide moves the value relative to where it was, snapped and clamped", () => {
  assert.equal(slideValue(50, 0, 200, 0, 100, 1), 50); // no jump on contact
  assert.equal(slideValue(50, 20, 200, 0, 100, 1), 60);
  assert.equal(slideValue(50, -300, 200, 0, 100, 1), 0);
  assert.equal(slideValue(-180, 400, 200, -180, 180, 1), 180);
  assert.equal(slideValue(0, 13, 100, -1, 1, 0.1), 0.3);
  assert.equal(slideValue(10, 5, 0, 0, 100, 1), 10); // a track with no width does not move
});
