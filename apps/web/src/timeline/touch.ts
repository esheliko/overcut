/** Touch and pen helpers of the timeline (M5 lane C): palm rejection, the off-screen trim cue and the collapsed reorder strip. Pure: no DOM, no engine. */
import { gut, laneH, laneY, timeToX, type View } from "./view";
import type { Scene } from "./scene";

/** A touch whose contact is at least this wide or tall (CSS px) is a resting palm, not a finger (a fingertip is 8-25 px; browsers report 1 or 0 when they do not know). */
export const PALM_PX = 44;
/** After the pen was last seen (hover or contact) touches are ignored this long (ms): the palm lands just before and just after the nib. */
export const PEN_GRACE_MS = 500;

export interface PalmState { /** Time (ms) of the last pen event, -Infinity = never. */ penAt: number; /** Pen contacts down now. */ penDown: number }
export const newPalm = (): PalmState => ({ penAt: -Infinity, penDown: 0 });
/** Notes a pen event at `now` (hover, down, move, up); `down` = +1 on contact start, -1 on contact end. */
export function notePen(s: PalmState, now: number, down = 0): void {
  s.penAt = now;
  s.penDown = Math.max(0, s.penDown + down);
}
export interface Contact { pointerType: string; width: number; height: number }
/** Whether a pointer is a palm to ignore: any touch while a pen is down or was near within the grace, or a touch with a very large contact area. Mouse and pen are never palms. */
export function isPalm(s: PalmState, e: Contact, now: number): boolean {
  if (e.pointerType !== "touch") return false;
  if (s.penDown > 0 || now - s.penAt <= PEN_GRACE_MS) return true;
  return Math.max(e.width, e.height) >= PALM_PX;
}

/** Edge cue: a selected clip whose start or end is off screen on a phone gets a 44 px button at that side of the canvas (tap = bring that edge into reach). */
export const CUE = 44;
export interface Cue { side: "left" | "right"; /** Canvas y of the button's top. */ y: number; /** Time (s) of the edge it brings in. */ sec: number }
/** Where an off-screen edge sits after a cue tap: this far in from the canvas edge, enough room for a 44 px handle under a thumb. */
export const CUE_INSET = 64;
export function trimCues(scene: Scene, v: View, flags: Uint8Array): Cue[] {
  const out: Cue[] = [];
  let a = Infinity, b = -Infinity, track = -1;
  for (let i = 0; i < scene.clipCount; i++) {
    if (flags[i] !== 1) continue;
    if (track < 0) track = scene.clipTrack[i]!;
    if (scene.clipTrack[i] !== track) continue; // the cue belongs to the first selected clip's lane
    a = Math.min(a, scene.start[i]!); b = Math.max(b, scene.end[i]!);
  }
  if (track < 0) return out;
  const y = laneY(v, track), h = laneH(v, track), top = Math.round(y + Math.max(0, (h - CUE) / 2));
  const xa = timeToX(v, a), xb = timeToX(v, b);
  if (xb > v.width) out.push({ side: "right", y: top, sec: b });
  if (xa < gut(v) && xb > gut(v) + CUE_INSET) out.push({ side: "left", y: top, sec: a });
  return out;
}
/** The cue under canvas point (x, y), or null. */
export function cueAt(cues: readonly Cue[], v: View, x: number, y: number): Cue | null {
  for (const c of cues) {
    const x0 = c.side === "right" ? v.width - CUE : gut(v);
    if (x >= x0 && x < x0 + CUE && y >= c.y && y < c.y + CUE) return c;
  }
  return null;
}
/** The scrollX that puts time `sec` at CUE_INSET px inside the canvas side the cue sits at. */
export const cueScroll = (v: View, c: Cue): number => {
  const target = c.side === "right" ? v.width - CUE_INSET : gut(v) + CUE_INSET;
  return gut(v) + c.sec * v.pps - target;
};

/** Collapsed reorder strip (CapCut): the main track's `n` clips as equal slots across the clip area while one is carried. A project with many clips keeps
 *  every slot at least MIN_SLOT wide, so the strip is wider than the screen and scrolls (`off` px; edge auto-scroll while dragging, FU-1). */
