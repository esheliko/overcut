/** Ripple, roll, slip, slide (TL-04, M2-045): the UI's limits and op lists, and the gestures that start them. The engine side is tested in Rust. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { TICKS, mediaRef, type Probed } from "../../apps/web/src/media/plan";
import { pointerDown, pointerMove, pointerUp, type Ctx, type PEvent } from "../../apps/web/src/timeline/interact";
import { closeGapOps, cutAt, linkedMoves, rippleDeleteOps, rippleRange, rippleTrimOps, rollCuts, rollOps, rollRangeAll, slideOps, slideRange, slipOps, slipRange, snapTo } from "../../apps/web/src/timeline/ripple";
import { handleAt } from "../../apps/web/src/timeline/hit";
import { flagsOf } from "../../apps/web/src/timeline/edit";
import { buildScene } from "../../apps/web/src/timeline/scene";
import { gut, LANE, RULER, type View } from "../../apps/web/src/timeline/view";
import { newProject } from "../../packages/engine-client/src/project";

const video: Probed = { kind: "video", durationTicks: 20 * TICKS, width: 1920, height: 1080, rotation: 0, fps: { num: 30, den: 1 }, hasAudio: false, hasVideo: true };
const sp = { num: 1, den: 1 };
const clip = (id: string, start: number, source_in: number, duration: number) => ({ id: id.padStart(32, "0"), media: "m1", start: start * TICKS, source_in: source_in * TICKS, duration: duration * TICKS, speed: sp });

/** V1: a 0-4 s (source 2-6), b 4-8 s (source 6-10) touching, c 10-12 s (source 0-2) after a 2 s gap. 20 s of media. */
function build() {
  const p = structuredClone(newProject("x"));
  p.media.push(mediaRef("m1", "v.mp4", "u", video, null));
  p.sequences[0]!.tracks[0]!.clips.push(clip("a", 0, 2, 4), clip("b", 4, 6, 4), clip("c", 10, 0, 2));
  return buildScene(p);
}
const scene = build();
const [A, B, C] = [0, 1, 2];
const sec = (s: number) => s * TICKS;
const ft = scene.frameTicks;

test("ripple range: a clip keeps a frame and stays inside its media; neighbours just shift", () => {
  const out = rippleRange(scene, A, "end")!;
  assert.equal(out.lo, -(sec(4) - ft));
  assert.equal(out.hi, sec(20) - sec(2) - sec(4)); // media 20 s, source_in 2 s, 4 s used
  const inn = rippleRange(scene, B, "start")!;
  assert.equal(inn.lo, -sec(6)); // 6 s of source before the clip
  assert.equal(inn.hi, sec(4) - ft);
  assert.deepEqual(rippleTrimOps(scene, A, "start", ft), [{ op: "ripple_trim", clip: scene.id[A], edge: "in", delta: ft, links: true }]);
  assert.equal(rippleTrimOps(scene, A, "end", -ft)[0]!.op, "ripple_trim");
});

test("roll: only a cut between touching clips; the range is the shorter of what each side can give", () => {
  assert.deepEqual(cutAt(scene, A, "end"), [A, B]);
  assert.deepEqual(cutAt(scene, B, "start"), [A, B]);
  assert.equal(cutAt(scene, B, "end"), null, "b ends before a gap");
  assert.equal(cutAt(scene, C, "start"), null);
  const cuts = rollCuts(scene, A, "end");
  const r = rollRangeAll(scene, cuts);
  assert.equal(r.lo, -(sec(4) - ft)); // a can shrink to a frame; b can reveal 6 s
  assert.equal(r.hi, sec(4) - ft); // b can shrink to a frame; a has 14 s of source after it
  assert.deepEqual(rollOps(scene, cuts, ft), [{ op: "roll", left: scene.id[A], right: scene.id[B], to: sec(4) + ft, links: true }]);
});

