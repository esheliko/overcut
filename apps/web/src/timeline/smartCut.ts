/**
 * "Split into scenes" (AI-11) and "Remove silent parts" (AI-07, silence only), `docs/features/scenes-silence.md`: what the analysis found,
 * turned into edits. Pure: every plan is ONE `batch` op, so the whole change is one undo step (ADR 0006); times are integer ticks on the
 * sequence's frame grid (ADR 0010). No DOM.
 */
import type { Op, Project } from "@app/engine-client";
import { soundTarget } from "../inspector/audioModel";
import { partnersOf } from "./edit";
import type { Scene } from "./scene";

/** The clip "Split into scenes" works on: the selection is one video clip (a picture of a video file, maybe with its linked sound). */
export function sceneTargetOf(project: Project | null, selection: ReadonlySet<string>): string | null {
  const seq = project?.sequences[0];
  if (!project || !seq || selection.size === 0) return null;
  const picked = seq.tracks.flatMap((tr) => tr.clips.filter((c) => selection.has(c.id)).map((c) => ({ c, kind: tr.kind })));
  const pics = picked.filter((x) => x.kind === "video");
  if (pics.length !== 1) return null;
  const pic = pics[0]!.c;
  if (picked.some((x) => x.c !== pic && (!pic.link || x.c.link !== pic.link))) return null;
  if (pic.text || pic.adjustment || pic.nested) return null;
  return project.media.find((m) => m.id === pic.media)?.kind === "video" ? pic.id : null;
}

/** The clip "Remove silent parts" listens to: one sound, or a picture's linked sound (`soundTarget`). */
export function silenceTargetOf(project: Project | null, selection: ReadonlySet<string>): string | null {
  return soundTarget(project, selection)?.clip.id ?? null;
}

const batch = (ops: Op[]): Op[] => (ops.length ? [{ op: "batch", ops } as Op] : []);

/** The clip and its linked partners (picture and sound of one import), on unlocked tracks. */
function family(scene: Scene, i: number): number[] {
  return [i, ...partnersOf(scene, i)].filter((j) => !scene.trackLocked[scene.clipTrack[j]!]);
}

/**
 * Split clip `i` (and its linked sound, where it covers the same time) at every tick of `cuts` (ascending, timeline ticks). A cut less than a
 * frame from an edge is skipped. The pieces of a linked pair stay linked pairwise (each cut gives the right-hand pieces a fresh shared link).
 * `pieces`: the ids of the picture's pieces, in order (the first is the clip itself).
 */
export function splitAtOps(scene: Scene, i: number, cuts: readonly number[], newId: () => string): { ops: Op[]; pieces: string[]; partnerPieces: string[][] } {
  const ft = scene.frameTicks;
  const clips = family(scene, i);
  const cur = new Map<number, string>(clips.map((j) => [j, scene.id[j]!]));
  const pieces: string[] = [scene.id[i]!];
  const partnerPieces: string[][] = clips.filter((j) => j !== i).map((j) => [scene.id[j]!]);
  const ops: Op[] = [];
  if (!clips.includes(i)) return { ops: [], pieces, partnerPieces };
  for (const at of [...cuts].sort((a, b) => a - b)) {
    const here = clips.filter((j) => at >= scene.tStart[j]! + ft && at <= scene.tStart[j]! + scene.tDur[j]! - ft);
    if (!here.includes(i)) continue;
    const link = here.length > 1 && scene.link[i] ? newId() : undefined;
    for (const j of here) {
      const id = newId();
      ops.push({ op: "split", clip: cur.get(j)!, at, new_id: id, ...(link ? { new_link: link } : {}) });
      cur.set(j, id);
      if (j === i) pieces.push(id);
      else partnerPieces[clips.filter((x) => x !== i).indexOf(j)]!.push(id);
    }
  }
  return { ops, pieces, partnerPieces };
}

/** "Split into scenes": the clip cut at every scene change, one undo step. `scenes` counts the pieces. */
export function sceneSplitPlan(scene: Scene, i: number, cuts: readonly number[], newId: () => string): { ops: Op[]; scenes: number; pieces: string[] } {
  const r = splitAtOps(scene, i, cuts, newId);
  return { ops: batch(r.ops), scenes: r.pieces.length, pieces: r.pieces };
}

/** Quiet spans in seconds from the level envelope's start, as timeline tick ranges inside clip `i`, snapped to whole frames (a range that
 *  rounds to nothing is dropped). */
export function quietRanges(scene: Scene, i: number, spans: readonly [number, number][], startTick: number, ticksPerSec: number): { start: number; end: number }[] {
  const ft = scene.frameTicks;
  const s = scene.tStart[i]!, e = s + scene.tDur[i]!;
  const out: { start: number; end: number }[] = [];
  for (const [a, b] of spans) {
    let x = Math.round((startTick + a * ticksPerSec) / ft) * ft;
    let y = Math.round((startTick + b * ticksPerSec) / ft) * ft;
    x = Math.max(s, x); y = Math.min(e, y);
    // A sliver (under 0.2 s) left between a quiet part and the clip's edge is not worth keeping: the quiet part runs to the edge.
    const sliver = Math.max(ft, Math.round(ticksPerSec / 5));
    if (x - s < sliver) x = s;
    if (e - y < sliver) y = e;
    if (y - x >= ft) out.push({ start: x, end: y });
  }
  return out;
}

export type SilenceMode = "remove" | "split";
export type SilenceWhy = "none" | "all" | "locked";

