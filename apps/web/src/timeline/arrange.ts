/** Where a dragged selection lands (M2 drag-to-move). Pure, no DOM: the pointer handler (`interact.ts`) calls these on every move.
 *  `snapMove` pulls the selection's edges onto clip edges, the playhead and 0:00; `planHop` lets a clip jump over its neighbours (reorder)
 *  instead of stopping against them. Both are kept here so the engine's own snapping can replace `snapMove` later without touching the gesture code. */
import type { Op } from "@app/engine-client";
import { TICKS_PER_SECOND, type Scene } from "./scene";

/** Snap reach on screen, in CSS px (a fingertip-friendly pull that still lets you place a clip a frame away from an edge). */
export const SNAP_PX = 8;

export interface SnapResult {
  /** The shift to apply, in ticks. */
  delta: number;
  /** The timeline tick the selection snapped to (draw a guide there), or null when nothing was close. */
  guide: number | null;
}

/** Candidate targets: every unselected clip's start and end, the markers, the in/out points, the playhead and 0:00. */
export function targets(scene: Scene, sel: readonly number[], playhead: number | null): number[] {
  const skip = new Set(sel);
  const out: number[] = [0];
  if (playhead !== null) out.push(playhead);
  for (const m of scene.markers) out.push(m.ticks);
  if (scene.range) out.push(scene.range.start, scene.range.end);
  for (let i = 0; i < scene.clipCount; i++) {
    if (skip.has(i)) continue;
    out.push(scene.tStart[i]!, scene.tStart[i]! + scene.tDur[i]!);
  }
  return out;
}

/** A trimmed edge at `value` (frame-snapped, inside `[lo, hi]`) pulled onto the nearest clip edge, marker, in/out point or the playhead within `reach`
 *  ticks (editing polish EP-3: trims snapped to nothing, so "end the music with the video" or "cut to the playhead" overshot). `exclude`: the trimmed
 *  clip and the clips that trim with it (their own edges move). The guide is the tick it snapped to, or null. */
export function snapEdge(scene: Scene, exclude: readonly number[], value: number, lo: number, hi: number, playhead: number | null, reach: number): { value: number; guide: number | null } {
  let best = { value, guide: null as number | null };
  if (reach <= 0) return best;
  let bestD = reach + 1;
  for (const c of targets(scene, exclude, playhead)) {
    const d = Math.abs(c - value);
    if (d < bestD && c >= lo && c <= hi) { bestD = d; best = { value: c, guide: c }; }
  }
  // Lane L (M6): with nothing else in reach, a trim also lands on a whole second (the nearest frame to it, so 29.97 fps stays on the frame grid): "end at 20 s".
  if (best.guide === null) {
    const ft = scene.frameTicks > 0 ? scene.frameTicks : 1;
    const sec = Math.round(value / TICKS_PER_SECOND) * TICKS_PER_SECOND;
    const c = Math.round(sec / ft) * ft;
    if (Math.abs(c - value) <= reach && c >= lo && c <= hi) best = { value: c, guide: c };
  }
  return best;
}

/** The selection's first start and last end, in ticks. */
export function span(scene: Scene, sel: readonly number[]): { start: number; end: number } {
  let start = Infinity, end = -Infinity;
  for (const i of sel) {
    start = Math.min(start, scene.tStart[i]!);
    end = Math.max(end, scene.tStart[i]! + scene.tDur[i]!);
  }
  return { start, end };
}

/** `delta` (already frame-snapped and clamped to `[lo, hi]`) pulled onto the nearest edge or playhead within `reach` ticks. */
export function snapMove(scene: Scene, sel: readonly number[], delta: number, lo: number, hi: number, playhead: number | null, reach: number): SnapResult {
  if (sel.length === 0) return { delta, guide: null };
  const s = span(scene, sel);
  let best: SnapResult = { delta, guide: null };
  let bestD = reach + 1;
  for (const c of targets(scene, sel, playhead)) {
    for (const edge of [s.start + delta, s.end + delta]) {
      const d = c - edge;
      if (Math.abs(d) < bestD && delta + d >= lo && delta + d <= hi) { bestD = Math.abs(d); best = { delta: delta + d, guide: c }; }
    }
  }
  return best;
}

