/** Pure hit-testing for the canvas timeline; reused by M1-034 editing. No DOM. */
import { firstEndingAfter, type Scene } from "./scene";
import { mainTrack } from "./ripple";
import { gut, laneH, laneTop, laneY, LANE, RULER, rowAtY, xToTime, type View } from "./view";

export type Hit =
  | { kind: "ruler"; time: number }
  | { kind: "gutter"; track: number }
  | { kind: "clip"; track: number; clip: number; time: number; edge: "start" | "end" | null }
  | { kind: "track"; track: number; time: number }
  | { kind: "empty"; time: number };

/** The "+ Video" / "+ Audio" buttons in the track column, just under the last track (UX r15: adding a track was hidden in a menu). 44 px tall: a touch target. Null on the phone's compact headers. */
export function addTrackRect(scene: Scene, v: View, kind: "video" | "audio"): { x: number; y: number; w: number; h: number } | null {
  if (v.compact) return null;
  const w = Math.floor((gut(v) - 28) / 2);
  return { x: 10 + (kind === "audio" ? w + 8 : 0), y: RULER + laneTop(v, scene.trackCount) - v.scrollY + 10, w, h: 44 };
}
/** Which add-track button (x, y) is on, or null. */
export function addTrackAt(scene: Scene, v: View, x: number, y: number): "video" | "audio" | null {
  for (const kind of ["video", "audio"] as const) {
    const r = addTrackRect(scene, v, kind);
    if (r && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h && y > RULER) return kind;
  }
  return null;
}

/** Track row under a canvas y, or -1. */
export function trackAtY(scene: Scene, v: View, y: number): number {
  if (y < RULER) return -1;
  const t = rowAtY(v, y);
  return t >= 0 && t < scene.trackCount ? t : -1;
}

/** Clip containing `sec` in a track (binary search), or -1. */
export function clipAtTime(scene: Scene, track: number, sec: number): number {
  const lo = scene.trackFirst[track]!;
  const hi = scene.trackFirst[track + 1]!;
  const i = firstEndingAfter(scene, lo, hi, sec);
  return i < hi && scene.start[i]! <= sec ? i : -1;
}

/** `edgePx`: grab zone at each clip edge (use ~16 for touch). */
export function hitTest(scene: Scene, v: View, x: number, y: number, edgePx = 8): Hit {
  const time = xToTime(v, x);
  if (y < RULER) return x < gut(v) ? { kind: "empty", time } : { kind: "ruler", time };
  const track = trackAtY(scene, v, y);
  if (track < 0) return { kind: "empty", time };
  if (x < gut(v)) return { kind: "gutter", track };
  const clip = clipAtTime(scene, track, time);
  if (clip < 0) return { kind: "track", track, time };
  const edge = (x - (gut(v) + scene.start[clip]! * v.pps - v.scrollX) <= edgePx) ? "start"
    : ((gut(v) + scene.end[clip]! * v.pps - v.scrollX) - x <= edgePx ? "end" : null);
  return { kind: "clip", track, clip, time, edge };
}

/** Total width of a trim handle's grab zone in CSS px: 44 for touch (the minimum touch target), 16 for a mouse or pen. */
export const HANDLE_TOUCH = 44;
export const HANDLE_MOUSE = 16;
/** Narrower than this (px) an unselected clip's edges are not trim handles for a mouse press: the first press selects the piece. */
export const PICK_MIN_W = 24;

/** The seam under (x, y): the boundary between two clips on one track that touch (the first one's end is the second one's start),
 *  or null. Only seams with a selected clip on either side count, unless `any` (mouse): then every seam counts. The nearest seam wins. */
