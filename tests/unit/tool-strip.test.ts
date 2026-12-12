import assert from "node:assert/strict";
import test from "node:test";
import { STRIP_FIRST, clipTools, stripMore, stripTools, type StripSel } from "../../apps/web/src/layout/toolStrip";
import { detentHeights, keepAbove, mediaDetentHeights } from "../../apps/web/src/layout/sheet";

const ids = (o: StripSel) => stripTools(o).map((t) => t.id);

test("nothing selected: the global tools, Media and Edit always there", () => {
  assert.deepEqual(ids({ count: 0, linked: false, overlay: true }), ["media", "audio", "text", "effects", "captions", "overlay", "split", "canvas", "edit"]);
  assert.ok(!ids({ count: 0, linked: false, overlay: true }).includes("record")); // full UX pass: Voice-over opens from Audio
  assert.ok(!ids({ count: 0, linked: false, overlay: false }).includes("overlay"));
});

// M5 B0-13 (stale since lane G: Back was first, then Split and Delete): five most used first, More, and Tools (Back) last.
const all = (o: Parameters<typeof stripTools>[0]) => [...stripTools(o), ...stripMore(o)].map((t) => t.id);

test("M5 B0-13: a clip selected shows Split, Speed, Volume, Effects, Delete, then More and Tools last; the rest open from More", () => {
  const video = { count: 1, linked: true, overlay: true, sound: true, picture: true };
  assert.deepEqual(ids(video), ["split", "speed", "volume", "effects", "delete", "more", "back"]);
  assert.deepEqual(stripMore(video).map((t) => t.id), ["edit", "crop", "duplicate", "replace", "extend", "detach", "keyframe"]);
  assert.deepEqual(stripMore(video).map((t) => t.id), clipTools(video).map((t) => t.id).filter((id) => !ids(video).includes(id)), "More keeps the strip's old order");
  for (const id of ["edit", "split", "speed", "crop", "duplicate", "delete", "keyframe"]) assert.ok(all({ count: 1, linked: false, overlay: true }).includes(id as never), id);
  assert.ok(!all({ count: 1, linked: false, overlay: true }).includes("detach" as never));
  assert.ok(all({ count: 1, linked: true, overlay: true }).includes("detach"));
  assert.deepEqual(stripMore({ count: 0, linked: false, overlay: true }), []);
});

test("M5 B0-13: a clip that lacks one of the five gets Edit, Crop or Duplicate before Delete, so the row stays five", () => {
  assert.deepEqual(ids({ count: 1, linked: false, overlay: true, picture: true, still: true }), ["split", "effects", "edit", "crop", "delete", "more", "back"], "a photo: no Speed, no Volume");
  assert.deepEqual(ids({ count: 1, linked: false, overlay: true }), ["split", "speed", "effects", "edit", "delete", "more", "back"], "a silent picture");
  assert.deepEqual(ids({ count: 1, linked: false, overlay: true, sound: true, picture: false }), ["split", "speed", "volume", "beats", "delete", "more", "back"], "music: Beats in place of Effects");
});

test("M3 B-01: a clip with sound gets Volume on the strip's first screen; a silent picture does not", () => {
  assert.ok(!all({ count: 1, linked: false, overlay: true }).includes("volume" as never));
  assert.ok(!stripTools({ count: 0, linked: false, overlay: true, sound: true }).some((t) => t.id === "volume"), "nothing selected: no Volume");
  const vol = stripTools({ count: 1, linked: true, overlay: true, sound: true }).find((t) => t.id === "volume")!;
  assert.equal(vol.icon, "audio");
  assert.equal(vol.short, "strip.volume");
});

test("M4 UX-2: Effects is on the strip with nothing selected and, for a picture or title, on the clip strip's first screen", () => {
  assert.equal(ids({ count: 0, linked: false, overlay: true }).indexOf("effects"), 3, "after Text: the global tools' first screen");
  assert.ok(ids({ count: 1, linked: false, overlay: true }).indexOf("effects") < STRIP_FIRST);
  assert.ok(!all({ count: 1, linked: false, overlay: true, sound: true, picture: false }).some((t) => t === "effects"), "a sound alone has no picture to change");
});

test("every strip tool has a label key and an icon name", () => {
  for (const t of [...stripTools({ count: 0, linked: false, overlay: true }), ...stripTools({ count: 2, linked: true, overlay: true }), ...stripMore({ count: 2, linked: true, overlay: true })]) { assert.ok(t.label); assert.ok(t.icon); }
});

test("the Edit sheet opens at about 25-28 % (one whole lane, the ruler and the playhead stay in view: M2.1-UX-19) and each detent is at least as tall as the one before", () => {
  for (const vh of [568, 667, 844, 932]) {
    const h = detentHeights(vh);
    assert.ok(h.peek <= h.half && h.half <= h.full, String(vh));
    if (vh >= 640) assert.ok(h.peek < h.half && h.half < h.full, String(vh)); // a 568 px phone has room for the peek only (M3 FP-3): the sheet scrolls
    assert.ok(h.peek / vh >= 0.24 && h.peek / vh <= 0.29, `${vh}: ${h.peek}`);
  }
});

test("M3 FP-3: half and full leave the picture's floor (160 px or 40 % of its area) plus the ruler and a lane over the sheet; Media keeps r16's heights", () => {
  for (const vh of [568, 640, 664, 844, 932]) {
    const h = detentHeights(vh);
    assert.ok(vh - (56 + 68 + 12) - h.full >= keepAbove(vh) - 0.5 || h.full === h.peek, `${vh}: full ${h.full}`);
    if (h.full - h.peek >= 90) assert.ok(h.full - h.half >= 40 && h.half - h.peek >= 40, `${vh}: ${JSON.stringify(h)}`);
    const m = mediaDetentHeights(vh, undefined);
    assert.ok(m.full >= detentHeights(vh, undefined, 130).full && m.full > h.full, `${vh}: the Media sheet is not capped`);
  }
  assert.deepEqual(detentHeights(568), { peek: 160, half: 160, full: 160 });
  assert.deepEqual(detentHeights(640), { peek: 162, half: 183, full: 204 });
  assert.deepEqual(detentHeights(844), { peek: 231, half: 364, full: 404 });
});
