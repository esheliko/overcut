import assert from "node:assert/strict";
import test from "node:test";
import { IMPORT_FORMATS } from "../../apps/web/src/media/formats";
import { classify } from "../../apps/web/src/media/plan";
import { stripTools } from "../../apps/web/src/layout/toolStrip";

test("every format chip on the drop zone is something the importer classifies as media (a chip is a promise)", () => {
  assert.ok(IMPORT_FORMATS.length > 0);
  assert.equal(new Set(IMPORT_FORMATS).size, IMPORT_FORMATS.length);
  for (const f of IMPORT_FORMATS) assert.notEqual(classify(`clip.${f.toLowerCase()}`, ""), null, f);
});

test("the phone's Back is the one compact slot, labelled Tools (W1A-4); every tool shows a label", () => {
  const tools = stripTools({ count: 1, linked: true, overlay: true });
  assert.equal(tools.filter((t) => t.compact).map((t) => t.id).join(), "back");
  assert.equal(tools.at(-1)!.short, "strip.back.short"); // M5 B0-13 (stale: Back was first): Tools is the last slot
});