export function seamAt(scene: Scene, v: View, selected: Uint8Array, x: number, y: number, touch: boolean, any = false): { left: number; right: number } | null {
  const track = trackAtY(scene, v, y);
  if (track < 0 || x < gut(v)) return null;
  const zone = touch ? HANDLE_TOUCH : HANDLE_MOUSE;
  const lo = scene.trackFirst[track]!, hi = scene.trackFirst[track + 1]!;
  let best: { left: number; right: number } | null = null, bestD = Infinity;
  for (let i = lo; i + 1 < hi; i++) {
    if (scene.tStart[i]! + scene.tDur[i]! !== scene.tStart[i + 1]!) continue;
    if (!any && !selected[i] && !selected[i + 1]) continue;
    const bx = gut(v) + scene.end[i]! * v.pps - v.scrollX, d = Math.abs(x - bx);
    if (d <= zone / 2 && d < bestD) { best = { left: i, right: i + 1 }; bestD = d; }
  }
  return best;
}

/** How far a trim handle's grab zone reaches INSIDE the clip, in CSS px: the drawn handle (10 px, `draw.ts`) plus 2 px of slack, never more
 *  than a third of the clip. The rest of the 44 / 16 px target lies outside the edge (FP-4: half of 44 px inside swallowed the body, so a drag
 *  starting 15 px in trimmed instead of moving). */
export const HANDLE_INSIDE = 12;
/** Touch: only selected clips have handles, and the grab zone is the drawn handle (16 px, 2 px in from the edge, `draw.ts`), never more than a
 *  quarter of the clip. History: UX r17 B-7 had 44 px (23 in, 21 out, also onto a neighbour at a cut); EP-1 cut the inside to 16; sim9 P1 found
 *  the 28 px that still reached OUTSIDE trimmed the selected clip on an ordinary swipe that began on the next clip. A drag elsewhere scrolls. */
export const HANDLE_INSIDE_TOUCH = 18;
/** Touch (sim9 P1: a swipe that began on the NEXT clip, 10 px past a selected 85 px clip's end, trimmed it from 6.0 s to 1.9 s): how far the zone
 *  reaches outside the clip into empty space. Onto a touching neighbour it reaches nothing: a drag there scrolls. */
export const HANDLE_OUTSIDE_TOUCH = 8;

/** Trim handle under (x, y) among the clips flagged in `selected`, or null. The zone straddles the edge: at most `HANDLE_INSIDE` px (and a
 *  third of the clip) inside, the rest outside, so it is always `zone` px wide and a narrow clip keeps a body to grab. Where the edge touches
 *  another clip (a cut) the outside part stops at half the zone, so the neighbour keeps its body too. The nearest edge wins where zones overlap.
 *  `any` (mouse only): every clip's edge counts, not just the selected ones, so a first-time user can drag an edge without selecting first. */