test("slip stays inside the media; slide is bounded by what touching neighbours can give and by walls", () => {
  const sa = slipRange(scene, A)!;
  assert.equal(sa.lo, -sec(2));
  assert.equal(sa.hi, sec(20) - sec(2) - sec(4));
  assert.deepEqual(slipOps(scene, A, ft), [{ op: "slip", clip: scene.id[A], delta: ft }]);
  const sb = slideRange(scene, B)!; // a touches on the left, a 2 s gap on the right
  assert.equal(sb.lo, -(sec(4) - ft));
  assert.equal(sb.hi, sec(2)); // up to c
  const sc = slideRange(scene, C)!; // gap on the left, nothing on the right
  assert.equal(sc.lo, -sec(2));
  assert.equal(sc.hi, Infinity);
  assert.deepEqual(slideOps(scene, B, -ft), [{ op: "slide", clip: scene.id[B], delta: -ft, links: true }]);
  assert.equal(snapTo(scene, ft * 3.4, { lo: -ft, hi: 2 * ft }), 2 * ft, "whole frames, clamped");
});

test("ripple delete and close gap", () => {
  assert.deepEqual(rippleDeleteOps(scene, [A, B]).map((o) => o.op), ["ripple_delete", "ripple_delete"]);
  assert.deepEqual(closeGapOps(scene, [C]), [{ op: "close_gap", track: scene.trackId[0], at: sec(9), links: true }]);
  assert.deepEqual(closeGapOps(scene, [B]), [], "b touches a: no gap");
  assert.deepEqual(closeGapOps(scene, []), []);
});

// ---- gestures ----
const view: View = { pps: 100, scrollX: 0, scrollY: 0, width: 1200, height: 400 };
const ctx = (tool?: Ctx["tool"]): Ctx => ({ scene, view, selected: new Set(), selFlags: flagsOf(scene, []), tool });
const ev = (xSec: number, extra: Partial<PEvent> = {}): PEvent => ({ x: gut(view) + xSec * view.pps, y: RULER + LANE / 2, kind: "mouse", shift: false, additive: false, ...extra });

test("Alt on a cut rolls, on a free edge ripples, on a body slips (Shift slides); the drag ends in one op list", () => {
  const roll = pointerDown(ctx(), ev(4, { alt: true }));
  assert.equal(roll.g.k, "tool");
  assert.equal((roll.g as { tool: string }).tool, "roll");
  const moved = pointerMove(ctx(), roll.g, ev(4.5, { alt: true }));
  const up = pointerUp(ctx(), moved.g, ev(4.5, { alt: true }));
  assert.equal(up.fx.ops![0]!.op, "roll");
  assert.equal((up.fx.ops![0] as { to: number }).to, Math.round(sec(4.5) / ft) * ft);

  const ripple = pointerDown(ctx(), ev(8, { alt: true })); // b's end: no touching clip
  assert.equal((ripple.g as { tool: string }).tool, "ripple");
  const rup = pointerUp(ctx(), pointerMove(ctx(), ripple.g, ev(7, { alt: true })).g, ev(7, { alt: true }));
  assert.equal(rup.fx.ops![0]!.op, "ripple_trim");
  assert.equal((rup.fx.ops![0] as { delta: number }).delta, -Math.round(sec(1) / ft) * ft);

  const slip = pointerDown(ctx(), ev(2, { alt: true }));
  assert.equal((slip.g as { tool: string }).tool, "slip");
  const sup = pointerUp(ctx(), pointerMove(ctx(), slip.g, ev(2.5, { alt: true })).g, ev(2.5, { alt: true }));
  assert.equal(sup.fx.ops![0]!.op, "slip");
  assert.ok((sup.fx.ops![0] as { delta: number }).delta < 0, "dragging right shows earlier source");

  assert.equal((pointerDown(ctx(), ev(2, { alt: true, shift: true })).g as { tool: string }).tool, "slide");
});

test("the toolbar tool does the same without a key; with the select tool and no Alt nothing changes", () => {
  assert.equal((pointerDown(ctx("slide"), ev(2)).g as { tool: string }).tool, "slide");
  assert.equal((pointerDown(ctx("ripple"), ev(8)).g as { tool: string }).tool, "ripple");
  assert.equal(pointerDown(ctx("roll"), ev(8)).g.k !== "tool", true, "no touching clip on b's right edge falls back to the normal press");
  assert.notEqual(pointerDown(ctx(), ev(2)).g.k, "tool");
});

