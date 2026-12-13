/** Editing polish round 1 (docs/m4/editing-polish.md): trims snap (EP-3), the trim bubble reads as a length (EP-4), split acts where the playhead is
 *  (EP-5), and touch never edits a sound's volume or fade where a trim or a scroll was meant (EP-1). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { newProject, type Project } from "@app/engine-client";
import { snapEdge } from "../../apps/web/src/timeline/arrange";
import { splitFallback, splittable } from "../../apps/web/src/timeline/edit";
import { pointerDown, pointerMove, type Ctx } from "../../apps/web/src/timeline/interact";
import { buildScene, TICKS_PER_SECOND as TICKS } from "../../apps/web/src/timeline/scene";
import { trimBubbleText } from "../../apps/web/src/timeline/trimText";
import { gut, LANE, RULER, type View } from "../../apps/web/src/timeline/view";

const sec = (s: number) => s * TICKS;
const id = (s: string) => s.padStart(32, "0");
const clip = (name: string, media: string, start: number, dur: number, link?: string) => ({ id: id(name), media, start: sec(start), source_in: 0, duration: sec(dur), ...(link ? { link } : {}) });
const view = (pps: number): View => ({ width: 1000, height: 400, pps, scrollX: 0, scrollY: 0, compact: false }) as View;

/** V1: two 5 s pictures (each with its linked sound on A1); A2: a 30 s song from 0. */
function project(): Project {
  const p = structuredClone(newProject("x"));
  p.media.push({ id: "mv", name: "clip.mp4", uri: "u", duration: sec(20) } as never, { id: "mu", name: "song.mp3", uri: "u", duration: sec(30) } as never);
  const [v, a] = p.sequences[0]!.tracks;
  v!.clips.push(clip("v1", "mv", 0, 5, "L1"), clip("v2", "mv", 5, 5, "L2"));
  a!.clips.push(clip("a1", "mv", 0, 5, "L1"), clip("a2", "mv", 5, 5, "L2"));
  p.sequences[0]!.tracks.push({ ...structuredClone(a!), id: id("t3"), clips: [clip("m1", "mu", 0, 30)] });
  return p;
}
const ctxOf = (p: Project, v: View, sel: string[], playhead: number | null = null): Ctx => {
  const sc = buildScene(p), flags = new Uint8Array(sc.clipCount);
  for (const s of sel) flags[sc.id.indexOf(id(s))] = 1;
  return { scene: sc, view: v, selected: new Set(sel.map(id)), selFlags: flags, anchor: null, tool: "select", multi: false, magnetic: false, playhead } as unknown as Ctx;
};
const ev = (x: number, y: number, kind: "mouse" | "touch" = "mouse") => ({ x, y, kind, shift: false, additive: false });

test("EP-3: snapEdge pulls a trimmed edge onto the playhead or another clip's edge within reach, never outside the trim range", () => {
  const sc = buildScene(project());
  const m = sc.id.indexOf(id("m1"));
  // the song's end dragged to 10.1 s: the pictures end at 10 s, it lands there and says so
  assert.deepEqual(snapEdge(sc, [m], sec(10.1), 0, sec(30), null, sec(0.2)), { value: sec(10), guide: sec(10) });
  // out of reach: unchanged
  assert.deepEqual(snapEdge(sc, [m], sec(10.5), 0, sec(30), null, sec(0.2)), { value: sec(10.5), guide: null });
  // the playhead counts, the nearest target wins
  assert.deepEqual(snapEdge(sc, [m], sec(7.05), 0, sec(30), sec(7), sec(0.2)), { value: sec(7), guide: sec(7) });
  // a target outside the allowed range is skipped
  assert.deepEqual(snapEdge(sc, [m], sec(10.1), 0, sec(9), null, sec(0.2)), { value: sec(10.1), guide: null });
  // no reach (snapping off): unchanged
  assert.equal(snapEdge(sc, [m], sec(10.1), 0, sec(30), null, 0).guide, null);
});