export function handleAt(scene: Scene, v: View, selected: Uint8Array, x: number, y: number, touch: boolean, any = false): { clip: number; edge: "start" | "end" } | null {
  const track = trackAtY(scene, v, y);
  if (track < 0 || x < gut(v)) return null;
  const here = handleOn(scene, v, selected, x, track, touch, any);
  if (here || !touch) return here;
  // A thin side lane (round 9) is 26 px tall: a finger a little above or below a selected clip's edge there still takes its handle, so the target stays 44 px tall.
  for (const t of [track - 1, track + 1]) {
    if (t < 0 || t >= scene.trackCount || laneH(v, t) >= HANDLE_TOUCH) continue;
    const reach = (HANDLE_TOUCH - laneH(v, t)) / 2, top = laneY(v, t);
    if (y < top - reach || y > top + laneH(v, t) + reach) continue;
    const near = handleOn(scene, v, selected, x, t, touch, false);
    if (near) return near;
  }
  return null;
}
function handleOn(scene: Scene, v: View, selected: Uint8Array, x: number, track: number, touch: boolean, any: boolean): { clip: number; edge: "start" | "end" } | null {
  const zone = touch ? HANDLE_TOUCH : HANDLE_MOUSE;
  const lo = scene.trackFirst[track]!, hi = scene.trackFirst[track + 1]!;
  const t = xToTime(v, x), reach = zone / v.pps;
  let best: { clip: number; edge: "start" | "end" } | null = null, bestD = Infinity;
  for (let i = firstEndingAfter(scene, lo, hi, t - reach); i < hi && scene.start[i]! - reach <= t; i++) {
    if (!any && !selected[i]) continue;
    const w = (scene.end[i]! - scene.start[i]!) * v.pps;
    if (any && !selected[i] && w < PICK_MIN_W) continue; // A7/K5: a sliver between two cuts is picked first (a press selects it), its edges trim once it is selected
    const inside = touch ? Math.min(HANDLE_INSIDE_TOUCH, w / 4) : Math.min(HANDLE_INSIDE, zone / 2, w / 3), far = zone - inside;
    const cutBefore = i > lo && scene.tStart[i - 1]! + scene.tDur[i - 1]! === scene.tStart[i]!;
    const cutAfter = i + 1 < hi && scene.tStart[i]! + scene.tDur[i]! === scene.tStart[i + 1]!;
    const x0 = gut(v) + scene.start[i]! * v.pps - v.scrollX, x1 = x0 + w;
    // Mouse: at a cut the outside part stops at half the zone. Touch (sim9 P1): the zone hugs the drawn handle and never reaches onto a neighbour; into
    // empty space it reaches HANDLE_OUTSIDE_TOUCH px at most, and never past the gap to the next clip.
    let outS: number, outE: number;
    if (touch) {
      const gapS = i > lo ? x0 - (gut(v) + scene.end[i - 1]! * v.pps - v.scrollX) : Infinity;
      const gapE = i + 1 < hi ? (gut(v) + scene.start[i + 1]! * v.pps - v.scrollX) - x1 : Infinity;
      outS = cutBefore ? 0 : Math.max(0, Math.min(HANDLE_OUTSIDE_TOUCH, gapS));
      outE = cutAfter ? 0 : Math.max(0, Math.min(HANDLE_OUTSIDE_TOUCH, gapE));
    } else {
      outS = cutBefore ? Math.min(far, zone / 2) : far;
      outE = cutAfter ? Math.min(far, zone / 2) : far;
    }
    const ds = Math.abs(x - x0), de = Math.abs(x - x1);
    // On a shared edge (a cut) the pointer's side picks: right of it = the right clip's start, left of it = the left clip's end.
    if (x >= x0 - outS && x <= x0 + inside && (ds < bestD || (x >= x0 && ds <= bestD + 0.5))) { best = { clip: i, edge: "start" }; bestD = ds; }
    if (x >= x1 - inside && x <= x1 + outE && de < bestD) { best = { clip: i, edge: "end" }; bestD = de; }
  }
  return best;
}

/** Audit 3 (O19: "nothing between two clips says transition"): CapCut's small square on each cut of the main track. Its drawn size and the half
 *  width of its target, in CSS px (touch: 26 px across, the drawn 22 px and a little; mouse: 24). */
export const JOIN_DRAW = 18;
export const JOIN_HALF_TOUCH = 13; // audit 4 (Y3): 16 opened the Transition tab on taps meant for the clip beside it
export const JOIN_HALF_MOUSE = 12; // M4 sim9 P2 (N3): 10 (20 px) was missed by eye and selected the clip; 24 px. A drag on it still trims (pointerDown keeps the trim)
/** M5F-5 (lane Z): every cut of the main track gets a button at any zoom. Beside a narrow piece the mark shrinks (never under JOIN_MIN) and its
 *  target keeps a third of the piece's width free for taps on the clip itself; the narrowest piece (px) that still gets one is JOIN_ROOM. */
export const JOIN_ROOM = 12;
export const JOIN_MIN = 12;
/** The drawn size and the half width of the target for a cut whose narrower neighbour is `room` px wide. Touch: a 24 px mark and a 44 px target
 *  when there is room; mouse: the old 18 px mark and 24 px target. */