test("a fresh import has no spare footage: Alt-drag slip / roll say why, visibly, instead of doing nothing", () => {
  const p = structuredClone(newProject("x"));
  p.media.push(mediaRef("m1", "v.mp4", "u", video, null));
  // Two touching clips that use ALL of their media (20 s each, source 0-20), like two fresh imports side by side.
  p.sequences[0]!.tracks[0]!.clips.push(clip("a", 0, 0, 20), clip("b", 20, 0, 20));
  const fresh = buildScene(p);
  const c: Ctx = { scene: fresh, view, selected: new Set(), selFlags: flagsOf(fresh, []) };
  const slip = pointerDown(c, ev(5, { alt: true }));
  assert.equal(slip.g.k, "idle");
  assert.deepEqual(slip.fx.say, { key: "timeline.say.noRoom.slip" });
  assert.equal(slip.fx.visible, true);
  assert.equal(pointerDown(c, ev(20, { alt: true })).fx.say?.key, "timeline.say.noRoom.roll"); // the cut between them
});

test("on a shared edge the pointer's side picks the clip: left of the cut trims the left clip's end, right of it the right clip's start", () => {
  const none = flagsOf(scene, []);
  const y = RULER + LANE / 2;
  const at = (xSec: number) => handleAt(scene, view, none, gut(view) + xSec * view.pps, y, false, true);
  assert.deepEqual(at(3.97), { clip: A, edge: "end" });
  assert.deepEqual(at(4.03), { clip: B, edge: "start" });
});

test("edge auto-scroll: speed grows toward the edge, a drag origin follows the scroll", async () => {
  const { edgeSpeed, EDGE_ZONE, EDGE_MAX, scrolled, scrollsAtEdge, IDLE } = await import("../../apps/web/src/timeline/interact");
  assert.equal(edgeSpeed(500, 0, 1000), 0, "middle: still");
  assert.equal(edgeSpeed(1000, 0, 1000), EDGE_MAX, "at the right edge: full speed");
  assert.equal(edgeSpeed(0, 0, 1000), -EDGE_MAX, "at the left edge: full speed back");
  assert.ok(edgeSpeed(1000 - EDGE_ZONE / 2, 0, 1000) > 0 && edgeSpeed(1000 - EDGE_ZONE / 2, 0, 1000) < EDGE_MAX, "half way in: half speed");
  const g = { k: "marquee" as const, x0: 100, y0: 50, x1: 300, y1: 200 };
  assert.deepEqual(scrolled(g, 40, 10), { ...g, x0: 60, y0: 40 });
  assert.equal(scrolled(IDLE, 5, 5), IDLE);
  assert.equal(scrollsAtEdge(IDLE), false);
  assert.equal(scrollsAtEdge(g), true);
});

test("scene.keys: the keyframe times (seconds) of clips that have some, for the timeline's diamonds", () => {
  const p = structuredClone(newProject("x"));
  p.media.push(mediaRef("m1", "v.mp4", "u", video, null));
  const a = clip("a", 2, 0, 6), b = clip("b", 10, 0, 2);
  (a as { transform?: unknown }).transform = { position_x: { value: 0, keys: [{ t: 0, v: 0 }, { t: 3 * TICKS, v: 0.2 }] } };
  p.sequences[0]!.tracks[0]!.clips.push(a, b);
  const sc = buildScene(p);
  assert.deepEqual(sc.keys.get(0), [2, 5]);
  assert.equal(sc.keys.has(1), false, "no keys: no entry");
});

/** H-02: V1 = m 0-4 s (no sound) then p 4-8 s; A1 = x 0-3 s (unlinked) then s 4-8 s, p's linked sound. */
function linked() {
  const p = structuredClone(newProject("x"));
  p.media.push(mediaRef("m1", "v.mp4", "u", video, null));
  const [v1, a1] = p.sequences[0]!.tracks;
  v1!.clips.push(clip("m", 0, 2, 4), { ...clip("p", 4, 6, 4), link: "l1" });
  a1!.clips.push(clip("x", 0, 0, 3), { ...clip("s", 4, 6, 4), link: "l1" });
  const sc = buildScene(p);
  const at = (id: string) => sc.id.indexOf(id.padStart(32, "0"));
  return { sc, M: at("m"), P: at("p"), S: at("s"), X: at("x") };
}

