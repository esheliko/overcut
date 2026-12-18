/** UX r17 lane L3: "Trim to the video", touch trim zones at cuts, the volume line vs the edge, keys with a selection, marker labels on the ruler, lane inks. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { addTrackOp, newProject, newTrack, type Project } from "@app/engine-client";
import { buildKeymap, findConflicts, PRESETS, resolveKey, type KeyLike } from "../../apps/web/src/commands/registry";
import { fitToVideoPlan, importFitPlan, newOverrun, pictureEndTicks } from "../../apps/web/src/timeline/fitMusic";
import { handleAt, HANDLE_INSIDE_TOUCH } from "../../apps/web/src/timeline/hit";
import { pointerDown, pointerMove, type Ctx } from "../../apps/web/src/timeline/interact";
import { jumpTarget, rulerLabelUnderMarker } from "../../apps/web/src/timeline/markers";
import { buildScene, TICKS_PER_SECOND as TICKS } from "../../apps/web/src/timeline/scene";
import { mixHex, soundLaneOrdinal, waveInk } from "../../apps/web/src/timeline/soundLane";
import { gut, LANE, RULER, timeToX, type View } from "../../apps/web/src/timeline/view";

const sec = (s: number) => s * TICKS;
const id = (s: string) => s.padStart(32, "0");
const clip = (name: string, media: string, start: number, dur: number) => ({ id: id(name), media, start: sec(start), source_in: 0, duration: sec(dur) });

/** V1: a 5 s picture; A1: a 30 s song from 0. */
function songOverClip(): Project {
  const p = structuredClone(newProject("x"));
  p.media.push({ id: "mv", name: "clip5.mp4", uri: "u", duration: sec(5) } as never, { id: "mu", name: "song.mp3", uri: "u", duration: sec(30) } as never);
  const [v, a] = p.sequences[0]!.tracks;
  v!.clips.push(clip("v1", "mv", 0, 5));
  a!.clips.push(clip("m1", "mu", 0, 30));
  return p;
}

test("Trim to the video: one batched trim_out ends the song at the picture's end", () => {
  const sc = buildScene(songOverClip());
  assert.equal(pictureEndTicks(sc), sec(5));
  const plan = fitToVideoPlan(sc);
  assert.equal(plan.why, null);
  assert.deepEqual(plan.ops, [{ op: "trim_out", clip: id("m1"), end: sec(5) }]); // one op: one undo step
  // a song that already ends with the picture, or a project without picture, has nothing to fit
  const p = songOverClip();
  p.sequences[0]!.tracks[1]!.clips[0]!.duration = sec(5);
  assert.equal(fitToVideoPlan(buildScene(p)).why, "fits");
  const q = songOverClip();
  q.sequences[0]!.tracks[0]!.clips.length = 0;
  assert.equal(fitToVideoPlan(buildScene(q)).why, "noPicture");
  const r = songOverClip();
  r.sequences[0]!.tracks[1]!.locked = true;
  assert.equal(fitToVideoPlan(buildScene(r)).why, "locked");
});

test("the offer: only clips that are new since the project opened, and only once", () => {
  const seen = { ids: new Set<string>(), offered: new Set<string>() };
  const p = songOverClip();
  const song = p.sequences[0]!.tracks[1]!.clips.pop()!;
  assert.deepEqual(newOverrun(buildScene(p), seen, true), []); // the project as it opened: remembered, no offer
  p.sequences[0]!.tracks[1]!.clips.push(song);
  const sc = buildScene(p);
  assert.deepEqual(newOverrun(sc, seen).map((i) => sc.id[i]), [id("m1")]);
  assert.deepEqual(newOverrun(sc, seen), []); // asked once
  // Sim8 D5: the same song split (new clip ids) is the same situation: not offered again.
  const q = structuredClone(p);
  q.sequences[0]!.tracks[1]!.clips = [clip("m2", "mu", 0, 10), clip("m3", "mu", 10, 20)];
  assert.deepEqual(newOverrun(buildScene(q), seen), []);
});

test("the offer (sim8 D5): not for the first import into an empty project, nor for a camera clip's own sound", () => {
  // Videos and a song imported together into an empty project: the app laid it out, nobody edited: quiet.
  const empty = { ids: new Set<string>(), offered: new Set<string>() };
  assert.deepEqual(newOverrun(buildScene(songOverClip()), empty, true), []);
  // A camera file whose (unlinked) sound runs 0.3 s past its picture: its own sound, never offered.
  const cam = songOverClip();
  cam.sequences[0]!.tracks[1]!.clips = [clip("a1", "mv", 0, 5.3)];
  assert.deepEqual(newOverrun(buildScene(cam), { ids: new Set(), offered: new Set() }), []);
  // Music added later to an existing edit: offered.
  assert.deepEqual(newOverrun(buildScene(songOverClip()), { ids: new Set([id("v1")]), offered: new Set() }).length, 1);
});