export function joinSize(room: number, touch: boolean): { draw: number; half: number } {
  const maxHalf = touch ? 22 : JOIN_HALF_MOUSE, maxDraw = JOIN_DRAW; // M5P-31: the mark is small on touch too (it covered short clips' thumbnails); the 44 px target is `half`
  const half = Math.max(5, Math.min(maxHalf, room / 3));
  return { draw: Math.max(JOIN_MIN, Math.min(maxDraw, room - 4, half * 2 - 2)), half };
}
/** FU-27: how far the target of a cut button reaches to the left and to the right of the cut, for a left piece `wl` px wide and a right one `wr` px.
 *  Each side keeps at most a third of its own piece free for taps on the clip itself, so beside a narrow piece the target is short on that side;
 *  a piece at least three times as wide as that one then gives what is missing, so a finger still has a 44 px reach (touch), never more than half of that piece (the far cut's button
 *  has the other half) and never past `maxHalf` there. */
export function joinReach(wl: number, wr: number, touch: boolean): { left: number; right: number } {
  const maxHalf = touch ? 22 : JOIN_HALF_MOUSE;
  let left = Math.max(5, Math.min(maxHalf, wl / 3)), right = Math.max(5, Math.min(maxHalf, wr / 3));
  const want = maxHalf * 2;
  // Only a piece at least three times as wide as its neighbour gives: two pieces of similar width would otherwise cover each other's bodies.
  if (touch && left + right < want && Math.max(wl, wr) >= 3 * Math.min(wl, wr)) {
    if (wl <= wr) right = Math.min(want - left, Math.max(right, wr / 2), 2 * maxHalf - 5);
    else left = Math.min(want - right, Math.max(left, wl / 2), 2 * maxHalf - 5);
  }
  return { left, right };
}
/** The cuts that show a transition button: on the main track, where two clips touch and no transition is set yet (a set one shows its bow-tie,
 *  which is the same target). On touch not beside a selected clip, whose trim handle owns that spot. Calls `f(right, x, room)` with the clip after the cut. */
export function eachJoin(scene: Scene, v: View, selected: Uint8Array | null, touch: boolean, width: number, f: (right: number, x: number, room: number, wl: number, wr: number) => void): void {
  const t = mainTrack(scene);
  if (t < 0) return;
  const lo = scene.trackFirst[t]!, hi = scene.trackFirst[t + 1]!;
  const t0 = v.scrollX / v.pps - 1, t1 = (v.scrollX + width) / v.pps + 1;
  for (let i = Math.max(lo, firstEndingAfter(scene, lo, hi, t0)); i + 1 < hi && scene.start[i]! < t1; i++) {
    if (scene.tStart[i]! + scene.tDur[i]! !== scene.tStart[i + 1]!) continue;
    if (touch && selected && (selected[i] || selected[i + 1])) continue;
    const wl = (scene.end[i]! - scene.start[i]!) * v.pps, wr = (scene.end[i + 1]! - scene.start[i + 1]!) * v.pps;
    const room = Math.min(wl, wr);
    if (room < JOIN_ROOM) continue; // a sliver: nothing fits (the Effects tool still reaches the cut)
    const x = gut(v) + scene.end[i]! * v.pps - v.scrollX;
    if (x < gut(v) || x > width) continue;
    f(i + 1, x, room, wl, wr);
  }
}
/** The transition button under (x, y): the index of the clip after the cut (the transition into it plays there), or -1. */
export function joinAt(scene: Scene, v: View, selected: Uint8Array | null, x: number, y: number, touch: boolean): number {
  const t = mainTrack(scene);
  if (t < 0 || trackAtY(scene, v, y) !== t) return -1;
  const cy = laneY(v, t) + LANE / 2, top = touch ? 22 : JOIN_HALF_MOUSE;
  if (Math.abs(y - cy) > top) return -1;
  let best = -1, bestD = Infinity;
  eachJoin(scene, v, selected, touch, x + top + 1 + 22, (right, bx, room, wl, wr) => {
    const reach = joinReach(wl, wr, touch), half = joinSize(room, touch).half, d = Math.abs(x - bx), dx = x - bx;
    // Left of the cut the target is the left piece's share, right of it the right piece's; up and down it keeps the old half height (a finger's 44 px on touch).
    if ((dx < 0 ? -dx <= reach.left : dx <= reach.right) && Math.abs(y - cy) <= (touch ? Math.max(half, 22) : half) && d < bestD) { best = right; bestD = d; }
  });
  return best;
}
