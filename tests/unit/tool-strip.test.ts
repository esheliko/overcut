import assert from "node:assert/strict";
import test from "node:test";
import { STRIP_FIRST, clipTools, stripMore, stripTools, type StripSel } from "../../apps/web/src/layout/toolStrip";
import { detentHeights, keepAbove, mediaDetentHeights } from "../../apps/web/src/layout/sheet";

const ids = (o: StripSel) => stripTools(o).map((t) => t.id);

// M5 lane N (M5A-29, stale since: nine tools scrolled and "Captio" was cut at 360 px): six tools and More; Edit and Add as overlay open from More; Split is in the timeline's bar.
// M5 lane AG (stale since: More held Edit and the overlay only): Blank space is More's first row.
test("nothing selected: six global tools and More, Media first; Blank space, Edit and the overlay under More", () => {
  assert.deepEqual(ids({ count: 0, linked: false, overlay: true }), ["media", "audio", "text", "effects", "captions", "canvas", "more"]);
  assert.deepEqual(stripMore({ count: 0, linked: false, overlay: true }).map((t) => t.id), ["blank", "edit", "overlay"]);
  assert.deepEqual(stripMore({ count: 0, linked: false, overlay: false }).map((t) => t.id), ["blank", "edit"]);
  assert.ok(!ids({ count: 0, linked: false, overlay: true }).includes("record")); // full UX pass: Voice-over opens from Audio
  assert.ok(!ids({ count: 0, linked: false, overlay: false }).includes("overlay"));
});

// M5 B0-13 (stale since lane G: Back was first, then Split and Delete): five most used first, More, and Tools (Back) last.
const all = (o: Parameters<typeof stripTools>[0]) => [...stripTools(o), ...stripMore(o)].map((t) => t.id);

// M5 lane N (M5A-1, stale since: Speed was second): Length takes Speed's place, Speed is More's first tool.
test("M5 B0-13 / M5A-1: a clip selected shows Split, Length, Volume, Effects, Delete, then More and Tools last; the rest open from More", () => {
  const video = { count: 1, linked: true, overlay: true, sound: true, picture: true };
  assert.deepEqual(ids(video), ["split", "length", "volume", "effects", "delete", "more", "back"]);
  assert.deepEqual(stripMore(video).map((t) => t.id), ["speed", "edit", "crop", "duplicate", "replace", "extend", "detach", "keyframe"]);
  assert.deepEqual(stripMore(video).map((t) => t.id), clipTools(video).map((t) => t.id).filter((id) => !ids(video).includes(id)), "More keeps the strip's old order");
  for (const id of ["edit", "split", "speed", "crop", "duplicate", "delete", "keyframe"]) assert.ok(all({ count: 1, linked: false, overlay: true }).includes(id as never), id);
  assert.ok(!all({ count: 1, linked: false, overlay: true }).includes("detach" as never));
  assert.ok(all({ count: 1, linked: true, overlay: true }).includes("detach"));
});

test("M5 B0-13: a clip that lacks one of the five gets Speed, Edit, Crop or Duplicate before Delete, so the row stays five", () => {
  assert.deepEqual(ids({ count: 1, linked: false, overlay: true, picture: true, still: true }), ["split", "length", "effects", "edit", "delete", "more", "back"], "a photo: no Speed, no Volume");
  assert.deepEqual(ids({ count: 1, linked: false, overlay: true }), ["split", "length", "effects", "edit", "delete", "more", "back"], "a silent picture: Speed is under More like for every clip (M5F-9)");
  assert.deepEqual(ids({ count: 1, linked: false, overlay: true, sound: true, picture: false }), ["split", "length", "volume", "beats", "delete", "more", "back"], "music: Beats in place of Effects");
});

test("M3 B-01: a clip with sound gets Volume on the strip's first screen; a silent picture does not", () => {
  assert.ok(!all({ count: 1, linked: false, overlay: true }).includes("volume" as never));
  assert.ok(!stripTools({ count: 0, linked: false, overlay: true, sound: true }).some((t) => t.id === "volume"), "nothing selected: no Volume");
  const vol = stripTools({ count: 1, linked: true, overlay: true, sound: true }).find((t) => t.id === "volume")!;
  assert.equal(vol.icon, "volume"); // M5F-8: a speaker, not the music note that reads as "add music"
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

test("M5 lane N (M5A-18): a fling coasts at most FLING_VMAX * tau and rests on a cut it ends near", async () => {
  const { flingRest, FLING_VMAX, FLING_TAU_MS, FLING_SNAP_PX } = await import("../../apps/web/src/timeline/touch");
  const pps = 50, offset = 100;
  const far = flingRest(0, 99, pps, offset, []);
  assert.equal(far.x, FLING_VMAX * FLING_TAU_MS, "capped");
  assert.equal(far.cut, false);
  // Lands at (0 + 1 * 160 + 100) / 50 = 5.2 s; a cut at 5 s is 10 px away: rest on it.
  const near = flingRest(0, 1, pps, offset, [2, 5, 12]);
  assert.deepEqual(near, { x: 5 * pps - offset, cut: true });
  // A cut further than FLING_SNAP_PX away is left alone.
  const none = flingRest(0, 1, pps, offset, [5.2 + (FLING_SNAP_PX + 5) / pps]);
  assert.equal(none.cut, false);
  assert.equal(flingRest(500, -1, pps, offset, []).x, 500 - FLING_TAU_MS, "leftwards too");
  // FU-27: a normal flick (0.8 px/ms) coasts at most ~130 px, and the hardest one under 225 px (was 176 and 330).
  assert.ok(flingRest(0, 0.8, pps, offset, []).x <= 130 && flingRest(0, 99, pps, offset, []).x < 225);
});

test("M5 lane N (M5A-25): only a bare letter that runs a not-quiet command gets the key notice", async () => {
  const { bareLetter, noticeFor } = await import("../../apps/web/src/commands/keyNotice");
  const { COMMANDS } = await import("../../apps/web/src/commands/registry");
  const k = (key: string, mods: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean }> = {}) => ({ key, ctrlKey: false, metaKey: false, altKey: false, ...mods });
  assert.ok(bareLetter(k("t")) && bareLetter(k("T")));
  assert.ok(!bareLetter(k("t", { ctrlKey: true })) && !bareLetter(k("t", { altKey: true })) && !bareLetter(k(",")) && !bareLetter(k("Delete")));
  const def = (id: string) => COMMANDS.find((d) => d.id === id)!;
  assert.ok(noticeFor(def("clip.speed2x")) && noticeFor(def("tool.slide")) && noticeFor(def("edit.overwrite")));
  assert.ok(!noticeFor(def("edit.split")) && !noticeFor(def("tool.select")) && !noticeFor(def("clip.trimEndToPlayhead")) && !noticeFor(null));
});