export interface SilencePlan {
  ops: Op[];
  /** Quiet parts acted on and the timeline time they take (ticks). */
  parts: number;
  ticks: number;
  /** "split": the ids of the quiet pieces, to select them afterwards. */
  quiet: string[];
  why?: SilenceWhy;
}

/**
 * "Remove silent parts" on clip `i`:
 * - `remove`: each quiet range is taken out and the gap closes, like Extract (Shift+Delete on an In/Out range) for each range at once: every
 *   unlocked track is cut there and everything after moves earlier, so overlays, titles and the picture's own sound stay in sync. Music (a
 *   sound tied to no picture) is left whole and in place.
 * - `split`: the clip (and its linked partner) is only split around each quiet range; the quiet pieces are returned to be selected.
 */
export function silencePlan(scene: Scene, i: number, ranges: readonly { start: number; end: number }[], mode: SilenceMode, newId: () => string): SilencePlan {
  if (ranges.length === 0) return { ops: [], parts: 0, ticks: 0, quiet: [], why: "none" };
  if (scene.trackLocked[scene.clipTrack[i]!]) return { ops: [], parts: 0, ticks: 0, quiet: [], why: "locked" };
  const s = scene.tStart[i]!, e = s + scene.tDur[i]!;
  const total = ranges.reduce((n, r) => n + (r.end - r.start), 0);
  if (ranges.length === 1 && ranges[0]!.start <= s && ranges[0]!.end >= e) return { ops: [], parts: 0, ticks: 0, quiet: [], why: "all" };
  if (mode === "split") {
    const edges = ranges.flatMap((r) => [r.start, r.end]).filter((t) => t > s && t < e);
    const r = splitAtOps(scene, i, edges, newId);
    // Piece k of the clip starts at the k-th kept edge; a piece is quiet when its start opens a quiet range.
    const kept = [s, ...[...new Set(edges)].sort((a, b) => a - b).filter((t) => t >= s + scene.frameTicks && t <= e - scene.frameTicks)];
    const quiet: string[] = [];
    kept.forEach((at, k) => {
      if (!ranges.some((q) => q.start <= at && at < q.end)) return;
      quiet.push(r.pieces[k]!);
      for (const pp of r.partnerPieces) if (pp[k]) quiet.push(pp[k]!);
    });
    return { ops: batch(r.ops), parts: ranges.length, ticks: total, quiet };
  }
  return { ops: batch(extractOps(scene, ranges, newId)), parts: ranges.length, ticks: total, quiet: [] };
}

/** Extract of several ranges at once (ascending, not overlapping): see `silencePlan`. Moves go earliest first, so no move lands on a clip not yet moved. */
export function extractOps(scene: Scene, ranges: readonly { start: number; end: number }[], newId: () => string): Op[] {
  const rs = [...ranges].sort((a, b) => a.start - b.start);
  const removedBefore = (t: number) => rs.reduce((n, r) => n + Math.max(0, Math.min(t, r.end) - r.start), 0);
  const ops: Op[] = [];
  const moves: { clip: string; track: string; start: number; was: number }[] = [];
  const edgeLink = new Map<string, string>();
  const fresh = (edge: number, l: string) => { const k = `${edge}|${l}`; if (!edgeLink.has(k)) edgeLink.set(k, newId()); return edgeLink.get(k)!; };
  for (let t = 0; t < scene.trackId.length; t++) {
    if (scene.trackLocked[t]) continue;
    const lo = scene.trackFirst[t]!, hi = scene.trackFirst[t + 1]!;
    for (let k = lo; k < hi; k++) {
      const l = scene.link[k]!;
      if (scene.trackKind[t] === 1 && !l) continue; // music stays whole, where it is
      const cs = scene.tStart[k]!, ce = cs + scene.tDur[k]!;
      const inside = rs.filter((r) => r.end > cs && r.start < ce);
      if (inside.length === 0) {
        const shift = removedBefore(cs);
        if (shift > 0) moves.push({ clip: scene.id[k]!, track: scene.trackId[t]!, start: cs - shift, was: cs });
        continue;
      }
      // Walk the clip left to right: split at each range's edges, delete the quiet piece, move the kept pieces.
      let piece = scene.id[k]!, pieceStart = cs;
      for (const r of inside) {
        if (r.start > pieceStart) {
          const n = newId();
          ops.push({ op: "split", clip: piece, at: r.start, new_id: n, ...(l ? { new_link: fresh(r.start, l) } : {}) });
          const shift = removedBefore(pieceStart);
          if (shift > 0) moves.push({ clip: piece, track: scene.trackId[t]!, start: pieceStart - shift, was: pieceStart });
          piece = n; pieceStart = r.start;
        }
        if (r.end < ce) {
          const n = newId();
          ops.push({ op: "split", clip: piece, at: r.end, new_id: n, ...(l ? { new_link: fresh(r.end, l) } : {}) });
          ops.push({ op: "delete", clip: piece });
          piece = n; pieceStart = r.end;
        } else {
          ops.push({ op: "delete", clip: piece });
          piece = ""; break;
        }
      }
      if (piece) {
        const shift = removedBefore(pieceStart);
        if (shift > 0) moves.push({ clip: piece, track: scene.trackId[t]!, start: pieceStart - shift, was: pieceStart });
      }
    }
  }
  moves.sort((x, y) => x.was - y.was);
  for (const m of moves) ops.push({ op: "move", clip: m.clip, track: m.track, start: m.start });
  return ops;
}
