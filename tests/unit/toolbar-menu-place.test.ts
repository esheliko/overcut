import assert from "node:assert/strict";
import test from "node:test";
import { placeMenu } from "../../apps/web/src/timeline/ToolbarMenu";

// M5P-53: a tall clip menu opens where there is room and scrolls only when the window itself is too short.
const at = (y: number, x = 600) => ({ top: y, bottom: y + 1, left: x });
test("menu placement: below, above, slid up inside the window, scroll only when taller than the window", () => {
  assert.deepEqual(placeMenu(at(100), 280, 400, 1440, 900), { left: 600, top: 101 + 4 });
  assert.deepEqual(placeMenu(at(700), 280, 400, 1440, 900), { left: 600, top: 700 - 400 - 4 });
  // 1440x900, pointer at y 620: 280 px below, 608 above, menu 700 tall: whole, slid up (was: 608 px with a scroll)
  const p = placeMenu(at(620), 280, 700, 1440, 900);
  assert.equal(p.maxHeight, undefined);
  assert.equal(p.top, 900 - 700 - 8);
  // taller than the window: top, the whole height, scroll
  assert.deepEqual(placeMenu(at(300), 280, 950, 1440, 900), { left: 600, top: 8, maxHeight: 884 });
  assert.equal(placeMenu(at(10, 1400), 280, 100, 1440, 900).left, 1440 - 280 - 8); // never off the right edge
});