test("EP-3: a trim drag snaps to the playhead and to the end of the video, and carries the guide for the painter", () => {
  const p = project(), v = view(40);
  const c = ctxOf(p, v, ["m1"], sec(7));
  const sc = c.scene, m = sc.id.indexOf(id("m1"));
  const y = RULER + sc.clipTrack[m]! * LANE + LANE / 2;
  const sx = gut(v) + 30 * 40 - 2;
  const down = pointerDown(c, ev(sx, y, "touch"));
  assert.equal(down.g.k, "trim");
  const to = (s: number) => ev(sx + (s - 30) * 40, y, "touch");
  // the song's end dragged 3 px past 10 s (under the 8 px reach): it lands on 10 s, the pictures' end, and the guide says so
  const mv = pointerMove(c, down.g, to(10 + 3 / 40));
  assert.ok(mv.g.k === "trim" && mv.g.value === sec(10) && mv.g.guide === sec(10), JSON.stringify(mv.g));
  // 4 px short of the playhead (7 s): snaps there
  const mv2 = pointerMove(c, down.g, to(7 - 4 / 40));
  assert.ok(mv2.g.k === "trim" && mv2.g.value === sec(7) && mv2.g.guide === sec(7), JSON.stringify(mv2.g));
  // far from anything: no guide
  const mv3 = pointerMove(c, down.g, to(20));
  assert.ok(mv3.g.k === "trim" && mv3.g.value === sec(20) && mv3.g.guide == null);
});

test("EP-4: the trim bubble says the new length and the change in seconds", () => {
  assert.equal(trimBubbleText(6, -2, 30), "6.0 s · −2.0 s");
  assert.equal(trimBubbleText(8.5, 0.5, 30), "8.5 s · +0.5 s");
  assert.equal(trimBubbleText(8, 0, 30), "8.0 s · +0.0 s");
  assert.equal(trimBubbleText(10 + 12 / 30, -(1 + 18 / 30), 30), "10.4 s · −1.6 s"); // 12 frames = 0.4 s: on a tenth
  assert.equal(trimBubbleText(10 + 13 / 30, 0, 30), "10.43 s · +0.0 s"); // a frame off a tenth: hundredths
});

test("EP-5: split with the selection elsewhere cuts the main track's clip under the playhead and its sound, not the song", () => {
  const sc = buildScene(project());
  const v1 = sc.id.indexOf(id("v1")), v2 = sc.id.indexOf(id("v2")), a2 = sc.id.indexOf(id("a2"));
  const at = sec(7);
  assert.deepEqual(splittable(sc, at, [v1]), [], "the selected clip is not under the playhead");
  assert.deepEqual(splitFallback(sc, at).sort(), [v2, a2].sort());
  // no picture under the playhead: everything there (the song)
  const p = project();
  p.sequences[0]!.tracks[0]!.clips.length = 0;
  p.sequences[0]!.tracks[1]!.clips.length = 0;
  const s2 = buildScene(p);
  assert.deepEqual(splitFallback(s2, at), [s2.id.indexOf(id("m1"))]);
});

test("EP-1: under a finger the volume line is no drag target and a trim handle beats a fade handle; a mouse keeps both", () => {
  const p = project(), v = view(30);
  const c = ctxOf(p, v, ["m1"]);
  const sc = c.scene, m = sc.id.indexOf(id("m1"));
  const laneY = RULER + sc.clipTrack[m]! * LANE;
  const mid = gut(v) + 15 * 30;
  let lineY = -1;
  for (let y = laneY; y < laneY + LANE; y++) if (pointerDown(c, ev(mid, y)).g.k === "audio") { lineY = y; break; }
  assert.ok(lineY > 0, "a mouse finds the volume line");
  assert.notEqual(pointerDown(c, ev(mid, lineY, "touch")).g.k, "audio", "a finger on the line scrolls or lifts, it does not set the volume");
  // the fade-out handle at the top right corner: a mouse fades, a finger trims
  const xEnd = gut(v) + 30 * 30 - 4;
  for (let y = laneY; y < laneY + 16; y++) {
    const mouse = pointerDown(c, ev(xEnd, y));
    if (mouse.g.k !== "audio") continue;
    assert.equal(pointerDown(c, ev(xEnd, y, "touch")).g.k, "trim");
    return;
  }
  assert.fail("no fade handle found at the corner");
});