/** What a hop looks like: `n` > 0 jumps over the next `n` clips to the right, `n` < 0 over the previous ones. */
export interface Hop {
  n: number;
  /** Ticks every selected clip shifts by (the neighbours' total length, signed). */
  shift: number;
  /** The tick where the moved block now meets the neighbours (for the guide line). */
  edge: number;
}

interface TrackPlan { sel: number[]; next: number[]; prev: number[] }

/** Per track: the selected clips and the unselected neighbours on each side. Null when an unselected clip sits between selected ones on a track (a hop would be ambiguous). */
function plans(scene: Scene, sel: readonly number[]): Map<number, TrackPlan> | null {
  const skip = new Set(sel);
  const by = new Map<number, TrackPlan>();
  for (const i of sel) {
    const t = scene.clipTrack[i]!;
    if (!by.has(t)) by.set(t, { sel: [], next: [], prev: [] });
    by.get(t)!.sel.push(i);
  }
  for (const [t, p] of by) {
    p.sel.sort((a, b) => scene.tStart[a]! - scene.tStart[b]!);
    const lo = scene.trackFirst[t]!, hi = scene.trackFirst[t + 1]!;
    const first = scene.tStart[p.sel[0]!]!;
    const last = scene.tStart[p.sel[p.sel.length - 1]!]! + scene.tDur[p.sel[p.sel.length - 1]!]!;
    for (let j = lo; j < hi; j++) {
      if (skip.has(j)) continue;
      const s = scene.tStart[j]!, e = s + scene.tDur[j]!;
      if (s >= last) p.next.push(j);
      else if (e <= first) p.prev.unshift(j); // nearest first
      else return null;
    }
  }
  return by;
}

/**
 * Where every clip that a reorder moves ends up (H-04), mirroring the engine's `reorder` op with `links`: on each track of the selection the
 * selected run jumps over `n` neighbours (the lead's track first; a selected clip linked to one on the lead's track is carried by that link,
 * not hopped), the jumped clips settle packed where the run was, and every clip that moves takes its linked partners (unlocked tracks) along.
 * Null when the engine would refuse it (no such neighbours, a gap in the run, a locked track, or anything landing on another clip).
 */
export function reorderPlan(scene: Scene, sel: readonly number[], n: number): Map<number, number> | null {
  if (sel.length === 0 || n === 0) return null;
  const lead = scene.clipTrack[sel[0]!]!;
  const led = new Set(sel.filter((i) => scene.clipTrack[i] === lead && scene.link[i]).map((i) => scene.link[i]!));
  const hop = sel.filter((i) => scene.clipTrack[i] === lead || !scene.link[i] || !led.has(scene.link[i]!));
  const by = plans(scene, hop);
  if (!by) return null;
  const right = n > 0, k = Math.abs(n);
  const plan = new Map<number, number>();
  const order: number[] = [];
  const jumpedAll: number[] = [];
  for (const t of [...by.keys()].sort((a, b) => a - b)) {
    const p = by.get(t)!;
    const jumped = (right ? p.next : p.prev).slice(0, k);
    if (jumped.length < k) return null;
    const shift = jumped.reduce((a, j) => a + scene.tDur[j]!, 0);
    const first = scene.tStart[p.sel[0]!]!;
    const lastI = p.sel[p.sel.length - 1]!;
    for (const i of hop) if (scene.clipTrack[i] === t) { plan.set(i, scene.tStart[i]! + (right ? shift : -shift)); order.push(i); }
    let to = right ? first : scene.tStart[lastI]! + scene.tDur[lastI]! - shift;
    for (const j of right ? jumped : [...jumped].reverse()) { plan.set(j, to); jumpedAll.push(j); to += scene.tDur[j]!; }
  }
  for (const i of [...order, ...jumpedAll]) {
    const g = scene.link[i] ? scene.linkGroups.get(scene.link[i]!) : undefined;
    const d = plan.get(i)! - scene.tStart[i]!;
    for (const o of g ?? []) if (!plan.has(o) && !scene.trackLocked[scene.clipTrack[o]!]) plan.set(o, scene.tStart[o]! + d);
  }
  for (const [i, to] of plan) if (to === scene.tStart[i]) plan.delete(i);
  // The engine's own checks: unlocked, never before 0, nothing overlapping on any track it touches.
  const touched = new Set<number>();
  for (const [i, to] of plan) {
    const t = scene.clipTrack[i]!;
    if (scene.trackLocked[t] || to < 0) return null;
    touched.add(t);
  }
  for (const t of touched) {
    const iv: [number, number][] = [];
    for (let j = scene.trackFirst[t]!; j < scene.trackFirst[t + 1]!; j++) { const s0 = plan.get(j) ?? scene.tStart[j]!; iv.push([s0, s0 + scene.tDur[j]!]); }
    iv.sort((a, b) => a[0] - b[0]);
    for (let j = 1; j < iv.length; j++) if (iv[j]![0] < iv[j - 1]![1]) return null;
  }
  return plan;
}

