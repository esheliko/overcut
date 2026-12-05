import assert from "node:assert/strict";
import test from "node:test";
import { stripTools } from "../../apps/web/src/layout/toolStrip";
import { detentHeights, KEEP_ABOVE, mediaDetentHeights } from "../../apps/web/src/layout/sheet";

const ids = (o: { count: number; linked: boolean; overlay: boolean }) => stripTools(o).map((t) => t.id);

test("nothing selected: the global tools, Media and Edit always there", () => {
  assert.deepEqual(ids({ count: 0, linked: false, overlay: true }), ["media", "audio", "text", "captions", "record", "overlay", "split", "canvas", "edit"]);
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

test("M3 W5 (B-07): half and full leave KEEP_ABOVE px over the sheet for the picture, the ruler and a lane; half stays 40 px under full; Media keeps r16's heights", () => {
  for (const vh of [568, 640, 664, 844, 932]) {
    const h = detentHeights(vh);
    assert.ok(vh - (56 + 68 + 12) - h.full <= KEEP_ABOVE || h.full === h.peek + 80, `${vh}: full ${h.full}`);
    assert.ok(h.full - h.half >= 40 && h.half - h.peek >= 40, `${vh}: ${JSON.stringify(h)}`);
    const m = mediaDetentHeights(vh, undefined);
    assert.ok(m.full >= detentHeights(vh, undefined, 130).full && m.full > h.full, `${vh}: the Media sheet is not capped`);
  }
  assert.deepEqual(detentHeights(568), { peek: 160, half: 220, full: 260 });
  assert.deepEqual(detentHeights(844), { peek: 231, half: 464, full: 508 });
});
