/** Pure planning for the ripple / roll / slip / slide tools (TL-04, M2-045): limits and the engine ops. Never mutates; the engine owns the project (ADR 0006).
 *  All values are integer ticks. The engine refuses an edit that does not fit whole, so every range here is conservative (rounded inwards).
 *  Ripples (trim, delete, gap close) are ONE op with `links: true` (H-01): the engine trims or deletes the linked partners too and every clip it shifts takes
 *  its linked partners along, so no ripple can pull a picture away from its sound. Roll, slide and speed are ONE linked op too (H-02, H-03): the engine
 *  moves the partners of every clip whose edge moves, also those of the NEIGHBOUR, and `linkedMoves` mirrors it so the range is what all of them allow.
 *  Slip sends the same edit for each partner in one op list (it changes no timing). */
import type { Op } from "@app/engine-client";
import { flagsOf, groupReps, laneChanger, laneOps, lanePlan, laneStepOps, partnersOf, snapDelta } from "./edit";
import type { Scene } from "./scene";

export type Tool = "select" | "ripple" | "roll" | "slip" | "slide";
export const TOOLS: readonly Tool[] = ["select", "ripple", "roll", "slip", "slide"];

export interface Range { lo: number; hi: number }

/** Clip `i` and its linked partners on unlocked tracks. */
export const group = (scene: Scene, i: number): number[] => [i, ...partnersOf(scene, i).filter((j) => !scene.trackLocked[scene.clipTrack[j]!])];

const speed = (scene: Scene, i: number) => ({ num: scene.speedNum[i]! || 1, den: scene.speedDen[i]! || 1 });
const endOf = (scene: Scene, i: number) => scene.tStart[i]! + scene.tDur[i]!;
/** Timeline ticks of source available before the clip's first frame. */
const reveal = (scene: Scene, i: number) => { const { num, den } = speed(scene, i); return Math.floor((scene.tSrcIn[i]! * den) / num); };
/** What a start trim may reveal: a picture or a title has no source limit (audit 4, M2); a roll or a slip still keeps its source point. */
const trimReveal = (scene: Scene, i: number) => (scene.timeless[i] ? Infinity : reveal(scene, i));
/** Timeline ticks of source available after the clip's last frame (Infinity when the media length is unknown). */
const tailRoom = (scene: Scene, i: number) => {
  const md = scene.mediaDur[i]!;
  if (!(md > 0)) return Infinity;
  const { num, den } = speed(scene, i);
  return Math.max(0, Math.floor(((md - scene.tSrcIn[i]!) * den) / num) - scene.tDur[i]!);
};

/** The range every clip in the group allows, as the intersection of `of(j)`. */
function across(scene: Scene, i: number, of: (j: number) => Range | null): Range | null {
  let lo = -Infinity, hi = Infinity;
  for (const j of group(scene, i)) {
    const r = of(j);
    if (!r) return null;
    lo = Math.max(lo, r.lo); hi = Math.min(hi, r.hi);
  }
  return lo <= hi ? { lo, hi } : { lo: 0, hi: 0 };
}

// ---- ripple delete / close gap ----

/** One linked `ripple_delete` per selected clip or linked pair: it goes with its partners, and the clips after it (with their linked partners) move earlier by its length. */
export const rippleDeleteOps = (scene: Scene, sel: readonly number[]): Op[] => groupReps(scene, sel).map((i) => ({ op: "ripple_delete" as const, clip: scene.id[i]!, links: true }));

/** A linked `close_gap` for the empty stretch just before the first clip of the first selected clip's group that has one (the gap before the first clip counts
 *  too): the clips after it move earlier with their linked partners, so its sound comes along. Empty when there is no gap. */
export function closeGapOps(scene: Scene, sel: readonly number[]): Op[] {
  if (sel.length === 0) return [];
  for (const j of group(scene, sel[0]!)) {
    const t = scene.clipTrack[j]!, lo = scene.trackFirst[t]!;
    const prevEnd = j > lo ? endOf(scene, j - 1) : 0;
    if (scene.tStart[j]! > prevEnd) return [{ op: "close_gap", track: scene.trackId[t]!, at: Math.floor((prevEnd + scene.tStart[j]!) / 2), links: true }];
  }
  return [];
}

// ---- ripple trim ----