/** The clips a reorder op names: the selection minus the clips carried by a link to the lead's track, the lead first. */
function hopClips(scene: Scene, sel: readonly number[]): number[] {
  const lead = scene.clipTrack[sel[0]!]!;
  const led = new Set(sel.filter((i) => scene.clipTrack[i] === lead && scene.link[i]).map((i) => scene.link[i]!));
  return sel.filter((i) => scene.clipTrack[i] === lead || !scene.link[i] || !led.has(scene.link[i]!));
}

/**
 * Clips jumped over when the selection is dragged `dx` ticks: one more neighbour (on the lead clip's track) for each whose middle the
 * leading edge has passed, as long as the engine can do that reorder with every picture keeping its sound (`reorderPlan`).
 * Returns null when the selection should stay a plain move.
 */
export function planHop(scene: Scene, sel: readonly number[], dx: number, lead: number): Hop | null {
  if (sel.length === 0 || dx === 0) return null;
  const order = [lead, ...sel.filter((i) => i !== lead)];
  const by = plans(scene, hopClips(scene, order));
  if (!by) return null;
  const dir = dx > 0 ? "next" : "prev";
  const mine = by.get(scene.clipTrack[lead]!);
  if (!mine) return null;
  const s = span(scene, mine.sel);
  let n = 0, shift = 0;
  for (;;) {
    const j = mine[dir][n];
    if (j === undefined) break;
    const mid = scene.tStart[j]! + scene.tDur[j]! / 2;
    const passed = dir === "next" ? s.end + dx >= mid : s.start + dx <= mid;
    if (!passed || !reorderPlan(scene, order, dir === "next" ? n + 1 : -(n + 1))) break;
    shift += scene.tDur[j]!;
    n++;
  }
  if (n === 0) return null;
  return dir === "next" ? { n, shift, edge: s.end + shift } : { n: -n, shift: -shift, edge: s.start - shift };
}

/** The op for a hop: ONE linked `reorder` (one undo step); the engine parks, shifts and settles the clips and moves their sounds along. */
export function hopOps(scene: Scene, sel: readonly number[], n: number): Op[] {
  if (sel.length === 0 || !reorderPlan(scene, sel, n)) return [];
  return [{ op: "reorder", clips: hopClips(scene, sel).map((i) => scene.id[i]!), n, links: true }];
}

/** Keyboard reorder: the selection hops over ONE neighbour (`dir` 1 = later). Empty when there is none or the engine would refuse it. */
export function hopStep(scene: Scene, sel: readonly number[], dir: 1 | -1): Op[] {
  return hopOps(scene, sel, dir);
}

/** Where a media item dropped at `tick` lands: pulled onto the nearest clip edge, the playhead or 0:00 within `reach`, else on a whole frame. */
export function snapDrop(scene: Scene, tick: number, playhead: number | null, reach: number, frameTicks: number): SnapResult {
  let best: SnapResult = { delta: Math.max(0, Math.round(tick / frameTicks) * frameTicks), guide: null };
  let bestD = reach + 1;
  for (const c of targets(scene, [], playhead)) {
    const d = Math.abs(c - tick);
    if (d < bestD) { bestD = d; best = { delta: c, guide: c }; }
  }
  return best;
}
