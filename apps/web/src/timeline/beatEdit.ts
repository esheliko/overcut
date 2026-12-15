/**
 * "Cut to the beat" (AI-12, `docs/features/beat-edit.md`): lay the picture clips one after another on the song's beats, each shot a whole number
 * of beats long (about 1.5-3 s, or faster / slower), as one undo step. Builds on Cut to beat (`markersBeats.ts` `cutToBeatPlan`, M3 T3-03):
 * this picks the song, the clips and the beat step itself, and adds the song's beat markers in the same step when it had none. Pure, no DOM.
 */
import { beatTimes, beatMarkerOps, cutToBeatPlan } from "./markersBeats";
import type { Clip, Op, Project } from "@app/engine-client";

const TPS = 705_600_000;
export type BeatPace = "faster" | "normal" | "slower";
export const BEAT_PACES: readonly BeatPace[] = ["faster", "normal", "slower"];

export interface BeatEditTarget {
  /** The song: a sound linked to no picture (music), the selected one or else the longest. */
  song: Clip;
  /** The pictures to cut (ids): two or more selected ones, else every clip on the main picture track. */
  clips: string[];
  /** True when nothing (or one clip) was selected and every main-track clip is used. */
  all: boolean;
}
export type BeatEditWhy = "noSong" | "noClips" | "locked";

/** What "Cut to the beat" would work on, or why it cannot (no song, fewer than two pictures, a picture on a locked track). */
export function beatEditTarget(project: Project | null, selection: ReadonlySet<string>): BeatEditTarget | { why: BeatEditWhy } {
  const seq = project?.sequences[0];
  if (!project || !seq) return { why: "noClips" };
  const songs = seq.tracks.filter((t) => t.kind === "audio").flatMap((t) => t.clips.filter((c) => !c.link));
  if (songs.length === 0) return { why: "noSong" };
  const song = songs.find((c) => selection.has(c.id)) ?? [...songs].sort((a, b) => b.duration - a.duration)[0]!;
  const pictureTracks = seq.tracks.filter((t) => t.kind === "video");
  const usable = (c: Clip) => !c.text && !c.adjustment;
  let picked = pictureTracks.flatMap((t) => t.clips.filter((c) => selection.has(c.id) && usable(c)).map((c) => ({ c, locked: !!t.locked })));
  let all = false;
  if (picked.length < 2) {
    const main = pictureTracks[0];
    picked = main ? main.clips.filter(usable).map((c) => ({ c, locked: !!main.locked })) : [];
    all = true;
  }
  if (picked.length < 2) return { why: "noClips" };
  if (picked.some((x) => x.locked)) return { why: "locked" };
  return { song, clips: picked.map((x) => x.c.id), all };
}

/** The song's beats (timeline ticks, ascending) already marked on the ruler inside it; empty when fewer than 8 are there (detect them). */
export function markedBeats(project: Project, song: Clip): number[] {
  const seq = project.sequences[0]!;
  const b = beatTimes(seq).filter((t) => t >= song.start && t < song.start + song.duration);
  return b.length >= 8 ? b : [];
}

/** Beats per shot for a pace: the musical step (1, 2, 4, 8 or 16 beats) that first makes a shot at least 1.5 s; faster halves it, slower doubles it. */
export function beatStep(beats: readonly number[], pace: BeatPace): { every: number; shotSec: number } {
  const gaps = beats.slice(1).map((b, i) => b - beats[i]!).sort((a, b) => a - b);
  const period = gaps.length ? gaps[gaps.length >> 1]! / TPS : 0.5;
  let every = 1;
  while (every < 16 && every * period < 1.5) every *= 2;
  if (pace === "faster") every = Math.max(1, every / 2);
  if (pace === "slower") every = Math.min(32, every * 2);
  return { every, shotSec: every * period };
}

export interface BeatEditPlan {
  ops: Op[];
  /** Shots whose end landed on a beat ("cuts on the beat"). */
  cuts: number;
  /** Pictures that did not fit in the song (the beats ran out). */
  left: number;
  every: number;
  shotSec: number;
  why?: "outOfBeats" | "none";
}

/**
 * The whole edit as ONE batch: the song's beat markers (when `detected` came from a fresh detection), then the clips laid on every `every`-th beat
 * from the beat nearest the first clip (`cutToBeatPlan`: linked sounds follow their pictures, music and titles stay). `newId` names markers.
 */
export function beatEditPlan(project: Project, target: BeatEditTarget, beats: readonly number[], pace: BeatPace, frameTicks: number, newId: () => string, detected: boolean): BeatEditPlan {
  const seq = project.sequences[0]!;
  const grid = [...new Set(beats.map((b) => Math.max(0, Math.round(b / frameTicks) * frameTicks)))]; // every cut on a frame (ADR 0010)
  const { every, shotSec } = beatStep(grid, pace);
  const cut = cutToBeatPlan(project, 0, new Set(target.clips), every, grid);
  const inner = (ops: Op[]) => ops.flatMap((o) => (o.op === "batch" ? (o as { ops: Op[] }).ops : [o]));
  const marks = detected ? inner(beatMarkerOps(seq, target.song.start, target.song.start + target.song.duration, beats, frameTicks, newId)) : [];
  const units = new Set(target.clips.map((id) => { const c = seq.tracks.flatMap((t) => t.clips).find((x) => x.id === id); return c?.link ?? id; })).size;
  const body = inner(cut.ops);
  leadIn(project, target, body);
  return {
    ops: body.length ? [{ op: "batch", ops: [...marks, ...body] } as Op] : [],
    cuts: cut.placed,
    left: Math.max(0, units - cut.placed),
    every,
    shotSec,
    why: body.length ? (cut.why === "outOfBeats" ? "outOfBeats" : undefined) : "none",
  };
}

/**
 * The first shot starts on a beat, which may leave a short gap before it (the song's first usable beat is a little after its start). When the first
 * picture started at or before that beat, its shot keeps its old start and runs to the same beat instead (its linked sound too), so the edit does
 * not open on black. Skipped when the media is too short for it. Changes `body` (the batch's ops) in place.
 */
function leadIn(project: Project, target: BeatEditTarget, body: Op[]) {
  const seq = project.sequences[0]!;
  const clips = seq.tracks.flatMap((t) => t.clips);
  const picked = target.clips.map((id) => clips.find((c) => c.id === id)).filter((c): c is Clip => !!c).sort((a, b) => a.start - b.start);
  const first = picked[0];
  if (!first) return;
  type SetClip = { op: "set_clip"; clip: string; start: number; source_in: number; duration: number };
  const last = (id: string) => { for (let i = body.length - 1; i >= 0; i--) { const o = body[i] as unknown as SetClip; if (o.op === "set_clip" && o.clip === id) return o; } return null; };
  const lead = last(first.id);
  if (!lead || lead.start <= first.start) return;
  const gap = lead.start - first.start;
  const group = [first, ...(first.link ? clips.filter((c) => c.id !== first.id && c.link === first.link) : [])];
  const room = (c: Clip) => {
    const m = project.media.find((x) => x.id === c.media);
    if (m?.duration == null) return Infinity;
    return Math.floor(((m.duration - c.source_in) * (c.speed?.den ?? 1)) / (c.speed?.num ?? 1));
  };
  const sets = group.map((c) => ({ c, o: last(c.id) }));
  if (sets.some(({ c, o }) => !o || o.duration + gap > room(c) || (c.speed && c.speed.num !== c.speed.den))) return;
  for (const { o } of sets) { o!.start -= gap; o!.duration += gap; }
}