/** Allowed ripple-trim delta (ticks, positive = later) of one edge: the clip keeps at least a frame and stays inside its media; neighbours simply shift. */
export function rippleRange(scene: Scene, i: number, edge: "start" | "end"): Range | null {
  if (scene.trackLocked[scene.clipTrack[i]!]) return null;
  const ft = scene.frameTicks;
  return across(scene, i, (j) => (edge === "end" ? { lo: -(scene.tDur[j]! - ft), hi: tailRoom(scene, j) } : { lo: -trimReveal(scene, j), hi: scene.tDur[j]! - ft }));
}
/** ONE linked `ripple_trim`: the engine trims the clip's unlocked partners by the same amount and every clip after them moves with its linked partners. */
export const rippleTrimOps = (scene: Scene, i: number, edge: "start" | "end", delta: number): Op[] =>
  [{ op: "ripple_trim" as const, clip: scene.id[i]!, edge: edge === "start" ? ("in" as const) : ("out" as const), delta, links: true }];

// ---- magnetic main track (UX r15) ----

/** The main track: the lowest video track (CapCut's magnetic track). -1 when there is no video track. */
export function mainTrack(scene: Scene): number {
  let best = -1;
  for (let t = 0; t < scene.trackCount; t++) if (scene.trackKind[t] === 0 && (best < 0 || scene.trackModel[t]! < scene.trackModel[best]!)) best = t;
  return best;
}
/** True when clip `i` sits on the main track, or is the linked sound of a clip that does (its track ripples with the picture to stay in sync). */
/** Whether ripple editing applies to clip `i`. Owner direction (2026-11-28, as in CapCut): a trim or delete closes the gap by default on EVERY track,
 *  not only the main one; leaving a gap is the toggle (Alt+G) away. Kept as a function so a per-track rule can return. */
export function onMagnetic(scene: Scene, i: number): boolean {
  return i >= 0 && i < scene.clipCount;
}
/** A trim of `edge` to `value` (ticks) as a ripple trim: the clip and everything after it on its track(s) follow, so no gap opens or stays. */
export const magneticTrimOps = (scene: Scene, i: number, edge: "start" | "end", value: number): Op[] =>
  rippleTrimOps(scene, i, edge, value - (edge === "start" ? scene.tStart[i]! : scene.tStart[i]! + scene.tDur[i]!));

/** True when lifting `movers` off the magnetic main track leaves a hole: one of them has a clip after it on that track that stays. (Lifting the last clips leaves nothing to close, so their sound can stay where it is.) */
export function leavesHole(scene: Scene, movers: readonly number[]): boolean {
  const main = mainTrack(scene);
  if (main < 0) return false;
  const lifted = new Set(movers.filter((i) => scene.clipTrack[i] === main));
  if (lifted.size === 0) return false;
  for (let j = scene.trackFirst[main]!; j < scene.trackFirst[main + 1]!; j++) if (!lifted.has(j) && [...lifted].some((i) => i < j)) return true;
  return false;
}

/**
 * The holes a lift leaves on the magnetic main track (UX r16, DESK-5): when clips of the main track move to another lane, the later clips follow, so no black
 * stretch stays. `rows` is where each clip of `sel` lands (parallel; a row that differs from its own lane means it left it). The gap closes are linked (H-01):
 * every later picture takes its linked sound along, so the hole a lifted sound left on its lane closes with them and no pair drifts apart. Unlinked clips on
 * other tracks stay. Ops to append after the lane change; empty when nothing left the main track.
 */
export function liftCloseOps(scene: Scene, sel: readonly number[], rows: readonly number[]): Op[] {
  const main = mainTrack(scene);
  if (main < 0) return [];
  const left = new Set(sel.filter((i, k) => rows[k] !== scene.clipTrack[i]));
  if (![...left].some((i) => scene.clipTrack[i] === main)) return [];
  const ops: Op[] = [];
  const lo = scene.trackFirst[main]!, hi = scene.trackFirst[main + 1]!;
  const runs: [number, number][] = []; // maximal runs of clips that left this lane
  for (let j = lo; j < hi; j++) {
    if (!left.has(j)) continue;
    let k = j;
    while (k + 1 < hi && left.has(k + 1)) k++;
    runs.push([j, k]);
    j = k;
  }
  for (const [a, b] of runs.reverse()) { // right to left: closing one hole never moves the ones before it
    if (b + 1 >= hi) continue; // nothing after the run: no hole to close
    const prevEnd = a > lo ? endOf(scene, a - 1) : 0, nextStart = scene.tStart[b + 1]!;
    if (nextStart > prevEnd) ops.push({ op: "close_gap", track: scene.trackId[main]!, at: Math.floor((prevEnd + nextStart) / 2), links: true });
  }
  return ops;
}

