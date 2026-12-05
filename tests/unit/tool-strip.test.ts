import assert from "node:assert/strict";
import test from "node:test";
import { stripTools } from "../../apps/web/src/layout/toolStrip";
import { detentHeights } from "../../apps/web/src/layout/sheet";

const ids = (o: { count: number; linked: boolean; overlay: boolean }) => stripTools(o).map((t) => t.id);

test("nothing selected: the global tools, Media and Edit always there", () => {
  assert.deepEqual(ids({ count: 0, linked: false, overlay: true }), ["media", "audio", "text", "captions", "overlay", "split", "canvas", "edit"]);
  assert.ok(!ids({ count: 0, linked: false, overlay: false }).includes("overlay"));
});

test("a clip selected: back first, then the clip's tools; Detach only for a linked clip", () => {
  const alone = ids({ count: 1, linked: false, overlay: true });
  assert.equal(alone[0], "back");
  for (const id of ["edit", "split", "speed", "crop", "duplicate", "delete", "keyframe"]) assert.ok(alone.includes(id as never), id);
  // r15 PHONE-6: Split and Delete sit in the first visible slots, right after the compact Back.
  assert.deepEqual(alone.slice(0, 3), ["back", "split", "delete"]);
  assert.ok(!alone.includes("detach" as never));
  assert.ok(ids({ count: 1, linked: true, overlay: true }).includes("detach"));
});

test("M3 B-01: a clip with sound gets Volume right after Delete (in the strip's first screen); a silent picture does not", () => {
  const sound = stripTools({ count: 1, linked: false, overlay: true, sound: true }).map((t) => t.id);
  assert.deepEqual(sound.slice(0, 4), ["back", "split", "delete", "volume"]);
  assert.ok(!ids({ count: 1, linked: false, overlay: true }).includes("volume" as never));
  assert.ok(!stripTools({ count: 0, linked: false, overlay: true, sound: true }).some((t) => t.id === "volume"), "nothing selected: no Volume");
  const vol = stripTools({ count: 1, linked: true, overlay: true, sound: true }).find((t) => t.id === "volume")!;
  assert.equal(vol.icon, "audio");
  assert.equal(vol.short, "strip.volume");
});

test("every strip tool has a label key and an icon name", () => {
  for (const t of [...stripTools({ count: 0, linked: false, overlay: true }), ...stripTools({ count: 2, linked: true, overlay: true })]) { assert.ok(t.label); assert.ok(t.icon); }
});

test("the Edit sheet opens at about 25-28 % (one whole lane, the ruler and the playhead stay in view: M2.1-UX-19) and each detent is taller than the one before", () => {
  for (const vh of [568, 667, 844, 932]) {
    const h = detentHeights(vh);
    assert.ok(h.peek < h.half && h.half < h.full, String(vh));
    assert.ok(h.peek / vh >= 0.24 && h.peek / vh <= 0.29, `${vh}: ${h.peek}`);
  }
});
