import assert from "node:assert/strict";
import { test } from "node:test";
import { detentHeights, phoneToolHeights } from "../../apps/web/src/layout/sheet";

// Editing polish round 2 (EP-12): a phone tool sheet lies over the tool strip and opens at "half", which reaches up to the ruler and one lane under the
// player row, so the picture keeps its size and the panel gets the timeline's room.
test("EP-12: half is the room under the player row less the ruler and a lane; peek is smaller, full gives the picture's spare room", () => {
  // 360 x 640: player row ends at 307, the strip is 71 px, the picture can give 31 px down to its floor; keep = ruler 30 + lane 60 + 1.
  const h = phoneToolHeights(640, 71, 640 - 307, 31, 91);
  assert.equal(h.half, 242);
  assert.ok(h.peek <= h.half - 40 && h.peek >= 120, `peek ${h.peek}`);
  assert.equal(h.full, h.half + 40); // the give is under 40 px: full is still a step up
  assert.equal(phoneToolHeights(844, 71, 844 - 386, 110, 91).full, 844 - 386 - 91 + 110);
  // Before anything was measured: the older half plus the strip, never below the peek.
  const cold = phoneToolHeights(640, 71, 0, 0, 91);
  assert.equal(cold.half, detentHeights(640).half + 71);
  assert.ok(cold.peek < cold.half);
  // A short phone: half never drops below 160 px of panel.
  assert.ok(phoneToolHeights(568, 71, 568 - 300, 0, 91).half >= 160);
});
