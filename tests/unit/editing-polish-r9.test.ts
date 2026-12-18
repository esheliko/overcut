/** Editing polish round 9 (the owner's pick, 2026-12-12: "Thin side lanes, like CapCut"): once the lanes do not fit, titles, overlays and sound get THIN lanes
 *  and the main track keeps LANE; rows, hits and the shell's sums follow the new tops. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { TICKS, mediaRef, type Probed } from "../../apps/web/src/media/plan";
import { audioHit } from "../../apps/web/src/timeline/audioEdit";
import { handleAt, hitTest, trackAtY } from "../../apps/web/src/timeline/hit";
import { mainTrack } from "../../apps/web/src/timeline/ripple";
import { buildScene } from "../../apps/web/src/timeline/scene";
import { ADD_ROW, contentHeight, LANE, laneAt, laneH, laneTop, lanesSpan, laneY, layoutLanes, maxScrollY, RULER, rowAtY, THIN, THIN_TOUCH, type View } from "../../apps/web/src/timeline/view";
import { newTrack } from "../../packages/engine-client/src/editing";
import { newProject } from "../../packages/engine-client/src/project";

const video: Probed = { kind: "video", durationTicks: 10 * TICKS, width: 1920, height: 1080, rotation: 0, fps: { num: 30, den: 1 }, hasAudio: true, hasVideo: true };
const id = (n: string) => n.padStart(32, "0");
/** V1 (main), V2 (overlay), A1 (camera sound), A2 (music): four lanes. */
function scene4() {
  const p = structuredClone(newProject("x"));
  p.media.push(mediaRef("m1", "v.mp4", "u", video, null));
  const seq = p.sequences[0]!;
  seq.tracks.splice(1, 0, newTrack(id("20"), "video", "V2"));
  seq.tracks.push(newTrack(id("30"), "audio", "A2"));
  const [v1, v2, a1, a2] = seq.tracks as [typeof seq.tracks[0], typeof seq.tracks[0], typeof seq.tracks[0], typeof seq.tracks[0]];
  const c = (n: string, start: number, dur: number) => ({ id: id(n), media: "m1", start: start * TICKS, source_in: 0, duration: dur * TICKS, speed: { num: 1, den: 1 } });
  v1.clips.push(c("a", 0, 4)); v2.clips.push(c("b", 1, 2)); a1.clips.push(c("c", 0, 4)); a2.clips.push(c("d", 0, 8));
  return buildScene(p);
}
const sc = scene4();
const row = (name: string) => sc.trackName.indexOf(name);
const phone = (): View => ({ pps: 40, scrollX: 0, scrollY: 0, width: 360, height: 169, gutter: 44, compact: false }); // the 360x640 timeline canvas, laid out with the mouse-size thin lanes (26 px)
const touchPhone = (): View => ({ ...phone(), compact: true }); // M5F-7: on touch the side lanes are THIN_TOUCH (44 px) and the canvas scrolls

test("round 9: four lanes in a 169 px phone timeline: the main track keeps 60 px, the others get 26, and all of them fit under the ruler", () => {
  const v = phone(), main = mainTrack(sc);
  assert.equal(sc.trackName[main], "V1");
  assert.equal(layoutLanes(v, sc.trackCount, main), true);
  assert.equal(laneH(v, main), LANE);
  for (const name of ["V2", "A1", "A2"]) assert.equal(laneH(v, row(name)), THIN, name);
  assert.ok(RULER + laneTop(v, sc.trackCount) <= v.height, `lanes end at ${RULER + laneTop(v, sc.trackCount)} in a ${v.height} px canvas`);
  assert.equal(contentHeight(v, sc.trackCount), laneTop(v, sc.trackCount) + ADD_ROW, "the lanes themselves need no scrolling (a mouse timeline adds the add-track row)");
  assert.equal(lanesSpan(sc.trackCount, v.height, false), laneTop(v, sc.trackCount), "the shell's sum agrees with the canvas");
  assert.equal(layoutLanes(v, sc.trackCount, main), false, "the same layout again: nothing changed, nothing allocated");
});

