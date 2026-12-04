// M2.1-UX-34 (h, audit A-16): no History step is named just "Edit". Every timeline command and every operation kind has a real name.
import assert from "node:assert/strict";
import { test } from "node:test";
import en from "../../apps/web/src/i18n/en";
import { OP_LABELS, SAY_LABELS, opsLabelKey } from "../../apps/web/src/timeline/historyLabels";

const cat = en as Record<string, string>;
const bare = (s: string) => /^\s*edit\s*$/i.test(s);

test("every label in the table exists in English and is not a bare 'Edit'", () => {
  for (const [from, key] of [...Object.entries(SAY_LABELS), ...Object.entries(OP_LABELS)]) {
    assert.ok(cat[key], `${from} -> ${key} has no English text`);
    assert.ok(!bare(cat[key]!), `${from} -> ${key} reads "${cat[key]}"`);
  }
  assert.ok(cat["history.op.other"] && !bare(cat["history.op.other"]));
});

test("an unnamed overlay add (track, then clip) names both steps", () => {
  const track = { op: "add_track", sequence: "s", track: { id: "t", kind: "video", clips: [] }, index: 0 } as never;
  const clip = { op: "insert_clip", track: "t", clip: { id: "c" } } as never;
  assert.equal(opsLabelKey([track]), "history.op.add_track");
  assert.equal(opsLabelKey([clip, { op: "set_link", clip: "c", link: "l" } as never]), "history.op.insert_clip");
  assert.equal(opsLabelKey([{ op: "set_link", clip: "c", link: "l" } as never, clip]), "history.op.insert_clip"); // a ride-along does not name the step
  assert.equal(opsLabelKey({ op: "batch", ops: [{ op: "trim_out", clip: "c", end: 1 }] } as never), "history.op.trim");
  assert.equal(opsLabelKey([]), "history.op.other");
});

test("the inspector's Scale and Position edits are 'clip transform', not 'Edit'", () => {
  assert.equal(cat[OP_LABELS.set_clip_transform], "clip transform");
  assert.equal(cat["inspector.undoLabel"], "clip transform");
});