test("H-02: a roll against a picture with linked sound moves that sound's start too, and its range is what the sound allows", () => {
  const { sc, M, P, S, X } = linked();
  const cuts = rollCuts(sc, M, "end");
  assert.deepEqual(cuts, [[M, P]]);
  const moves = linkedMoves(sc, [[M, 2], [P, 1]]);
  assert.deepEqual([...moves.keys()].sort(), [M, P, S].sort(), "the neighbour's sound follows; the unlinked clip before it does not");
  assert.equal(moves.has(X), false);
  const r = rollRangeAll(sc, cuts);
  assert.equal(r.lo, -sec(1), "the sound can only grow back into the 1 s gap before it");
  assert.equal(r.hi, sec(4) - sc.frameTicks);
  assert.deepEqual(rollOps(sc, cuts, -sc.frameTicks), [{ op: "roll", left: sc.id[M], right: sc.id[P], to: sec(4) - sc.frameTicks, links: true }]);
});

test("H-02: a slide next to a picture with linked sound is one linked op; the range counts the sound and its neighbours", () => {
  const { sc, M, P } = linked();
  const m = slideRange(sc, M)!;
  assert.deepEqual([m.lo, m.hi], [0, sec(4) - sc.frameTicks], "start of track on the left; p and its sound each keep a frame");
  const p = slideRange(sc, P)!;
  assert.deepEqual([p.lo, p.hi], [-sec(1), sec(14)], "the sound slides with p up to the unlinked clip; m grows into its 14 s of source");
  assert.deepEqual(slideOps(sc, P, sc.frameTicks), [{ op: "slide", clip: sc.id[P], delta: sc.frameTicks, links: true }]);
});

/** M5P-5: V1 = m 0-4 then p 4-8 (linked l1); A1 = n 0-4 (linked to m) then s 4-8 (linked to p). The cut at 4 s is on both tracks. */
function pair() {
  const p = structuredClone(newProject("x"));
  p.media.push(mediaRef("m1", "v.mp4", "u", video, null));
  const [v1, a1] = p.sequences[0]!.tracks;
  v1!.clips.push({ ...clip("m", 0, 2, 4), link: "l0" }, { ...clip("p", 4, 6, 4), link: "l1" });
  a1!.clips.push({ ...clip("n", 0, 2, 4), link: "l0" }, { ...clip("s", 4, 6, 4), link: "l1" });
  const sc = buildScene(p);
  const at = (id: string) => sc.id.indexOf(id.padStart(32, "0"));
  return { sc, P: at("p"), S: at("s"), N: at("n"), M: at("m") };
}

test("M5P-5: Alt-drag on the sound's edge at a linked cut rolls the sound alone (a J cut), and the toolbar's Roll tool stays linked", () => {
  const { sc, S, N } = pair();
  const c = (extra: Partial<Ctx> = {}): Ctx => ({ scene: sc, view, selected: new Set(), selFlags: flagsOf(sc, []), ...extra });
  const y = RULER + LANE + LANE / 2; // the sound is on the second row
  const down = pointerDown(c(), { ...ev(4, { alt: true }), y });
  assert.equal(down.g.k, "tool");
  const g = down.g as { tool: string; solo?: boolean; cuts: [number, number][] };
  assert.equal(g.tool, "roll");
  assert.equal(g.solo, true);
  assert.deepEqual(g.cuts, [[N, S]], "the sound's own cut, not the picture's");
  const up = pointerUp(c(), pointerMove(c(), down.g, { ...ev(3.5, { alt: true }), y }).g, { ...ev(3.5, { alt: true }), y });
  assert.equal(up.fx.ops!.length, 1);
  assert.deepEqual(up.fx.ops![0], { op: "roll", left: sc.id[N], right: sc.id[S], to: Math.round(sec(3.5) / sc.frameTicks) * sc.frameTicks, links: false }, "links: false, so the picture keeps its cut");
  // touch: no Alt key, the "Trim one side" toggle does the same
  const touch = pointerDown(c({ solo: true }), { ...ev(4), y, kind: "touch" });
  assert.equal((touch.g as { solo?: boolean }).solo, true);
  // without the toggle or Alt a plain press on the edge is not a roll
  assert.notEqual((pointerDown(c(), { ...ev(4), y, kind: "touch" }).g as { tool?: string }).tool, "roll");
  // the toolbar's Roll tool still moves the linked pair
  const tool = pointerDown(c({ tool: "roll" }), { ...ev(4), y });
  assert.equal((tool.g as { solo?: boolean }).solo, undefined);
  assert.equal((rollOps(sc, [[N, S]], sc.frameTicks)[0] as { links: boolean }).links, true);
});