test("M5F-7: on touch every side lane is at least 44 px and the lanes scroll vertically when they do not fit", () => {
  const v = touchPhone(), main = mainTrack(sc);
  layoutLanes(v, sc.trackCount, main);
  for (const name of ["V2", "A1", "A2"]) assert.equal(laneH(v, row(name)), THIN_TOUCH, name);
  assert.ok(THIN_TOUCH >= 44);
  assert.equal(lanesSpan(sc.trackCount, v.height, true), laneTop(v, sc.trackCount), "the shell's sum agrees with the canvas");
  assert.ok(maxScrollY(v, sc.trackCount) > 0, "the lanes do not fit 169 px: the timeline scrolls");
});

test("round 9: lanes that fit keep the full height (a laptop with three lanes is unchanged)", () => {
  const v: View = { ...phone(), height: 400 };
  assert.equal(layoutLanes(v, sc.trackCount, mainTrack(sc)), false);
  assert.equal(v.lanes, undefined);
  for (let t = 0; t < sc.trackCount; t++) assert.equal(laneTop(v, t), t * LANE);
  assert.equal(lanesSpan(sc.trackCount, 400), sc.trackCount * LANE);
});

test("round 9: a point in each thin lane finds that lane's row and clip; rows past the last lane go on at LANE (drops on a new track)", () => {
  const v = phone();
  layoutLanes(v, sc.trackCount, mainTrack(sc));
  for (let t = 0; t < sc.trackCount; t++) {
    const mid = laneY(v, t) + laneH(v, t) / 2;
    assert.equal(trackAtY(sc, v, mid), t, sc.trackName[t]);
    assert.equal(rowAtY(v, laneY(v, t)), t, `${sc.trackName[t]} top edge`);
    assert.equal(rowAtY(v, laneY(v, t) + laneH(v, t) - 0.5), t, `${sc.trackName[t]} bottom edge`);
  }
  const end = laneTop(v, sc.trackCount);
  assert.equal(laneAt(v, end), sc.trackCount);
  assert.equal(laneAt(v, end + LANE), sc.trackCount + 1);
  assert.equal(laneAt(v, -1), -1);
  const music = row("A2"), x = 44 + 6 * v.pps; // 6 s: only the song is there
  const h = hitTest(sc, v, x, laneY(v, music) + 13, 16);
  assert.equal(h.kind === "clip" ? sc.trackName[h.track] : h.kind, "A2");
});

test("round 9: a thin lane's selected clip keeps a 44 px tall trim target on touch; its sound shows no volume line to grab", () => {
  const v = phone();
  layoutLanes(v, sc.trackCount, mainTrack(sc));
  const cam = row("A1"), j = sc.trackFirst[cam]!; // the camera sound, 0-4 s, between the main track and the music
  const sel = new Uint8Array(sc.clipCount); sel[j] = 1;
  const edgeX = 44 + sc.end[j]! * v.pps;
  const top = laneY(v, cam), bottom = top + laneH(v, cam);
  assert.deepEqual(handleAt(sc, v, sel, edgeX - 4, top + 13, true), { clip: j, edge: "end" });
  assert.deepEqual(handleAt(sc, v, sel, edgeX - 4, top - 8, true), { clip: j, edge: "end" }, "8 px up, over the main track's unselected clip: still the handle");
  assert.deepEqual(handleAt(sc, v, sel, edgeX - 4, bottom + 8, true), { clip: j, edge: "end" }, "8 px down, over the music: still the handle");
  assert.equal(handleAt(sc, v, sel, edgeX - 4, bottom + 8, false), null, "a mouse keeps the lane's own height");
  const song = sc.trackFirst[row("A2")]!, s2 = new Uint8Array(sc.clipCount); s2[song] = 1;
  for (let y = laneY(v, row("A2")); y < laneY(v, row("A2")) + THIN; y += 2) assert.equal(audioHit(sc, v, s2, 44 + 3 * v.pps, y, true), null);
});
