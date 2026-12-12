import assert from "node:assert/strict";
import { test } from "node:test";
import { stripMore, stripTools } from "../../apps/web/src/layout/toolStrip";
import { STILL_SECONDS } from "../../apps/web/src/media/plan";
import { parseTypedTime } from "../../apps/web/src/timecode";

// Editing polish round 11, from the sixth persona audit (docs/m4/editing-polish.md).

test("N1: a photo comes in at 3 s, like CapCut", () => {
  assert.equal(STILL_SECONDS, 3);
});

test("N9: Go to time takes seconds with a unit; bare digits stay Premiere-style digit entry", () => {
  assert.equal(parseTypedTime("12s", 30), 360);
  assert.equal(parseTypedTime("12 s", 30), 360);
  assert.equal(parseTypedTime("1.5 sec", 30), 45);
  assert.equal(parseTypedTime("2,5s", 30), 75);
  assert.equal(parseTypedTime("12", 30), 12); // frame 12, as before (K: a Premiere user relies on it)
  assert.equal(parseTypedTime("1200", 30), 360);
  assert.equal(parseTypedTime("12x", 30), null);
});

test("N2, N17, D13: the phone toolbar fits the clip: Beats for one selected music clip, no Speed for a photo, no Crop or Effects for sound", () => {
  const ids = (sel: Parameters<typeof stripTools>[0]) => [...stripTools(sel), ...stripMore(sel)].map((x) => x.id); // M5 B0-13: on the strip or under its More
  const music = ids({ count: 1, linked: false, overlay: true, sound: true, picture: false });
  assert.ok(music.includes("beats") && music.indexOf("beats") === music.indexOf("volume") + 1);
  assert.ok(!music.includes("crop") && !music.includes("effects"));
  assert.ok(!ids({ count: 2, linked: false, overlay: true, sound: true, picture: false }).includes("beats"), "Beats reads one clip");
  const photo = ids({ count: 1, linked: false, overlay: true, picture: true, still: true });
  assert.ok(!photo.includes("speed") && photo.includes("crop") && photo.includes("effects"));
  const video = ids({ count: 1, linked: true, overlay: true, sound: true, picture: true });
  assert.ok(video.includes("speed") && video.includes("crop") && !video.includes("beats"));
});