export interface Slots { x0: number; w: number; n: number; /** Most `off` can scroll. */ max: number }
export const SLOT_PAD = 6;
export const MIN_SLOT = 44;
export function slotLayout(v: View, n: number, off = 0): Slots {
  const base = gut(v) + SLOT_PAD, room = Math.max(1, v.width - base - SLOT_PAD);
  const w = Math.min(96, Math.max(MIN_SLOT, room / Math.max(1, n)));
  const max = Math.max(0, Math.round(w * n - room));
  return { x0: base - Math.max(0, Math.min(max, off)), w, n, max };
}
/** Slot index (0..n-1) under x, clamped. */
export const slotAt = (s: Slots, x: number): number => Math.max(0, Math.min(s.n - 1, Math.floor((x - s.x0) / s.w)));

/** M5 lane N (M5A-18, Michal: "aimed at the 12 s cut, landed at 29 s"): a fling coasts gentler and shorter than before (tau 325 ms, no cap). Lane AO
 *  (FU-27): 220 still ran ~40 % past the finger in the S24 sims; 160 stops a flick about a quarter sooner, like a native list. Slow drags (under
 *  FLING_MIN) never coast, so scrub precision is untouched. */
export const FLING_TAU_MS = 160;
/** The fastest a fling coasts, px per ms: a hard flick travels at most FLING_VMAX * FLING_TAU_MS px (330) past the finger. */
export const FLING_VMAX = 1.4;
/** A fling that would stop this close (px) to a cut stops on the cut. */
export const FLING_SNAP_PX = 40;
/**
 * Where a horizontal fling comes to rest: `scrollX` now, release speed `vx` (px/ms, capped), `offset` = the centre line's x in content px
 * (centreX - gutter), `cuts` = clip starts and ends in seconds. Exponential coasting travels vx * tau; when that lands within FLING_SNAP_PX of a cut the
 * rest point moves onto the cut (`cut: true`), so the playhead settles on the edit a person flicked towards. Pure.
 */
export function flingRest(scrollX: number, vx: number, pps: number, offset: number, cuts: ArrayLike<number>): { x: number; cut: boolean } {
  const v = Math.max(-FLING_VMAX, Math.min(FLING_VMAX, vx));
  const land = scrollX + v * FLING_TAU_MS;
  const t = (land + offset) / pps;
  let best = -1, bestD = Math.max(FLING_SNAP_PX, Math.min(0.5 * pps, 120)) / pps; // M5F-11: within FLING_SNAP_PX, or half a second when zoomed in
  for (let k = 0; k < cuts.length; k++) { const d = Math.abs(cuts[k]! - t); if (d <= bestD) { bestD = d; best = cuts[k]!; } }
  return best >= 0 ? { x: best * pps - offset, cut: true } : { x: land, cut: false };
}

/**
 * Playhead detent (CapCut): with the centred playhead, a slow finger drag that brings a cut (any clip's start or end, 0:00 or the project's end) within `px`
 * screen px of the line holds the cut exactly on the line, so "split right here" and "start the music at this clip" land on the edit without frame-hunting.
 * The finger keeps its own position (`raw`, the scroll it asks for); once it travels past `px` the content follows it again. `starts`/`ends` are clip times in
 * seconds (the scene's arrays), `offset` = the centre line's x in content px (centreX - gutter). Returns the scroll to show and the cut it holds (seconds, or
 * null). Pure, no allocation (runs once per frame of a drag).
 */
export function panDetent(raw: number, pps: number, offset: number, starts: ArrayLike<number>, ends: ArrayLike<number>, n: number, endSec: number, px: number): { x: number; cut: number | null } {
  if (!(px > 0) || !(pps > 0)) return { x: raw, cut: null };
  const t = (raw + offset) / pps, tol = px / pps + 1e-9; // inclusive at the snap distance despite rounding
  let best = Number.NaN, bestD = tol;
  for (let i = -1; i < n; i++) { // i = -1: 0:00 and the project's end
    const a = i < 0 ? 0 : starts[i]!, b = i < 0 ? endSec : ends[i]!;
    const da = Math.abs(a - t), db = Math.abs(b - t);
    if (da <= bestD) { bestD = da; best = a; }
    if (db <= bestD && (i >= 0 || endSec > 0)) { bestD = db; best = b; }
  }
  return Number.isNaN(best) ? { x: raw, cut: null } : { x: best * pps - offset, cut: best };
}