/** One lane up or down for the keyboard (Alt+Up / Alt+Down). With the magnetic main track on and the picture leaving it, the linked sound moves to another lane and the hole closes (`liftCloseOps`). */
export function laneStep(scene: Scene, sel: readonly number[], dir: "up" | "down", magnetic: boolean): { ops: Op[]; track: number } | null {
  const step = laneStepOps(scene, sel, dir);
  if (!step || !magnetic) return step;
  if (!leavesHole(scene, sel)) return step;
  const mv = laneChanger(scene, sel, step.track);
  const plan = mv ? lanePlan(scene, sel, flagsOf(scene, sel), mv, 0, true) : null;
  if (!mv || !plan) return step;
  return { ops: [...laneOps(scene, sel, mv, plan.delta, plan), ...liftCloseOps(scene, sel, plan.to)], track: step.track };
}

/** Alt+Up on the top video lane (or Alt+Down on the last audio lane) has no lane to go to: which kind of NEW lane it should make, or null when the lane exists (or the selection cannot move together). */
export function newLaneKind(scene: Scene, sel: readonly number[], dir: "up" | "down"): "video" | "audio" | null {
  const video = sel.filter((i) => scene.trackKind[scene.clipTrack[i]!] === 0);
  const movers = video.length ? video : sel;
  if (movers.length === 0 || new Set(movers.map((i) => scene.clipTrack[i]!)).size !== 1) return null;
  const from = scene.clipTrack[movers[0]!]!, kind = scene.trackKind[from]!;
  if (dir === "up" ? kind !== 0 : kind !== 1) return null;
  for (let t = from + (dir === "up" ? -1 : 1); t >= 0 && t < scene.trackCount; t += dir === "up" ? -1 : 1) if (scene.trackKind[t] === kind) return null;
  return kind === 0 ? "video" : "audio";
}

// ---- roll ----

/** The two clips whose shared cut the edge of clip `i` is: [left, right] on the same track, touching; null when the edge has no touching neighbour. */
export function cutAt(scene: Scene, i: number, edge: "start" | "end"): [number, number] | null {
  const t = scene.clipTrack[i]!, lo = scene.trackFirst[t]!, hi = scene.trackFirst[t + 1]!;
  if (edge === "start") return i > lo && endOf(scene, i - 1) === scene.tStart[i]! ? [i - 1, i] : null;
  return i + 1 < hi && endOf(scene, i) === scene.tStart[i + 1]! ? [i, i + 1] : null;
}

/** The cut to roll: the dragged clip's own, else the matching cut of its first unlocked linked partner that has one. At most one: the linked
 *  roll (H-02) moves every partner's edge itself. */
export function rollCuts(scene: Scene, i: number, edge: "start" | "end"): [number, number][] {
  for (const j of group(scene, i)) {
    const c = cutAt(scene, j, edge);
    if (c && !scene.trackLocked[scene.clipTrack[c[0]]!] && !scene.trackLocked[scene.clipTrack[c[1]]!]) return [c];
  }
  return [];
}

/** Allowed delta (ticks, positive = later) of a plain roll of one cut (the two clips only). */
export function rollRange(scene: Scene, [l, r]: [number, number]): Range {
  const ft = scene.frameTicks;
  return { lo: -Math.min(scene.tDur[l]! - ft, reveal(scene, r)), hi: Math.min(scene.tDur[r]! - ft, tailRoom(scene, l)) };
}
/** Allowed delta of the linked roll of the first cut: what every clip it moves allows (`linkedMoves`). */
export function rollRangeAll(scene: Scene, cuts: readonly [number, number][]): Range {
  const c = cuts[0];
  if (!c) return { lo: 0, hi: 0 };
  return movesRange(scene, linkedMoves(scene, [[c[0], END], [c[1], START]]));
}
/** ONE linked `roll` of the first cut: the engine moves the partners of both clips (and their touching neighbours) with it. */
export const rollOps = (scene: Scene, cuts: readonly [number, number][], delta: number, links = true): Op[] =>
  cuts.slice(0, 1).map(([l, r]) => ({ op: "roll" as const, left: scene.id[l]!, right: scene.id[r]!, to: scene.tStart[r]! + delta, links }));

// ---- linked roll and slide (H-02): the clips one edit moves, as the engine's `edge_moves` sees them ----

const START = 1, END = 2, WHOLE = 4;
/**
 * What a linked roll or slide moves, per clip: `START` (its start edge, the source follows), `END` (its end edge), both, or `WHOLE`. From the seeds: a
 * clip whose start moves (or that moves whole) gives the touching clip before it `END`, one whose end moves gives the touching clip after it `START`,
 * and every clip passes its part to its linked partners on unlocked tracks. `WHOLE` wins over edges. Mirrors `edge_moves` in crates/timeline/src/ripple.rs.
 */
