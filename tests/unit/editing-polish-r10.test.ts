import assert from "node:assert/strict";
import { test } from "node:test";
import type { TextContent } from "@app/engine-client";
import { TICKS, mediaRef, type Probed } from "../../apps/web/src/media/plan";
import { fitOf, textBlock, widestWord } from "../../apps/web/src/text/textFit";
import { laneChanger } from "../../apps/web/src/timeline/edit";
import { EDGE_MAX, edgeSpeedFrom } from "../../apps/web/src/timeline/interact";
import { buildScene } from "../../apps/web/src/timeline/scene";
import { newTrack } from "../../packages/engine-client/src/editing";
import { newProject } from "../../packages/engine-client/src/project";

// Editing polish round 10, from the fifth persona audit (docs/m4/editing-polish.md).

test("D1: a trim grabbed inside the edge zone does not race off: the zone moves to just past the press, and the speed ramps from there", () => {
  const w = 390, lo = 44;
  // Pressed at 372 (in the 48 px right zone). 8 px further right used to scroll at ~550 px/s at once (a 12 px drag trimmed 2 s).
  assert.equal(edgeSpeedFrom(381, 372, lo, w), 0);
  const near = edgeSpeedFrom(384, 372, lo, w);
  assert.ok(near > 0 && near < EDGE_MAX / 2, `a slow start, got ${near}`);
  assert.equal(edgeSpeedFrom(w, 372, lo, w), EDGE_MAX, "full speed at the very edge");
  // The left edge, mirrored: pressed at 70 (in the zone from 44 to 92).
  assert.equal(edgeSpeedFrom(60, 70, lo, w), 0);
  assert.ok(edgeSpeedFrom(50, 70, lo, w) < 0);
  // A press outside the zone keeps the plain zone.
  assert.ok(edgeSpeedFrom(370, 200, lo, w) > 0);
});

test("D2: a title's widest word against the picture width, and the size that fits it", () => {
  const measure = (word: string, px: number) => word.length * px * 0.6; // a fixed-pitch stand-in for the canvas
  const c: TextContent = { text: "Lisbon 2026", font: "sans", size: 0.25 } as TextContent;
  // 1080x1920 picture: 0.25 x 1920 = 480 px a letter-height, "Lisbon" = 6 x 480 x 0.6 = 1728 px, wider than 1080.
  assert.equal(widestWord(c, 1920, measure), 1728);
  const { ratio, fitPct } = fitOf(c, 1080, 1920, measure);
  assert.ok(ratio > 1.5 && ratio < 1.7);
  assert.equal(fitPct, 14.0); // 25 x 0.92 / 1.6 = 14.375, down to the half per cent
  assert.ok(fitOf({ ...c, size: fitPct / 100 }, 1080, 1920, measure).ratio < 1, "the offered size fits");
  assert.ok(fitOf({ ...c, size: 0.08 }, 1080, 1920, measure).ratio < 1, "the default size fits");
  // Letter spacing widens the word.
  assert.ok(widestWord({ ...c, letter_spacing: 0.2 } as TextContent, 1920, measure) > 1728);
});

test("S3: a picture dragged onto the title lane does not change lane (the title track takes only titles), and a title does not go to a picture lane", () => {
  const video: Probed = { kind: "video", durationTicks: 10 * TICKS, width: 1920, height: 1080, rotation: 0, fps: { num: 30, den: 1 }, hasAudio: false, hasVideo: true };
  const id = (n: string) => n.padStart(32, "0");
  const p = structuredClone(newProject("x"));
  p.media.push(mediaRef("m1", "v.mp4", "u", video, null));
  const seq = p.sequences[0]!;
  seq.tracks.splice(1, 0, newTrack(id("20"), "video", "V2"), newTrack(id("21"), "text", "T1"));
  const [v1, v2, t1] = seq.tracks as [typeof seq.tracks[0], typeof seq.tracks[0], typeof seq.tracks[0]];
  const c = (n: string, start: number) => ({ id: id(n), media: "m1", start: start * TICKS, source_in: 0, duration: 2 * TICKS, speed: { num: 1, den: 1 } });
  v1.clips.push(c("a", 0));
  v2.clips.push(c("b", 4));
  t1.clips.push({ ...c("t", 8), media: undefined, text: { text: "Hi" } } as unknown as typeof v1.clips[0]);
  const scene = buildScene(p);
  const row = (name: string) => scene.trackName.indexOf(name);
  const at = (cid: string) => scene.id.indexOf(id(cid));
  assert.equal(scene.trackText[row("T1")], 1);
  assert.equal(laneChanger(scene, [at("a")], row("T1")), null, "a picture is not offered the title lane");
  assert.equal(laneChanger(scene, [at("t")], row("V2")), null, "a title is not offered a picture lane");
  assert.ok(laneChanger(scene, [at("a")], row("V2")), "picture lanes still trade");
});