test("BL-4: music added over a video is trimmed to it with a 2 s fade-out, one undo step; a short sound or a set fade is respected", () => {
  const p = songOverClip();
  const find = (cid: string) => p.sequences[0]!.tracks.flatMap((t) => t.clips).find((c) => c.id === cid);
  const sc = buildScene(p);
  const plan = importFitPlan(sc, [sc.id.indexOf(id("m1"))], find);
  assert.equal(plan.ops.length, 1, "one batch");
  const batch = plan.ops[0] as { op: string; ops: { op: string; clip?: string; end?: number; audio?: { fade_out: number } }[] };
  assert.equal(batch.op, "batch");
  assert.deepEqual(batch.ops[0], { op: "trim_out", clip: id("m1"), end: sec(5) });
  assert.equal(batch.ops[1]!.op, "set_clip_audio");
  assert.equal(batch.ops[1]!.audio!.fade_out, sec(2));
  // the tail stays on the clip: only the end moves, the media is untouched
  const q = songOverClip(); q.sequences[0]!.tracks[1]!.clips[0]!.audio = { volume: 1, fade_in: 0, fade_out: sec(1) } as never;
  const find2 = (cid: string) => q.sequences[0]!.tracks.flatMap((t) => t.clips).find((c) => c.id === cid);
  const sc2 = buildScene(q);
  const plan2 = importFitPlan(sc2, [sc2.id.indexOf(id("m1"))], find2);
  assert.deepEqual(plan2.ops, [{ op: "trim_out", clip: id("m1"), end: sec(5) }], "a fade the person set stays");
  // a project without picture, or music that already fits: nothing
  assert.deepEqual(importFitPlan(buildScene(newProject("x")), [], find).ops, []);
});

const view = (pps: number): View => ({ width: 1000, height: 400, pps, scrollX: 0, scrollY: 0, compact: false }) as View;

test("touch: the selected clip's trim zone is the drawn handle, 18 px inside, and never reaches onto the next clip at a cut (B-7, EP-1, sim9 P1)", () => {
  const p = songOverClip();
  p.sequences[0]!.tracks[0]!.clips.push(clip("v2", "mv", 5, 5)); // a cut at 5 s
  const sc = buildScene(p), v = view(40);
  const sel = new Uint8Array(sc.clipCount);
  const v1 = sc.id.indexOf(id("v1"));
  sel[v1] = 1;
  const edge = timeToX(v, 5), y = RULER + sc.clipTrack[v1]! * LANE + LANE / 2;
  // Updated for editing polish EP-1: "mostly inside" (23 px) let a scroll that began 20 px inside a selected clip trim it (a P0 in the vlogger audit);
  // the zone is still 44 px, now 16 inside (the 10 px drawn handle and a margin) and 28 outside.
  // Updated for M4 sim9 P1 (this asserted 28 px outside): a swipe that began 10 px onto the next clip trimmed the selected one from 6.0 s to 1.9 s.
  assert.equal(HANDLE_INSIDE_TOUCH, 18);
  for (const dx of [-16, -10, -2, 0]) assert.deepEqual(handleAt(sc, v, sel, edge + dx, y, true), { clip: v1, edge: "end" }, `grab at ${dx} px`);
  for (const dx of [2, 10, 20, 27]) assert.equal(handleAt(sc, v, sel, edge + dx, y, true), null, `${dx} px onto the next clip scrolls`);
  assert.equal(handleAt(sc, v, sel, edge - 20, y, true), null); // the body further in scrolls (touch) or lifts with a long press
  // a mouse keeps its 16 px zone, halved outside at a cut
  assert.equal(handleAt(sc, v, sel, edge + 12, y, false), null);
});

test("touch: a trim starts only when the finger leaves the handle mostly sideways; a vertical swipe on it scrolls (sim9 P1)", () => {
  const p = songOverClip();
  p.sequences[0]!.tracks[0]!.clips.push(clip("v2", "mv", 5, 5));
  const sc = buildScene(p), v = view(40);
  const v1 = sc.id.indexOf(id("v1"));
  const sel = new Uint8Array(sc.clipCount); sel[v1] = 1;
  const edge = timeToX(v, 5), y = RULER + sc.clipTrack[v1]! * LANE + LANE / 2;
  const c = { scene: sc, view: v, selected: new Set([id("v1")]), selFlags: sel, anchor: v1, tool: "select", multi: false } as unknown as Ctx;
  const ev = (x: number, yy: number) => ({ x, y: yy, kind: "touch", shift: false, additive: false }) as never;
  const down = pointerDown(c, ev(edge - 8, y)).g;
  assert.equal(down.k, "trim");
  assert.equal(pointerMove(c, down, ev(edge - 10, y - 4)).g.k, "trim", "inside the slop: still waiting");
  assert.equal(pointerMove(c, down, ev(edge - 12, y - 30)).g.k, "pan", "mostly vertical: scrolls");
  const side = pointerMove(c, down, ev(edge - 40, y - 6)).g;
  assert.equal(side.k, "trim");
  assert.ok(side.k === "trim" && side.value < side.orig, "mostly sideways: trims");
  const mouse = pointerDown(c, { x: edge - 4, y, kind: "mouse", shift: false, additive: false } as never).g;
  assert.ok(mouse.k === "trim" && mouse.sy === undefined, "a mouse trim needs no arming");
});

