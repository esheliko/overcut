import assert from "node:assert/strict";
import { test } from "node:test";
import { nextRegion, REGIONS } from "../../apps/web/src/a11y/regions";

test("F6 regions: order is top bar, media, preview, timeline, details", () => {
  assert.deepEqual(REGIONS, [".topbar", '[data-testid="panel-tool"]', '[data-testid="panel-preview"]', '[data-testid="panel-timeline"]', '[data-testid="panel-inspector"]']);
});

test("F6 / Shift+F6 step through the shown regions and wrap", () => {
  assert.equal(nextRegion(-1, 5, false), 0); // focus outside every region: F6 goes to the first
  assert.equal(nextRegion(-1, 5, true), 4); // Shift+F6 to the last
  assert.equal(nextRegion(0, 5, false), 1);
  assert.equal(nextRegion(4, 5, false), 0);
  assert.equal(nextRegion(0, 5, true), 4);
  assert.equal(nextRegion(3, 5, true), 2);
  assert.equal(nextRegion(0, 1, false), 0); // one region shown (a phone with every sheet closed)
  assert.equal(nextRegion(-1, 0, false), -1); // none shown: nothing to do
});