test("D8/S17 + M5F-5: a narrow piece still has a cut button (shrunk); only a sliver has none", async () => {
  const { eachJoin, joinSize, JOIN_ROOM } = await import("../../apps/web/src/timeline/hit");
  const video: Probed = { kind: "video", durationTicks: 20 * TICKS, width: 1920, height: 1080, rotation: 0, fps: { num: 30, den: 1 }, hasAudio: false, hasVideo: true };
  const id = (n: string) => n.padStart(32, "0");
  const p = structuredClone(newProject("x"));
  p.media.push(mediaRef("m1", "v.mp4", "u", video, null));
  const v1 = p.sequences[0]!.tracks[0]!;
  const c = (n: string, start: number, dur: number) => ({ id: id(n), media: "m1", start: start * TICKS, source_in: 0, duration: dur * TICKS, speed: { num: 1, den: 1 } });
  v1.clips.push(c("a", 0, 4), c("b", 4, 1), c("c", 5, 4), c("d", 9, 4)); // b: a 1 s piece left by two splits
  const scene = buildScene(p);
  const joins = (pps: number) => { const out: number[] = []; eachJoin(scene, { pps, scrollX: 0, scrollY: 0, width: 2000, height: 300 }, null, true, 2000, (r) => out.push(r)); return out.map((r) => scene.id[r]); };
  assert.deepEqual(joins(40), [id("b"), id("c"), id("d")], "at 40 px/s the 1 s piece (40 px) still has both cut buttons");
  assert.deepEqual(joins(80), [id("b"), id("c"), id("d")], "zoomed in, every cut has one");
  assert.deepEqual(joins(10), [id("d")], "a 10 px sliver (under JOIN_ROOM) has none; the c|d cut keeps its own");
  // FU-27: beside a 30 px piece the cut button used to reach 10 px; the wide piece now gives the rest, so a finger has a 44 px reach.
  const { joinReach } = await import("../../apps/web/src/timeline/hit");
  const narrow = joinReach(30, 400, true);
  assert.equal(narrow.left, 10, "a third of the narrow piece stays free for taps on it");
  assert.equal(narrow.left + narrow.right, 44, "44 px in all");
  assert.equal(joinReach(400, 30, true).right, 10, "and the same the other way round");
  assert.ok(joinReach(400, 30, true).left <= 200, "never past half of the wide piece");
  const both = joinReach(30, 30, true);
  assert.ok(both.left <= 10 && both.right <= 10, "two narrow pieces: a third of each, no more");
  assert.deepEqual(joinReach(50, 50, true), { left: 50 / 3, right: 50 / 3 }, "similar pieces do not give, or they would cover each other's bodies");
  assert.deepEqual(joinReach(400, 400, true), { left: 22, right: 22 });
  assert.deepEqual(joinReach(30, 400, false), { left: 10, right: 12 }, "mouse: unchanged, a third of the piece up to 12 px each side");
  // eachJoin passes both widths: the 1 s piece b (30 px at 30 px/s) beside the 4 s piece a (120 px).
  const widths: number[][] = [];
  eachJoin(scene, { pps: 30, scrollX: 0, scrollY: 0, width: 2000, height: 300 }, null, true, 2000, (r, _x, _room, wl, wr) => { if (scene.id[r] === id("b")) widths.push([wl, wr]); });
  assert.deepEqual(widths, [[120, 30]]);
  assert.ok(JOIN_ROOM > 0 && joinSize(48, true).half >= 16 && joinSize(200, true).half === 22 && joinSize(200, true).draw === 18, "an 18 px mark in a 44 px target when there is room");
});

test("S1: a title's drawn block (wrapped like the engine, plus its box) for the preview frame", () => {
  const measure = (word: string, px: number) => word.length * px * 0.5;
  // 1920x1080, size 0.05 = 54 px: "Alex Rivera" = 4x27 + space 27 + 6x27 = 297 px; "Presenter" = 243 px. Two lines.
  const c = { text: "Alex Rivera\nPresenter", size: 0.05, line_spacing: 1.2, wrap: 0.45 } as TextContent;
  assert.deepEqual(textBlock(c, 1920, 1080, measure), { width: 297, height: 1.2 * 54 + 1.2 * 54 });
  // The box's padding on every side.
  const boxed = textBlock({ ...c, background: { colour: [0, 0, 0], opacity: 1, padding: 0.5 } } as TextContent, 1920, 1080, measure);
  assert.deepEqual(boxed, { width: 297 + 54, height: 2 * 1.2 * 54 + 54 });
  // Wrapping at wrap x width: three 5-letter words at 135 px each in a 300 px column wrap after the second word.
  const w = textBlock({ text: "aaaaa bbbbb ccccc", size: 0.1, wrap: 300 / 1920 } as TextContent, 1920, 1080, (s, px) => s === " " ? 0 : s.length * px * 0.25, 1);
  assert.equal(w.width, 270);
  assert.equal(w.height, 108 + 1.2 * 108);
  // A word wider than the column is not broken: its line is as wide as the word.
  assert.equal(textBlock({ text: "Extraordinarily", size: 0.1, wrap: 0.1 } as TextContent, 1920, 1080, measure, 1).width, 15 * 54);
});