test("the volume line does not steal an edge trim (C-2)", () => {
  const sc = buildScene(songOverClip()), v = view(30);
  const m = sc.id.indexOf(id("m1"));
  const sel = new Uint8Array(sc.clipCount); sel[m] = 1;
  const laneY = RULER + sc.clipTrack[m]! * LANE;
  const xEnd = gut(v) + sc.end[m]! * v.pps;
  // y of the volume line at volume 1 (the clip's vertical middle): find it by scanning for the "vol" hit
  const ctx = { scene: sc, view: v, selected: new Set([id("m1")]), selFlags: sel, anchor: m, tool: "select", multi: false } as unknown as Ctx;
  let lineY = -1;
  for (let y = laneY; y < laneY + LANE; y++) { const r = pointerDown(ctx, { x: xEnd - 60, y, kind: "mouse", shift: false, additive: false } as never); if (r.g.k === "audio") { lineY = y; break; } }
  assert.ok(lineY > 0, "the line is there");
  for (const kind of ["mouse", "touch"] as const) {
    const r = pointerDown(ctx, { x: xEnd - 3, y: lineY, kind, shift: false, additive: false } as never);
    assert.equal(r.g.k, "trim", kind);
  }
});

test("Up/Down and Shift+Up/Down jump with or without a selection; Mod+Up/Down hop lanes; Alt+M opens the marker list; no conflicts", () => {
  const k = (key: string, mods: Partial<KeyLike> = {}): KeyLike => ({ key, code: key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods });
  const map = buildKeymap();
  for (const sel of [false, true]) {
    assert.equal(resolveKey(k("ArrowUp"), "canvas", map, sel)?.id, "view.prevCut");
    assert.equal(resolveKey(k("ArrowDown"), "canvas", map, sel)?.id, "view.nextCut");
    assert.equal(resolveKey(k("ArrowUp", { shiftKey: true }), "canvas", map, sel)?.id, "marker.prev");
    assert.equal(resolveKey(k("ArrowDown", { shiftKey: true }), "canvas", map, sel)?.id, "marker.next");
  }
  assert.equal(resolveKey(k("ArrowDown", { ctrlKey: true }), "canvas", map, true)?.id, "select.down");
  assert.equal(resolveKey({ key: "µ", code: "KeyM", ctrlKey: false, metaKey: false, shiftKey: false, altKey: true }, "global", map)?.id, "marker.list");
  for (const preset of PRESETS) assert.deepEqual(findConflicts(buildKeymap({ preset: preset.id, overrides: {} })), []);
});

test("next cut includes the end of an overlay clip above the main track", () => {
  const p = songOverClip();
  const seq = p.sequences[0]!;
  const ops = addTrackOp(seq.id, newTrack(id("v2t"), "video", "V2"), 2);
  if (ops.op !== "add_track") throw new Error("op");
  seq.tracks.push({ ...ops.track, clips: [clip("ov", "mv", 1, 6)] } as never); // 1-7 s, past the 5 s picture
  const sc = buildScene(p);
  assert.equal(jumpTarget(sc, sec(5), "nextCut"), sec(7));
});

test("a ruler time label under a marker's flag or name is left out (A-12)", () => {
  const p = songOverClip();
  p.sequences[0]!.markers = [{ id: id("mk"), time: sec(10), name: "Marker 2" }] as never;
  const sc = buildScene(p), v = view(50);
  const x = timeToX(v, 10), w = () => 52;
  assert.equal(rulerLabelUnderMarker(sc, v, x + 4, x + 36, w), true); // the "0:10" label at the flag
  assert.equal(rulerLabelUnderMarker(sc, v, x + 60, x + 92, w), true); // still under the name (18 + 52 px)
  assert.equal(rulerLabelUnderMarker(sc, v, x + 80, x + 112, w), false);
  assert.equal(rulerLabelUnderMarker(sc, v, x - 60, x - 28, w), false);
});

test("sound lanes take turns: the second sound lane's waveform ink differs, music keeps amber (A-17)", () => {
  const pal = { audioWave: "#5fd1a8", musicStrip: "#f0b84a", fg: "#f4f4f6" };
  assert.equal(waveInk(pal, 3, "#f0b84a", 0), "#5fd1a8");
  assert.notEqual(waveInk(pal, 3, "#f0b84a", 1), "#5fd1a8");
  assert.equal(waveInk(pal, 4, "#f0b84a", 1), "#f0b84a");
  assert.equal(mixHex("#000000", "#ffffff", 0.5), "#808080");
  assert.equal(mixHex("rgb(1,2,3)", "#ffffff", 0.5), "rgb(1,2,3)");
  const sc = { trackCount: 4, trackKind: new Uint8Array([0, 1, 1, 1]), trackMusic: new Uint8Array([0, 0, 1, 0]) };
  assert.deepEqual([1, 2, 3].map((t) => soundLaneOrdinal(sc, t)), [0, 1, 1]);
});