export function linkedMoves(scene: Scene, seeds: readonly [number, number][]): Map<number, number> {
  const out = new Map<number, number>();
  const todo = [...seeds];
  while (todo.length) {
    const [j, part] = todo.pop()!;
    const f = out.get(j) ?? 0;
    if (f & WHOLE || (part !== WHOLE && f & part)) continue;
    out.set(j, part === WHOLE ? WHOLE : f | part);
    const t = scene.clipTrack[j]!;
    if (part !== END && j > scene.trackFirst[t]! && endOf(scene, j - 1) === scene.tStart[j]) todo.push([j - 1, END]);
    if (part !== START && j + 1 < scene.trackFirst[t + 1]! && scene.tStart[j + 1] === endOf(scene, j)) todo.push([j + 1, START]);
    for (const k of partnersOf(scene, j)) if (!scene.trackLocked[scene.clipTrack[k]!]) todo.push([k, part]);
  }
  return out;
}

/** The delta range (ticks) in which every clip of `moves` keeps a frame, stays inside its media and overlaps nothing (rounded inwards). */
export function movesRange(scene: Scene, moves: ReadonlyMap<number, number>): Range {
  const ft = scene.frameTicks;
  let lo = -Infinity, hi = Infinity;
  const a = (j: number) => { const f = moves.get(j) ?? 0; return f & (WHOLE | START) ? 1 : 0; }; // how the start moves with d
  const b = (j: number) => { const f = moves.get(j) ?? 0; return f & (WHOLE | END) ? 1 : 0; }; // how the end moves with d
  for (const [j, f] of moves) {
    if (scene.trackLocked[scene.clipTrack[j]!]) return { lo: 0, hi: 0 };
    const grow = b(j) - a(j), dur = scene.tDur[j]!;
    if (grow > 0) lo = Math.max(lo, ft - dur);
    if (grow < 0) hi = Math.min(hi, dur - ft);
    if (!(f & WHOLE) && f & START) lo = Math.max(lo, -reveal(scene, j));
    if (!(f & WHOLE) && f & END) hi = Math.min(hi, tailRoom(scene, j));
    const t = scene.clipTrack[j]!;
    if (j === scene.trackFirst[t]! && a(j)) lo = Math.max(lo, 0 - scene.tStart[j]!); // 0 - x, not -x: no -0
    // The gap to each neighbour on the track: the pair may close it, never cross it.
    for (const [k, n] of [[j - 1, j], [j, j + 1]] as const) {
      if (k < scene.trackFirst[t]! || n >= scene.trackFirst[t + 1]!) continue;
      const gap = scene.tStart[n]! - endOf(scene, k), c = b(k) - a(n);
      if (c > 0) hi = Math.min(hi, gap);
      if (c < 0) lo = Math.max(lo, -gap);
    }
  }
  return lo <= hi ? { lo, hi } : { lo: 0, hi: 0 };
}

// ---- slip ----

/** Allowed slip delta (timeline ticks, positive = later in the source, content moves left): the clip's source window stays inside its media. */
export function slipRange(scene: Scene, i: number): Range | null {
  if (scene.trackLocked[scene.clipTrack[i]!]) return null;
  return across(scene, i, (j) => ({ lo: -reveal(scene, j), hi: tailRoom(scene, j) }));
}
/** `slip` ops for a timeline-tick delta (converted to source ticks by each clip's speed). */
export const slipOps = (scene: Scene, i: number, delta: number): Op[] =>
  group(scene, i).map((j) => { const { num, den } = speed(scene, j); return { op: "slip" as const, clip: scene.id[j]!, delta: Math.round((delta * num) / den) }; });

// ---- slide ----

/** Allowed delta (ticks) of the linked slide of clip `i` (H-02): what the clip, its partners, the touching neighbours that give or take the difference
 *  and THEIR partners allow; a non-touching neighbour (or the start of the track) is a wall. */
export function slideRange(scene: Scene, i: number): Range | null {
  if (scene.trackLocked[scene.clipTrack[i]!]) return null;
  return movesRange(scene, linkedMoves(scene, [[i, WHOLE]]));
}
/** ONE linked `slide`: the engine slides the clip's partners with it and the neighbours' partners follow their edges. */
export const slideOps = (scene: Scene, i: number, delta: number): Op[] => [{ op: "slide" as const, clip: scene.id[i]!, delta, links: true }];

/** A drag of `d` ticks snapped to whole frames inside `r`. */
export const snapTo = (scene: Scene, d: number, r: Range): number => snapDelta(d, r.lo, r.hi, scene.frameTicks);
