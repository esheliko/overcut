import assert from "node:assert/strict";
import { test } from "node:test";
import { coveredBottom } from "../../apps/web/src/layout/sheetClearance";

// W3-6: how much of the open phone sheet the bottom tab bar (or the browser's bottom bar) covers.
const sheet = { top: 312, bottom: 776, left: 0, right: 390 };

test("a tab bar that starts above the sheet's bottom covers the difference", () => {
  assert.equal(coveredBottom(sheet, { top: 773, left: 0, right: 390 }, 844), 3);
  assert.equal(coveredBottom(sheet, { top: 720, left: 0, right: 390 }, 844), 56, "a taller bar (larger text)");
});

test("nothing covered when the bar is below the sheet or beside it (landscape side bar)", () => {
  assert.equal(coveredBottom(sheet, { top: 776, left: 0, right: 390 }, 844), 0);
  assert.equal(coveredBottom(sheet, { top: 0, left: 400, right: 480 }, 844), 0);
  assert.equal(coveredBottom(sheet, null, 844), 0);
});

test("the visible viewport's bottom edge (browser bar, keyboard) counts too; never more than the sheet", () => {
  assert.equal(coveredBottom(sheet, null, 740), 36);
  assert.equal(coveredBottom(sheet, { top: 760, left: 0, right: 390 }, 700), 76, "the larger of the two");
  assert.equal(coveredBottom(sheet, { top: 100, left: 0, right: 390 }, 844), 464, "capped at the sheet's height");
});
