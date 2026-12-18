/**
 * Beat markers and Cut to beat (M3 T3-03, `docs/features/markers.md` "Beat markers"): pure planning on top of the engine's marker and
 * clip ops. Every plan is ONE `batch` op, so it is one undo step (ADR 0006). No DOM.
 */
import { addMarkerOp, deleteMarkerOp, newMarker, type Clip, type Op, type Project, type Sequence } from "@app/engine-client";

/** Every Nth beat a cut may land on. */
export type BeatStep = 1 | 2 | 4;
export const BEAT_STEPS: readonly BeatStep[] = [1, 2, 4];

const batch = (ops: Op[]): Op[] => (ops.length ? [{ op: "batch", ops } as Op] : []);

/** The sequence's beat marker times, ascending, without repeats. */
export const beatTimes = (seq: Sequence): number[] => [...new Set((seq.markers ?? []).filter((m) => m.kind === "beat").map((m) => m.time))].sort((a, b) => a - b);

/**
 * "Detect beats" result to ops: the beat markers already in `[from, to)` go (a second detection replaces the first), and one beat marker
 * goes on each detected beat, on the nearest frame (`frameTicks`), skipping a frame that already has one.
 */
export function beatMarkerOps(seq: Sequence, from: number, to: number, beats: readonly number[], frameTicks: number, newId: () => string): Op[] {
  const old = (seq.markers ?? []).filter((m) => m.kind === "beat" && m.time >= from && m.time < to);
  const kept = new Set((seq.markers ?? []).filter((m) => m.kind === "beat" && !(m.time >= from && m.time < to)).map((m) => m.time));
  const ops: Op[] = old.map((m) => deleteMarkerOp(m.id));
  for (const b of beats) {
    const t = Math.max(0, Math.round(b / frameTicks) * frameTicks);
    if (kept.has(t)) continue;
    kept.add(t);
    ops.push(addMarkerOp(seq.id, newMarker(newId(), t, { kind: "beat" })));
  }
  return batch(ops);
}

/** All beat markers away, as one undo step. */
export const clearBeatOps = (seq: Sequence): Op[] => batch((seq.markers ?? []).filter((m) => m.kind === "beat").map((m) => deleteMarkerOp(m.id)));

export type CutWhy = "none" | "noBeats" | "locked" | "outOfBeats";
export interface CutPlan {
  ops: Op[];
  /** Clips whose cuts landed on beats. */
  placed: number;
  why?: CutWhy;
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : Math.abs(a));

/** The longest timeline length `c` can have from its source in point (Infinity for a still). */
function maxLength(project: Project, c: Clip): number {
  const media = project.media.find((m) => m.id === c.media);
  const total = media?.duration;
  if (total == null) return Infinity;
  const num = c.speed?.num ?? 1;
  const den = c.speed?.den ?? 1;
  return Math.floor(((total - c.source_in) * den) / num);
}

/** `len` rounded down so the clip reads a whole number of source ticks at its speed. */
function whole(c: Clip, len: number): number {
  const num = c.speed?.num ?? 1;
  const den = c.speed?.den ?? 1;
  const q = den / gcd(num, den);
  return Math.floor(len / q) * q;
}

interface Unit { lead: Clip; partners: Clip[] }

/**
 * Cut to beat: the selected clips (a linked picture and sound count once; their partners follow) are laid one after another in time order,
 * starting on the beat nearest the first one, each `every` beats long, so every cut lands on a beat. A clip whose media cannot reach its
 * slot ends on the last beat it can reach (fewer beats); one that cannot reach a single beat keeps its length and the next clip starts on
 * the next beat after it. Clips keep their tracks and source in points. One batch: phase 1 parks the clips past the sequence's end, phase 2
 * puts them in place, so moving one never collides with another selected clip on the way. A collision with an unselected clip refuses the
 * whole batch (the engine's `Overlap`).
 */
export function cutToBeatPlan(project: Project, seqIndex: number, selected: ReadonlySet<string>, every: number, beatsIn?: readonly number[]): CutPlan {
  const seq = project.sequences[seqIndex];
  if (!seq) return { ops: [], placed: 0, why: "none" };
  const beats = beatsIn ? [...beatsIn] : beatTimes(seq); // `beatsIn`: Cut to the beat (beatEdit.ts) passes the song's beats, maybe not marked yet
  if (beats.length < 2) return { ops: [], placed: 0, why: "noBeats" };
  const all = seq.tracks.flatMap((t) => t.clips.map((c) => ({ c, t })));
  const lockedClip = new Set(all.filter((x) => x.t.locked).map((x) => x.c.id));
  const picked = all.filter((x) => selected.has(x.c.id) && x.t.kind !== "text");
  if (picked.length === 0) return { ops: [], placed: 0, why: "none" };
  const units: Unit[] = [];
  const seen = new Set<string>();
  // Pictures lead (their sound follows them), then sounds that are alone.
  const order = [...picked].sort((a, b) => Number(a.t.kind !== "video") - Number(b.t.kind !== "video"));
  for (const { c } of order) {
    if (seen.has(c.id)) continue;
    const partners = c.link ? all.filter((x) => x.c.id !== c.id && x.c.link === c.link).map((x) => x.c) : [];
    for (const x of [c, ...partners]) seen.add(x.id);
    units.push({ lead: c, partners });
  }
  if (units.some((u) => [u.lead, ...u.partners].some((c) => lockedClip.has(c.id)))) return { ops: [], placed: 0, why: "locked" };
  units.sort((a, b) => a.lead.start - b.lead.start || a.lead.id.localeCompare(b.lead.id));

  // Where each lead goes.
  let k = 0;
  for (let i = 1; i < beats.length; i++) if (Math.abs(beats[i]! - units[0]!.lead.start) < Math.abs(beats[k]! - units[0]!.lead.start)) k = i;
  const geo = new Map<string, { start: number; duration: number }>();
  let placed = 0;
  let why: CutWhy | undefined;
  for (const u of units) {
    if (k >= beats.length - 1) { why = "outOfBeats"; break; }
    const start = beats[k]!;
    const room = Math.min(maxLength(project, u.lead), ...u.partners.map((p) => maxLength(project, p) + (u.lead.duration - p.duration)));
    let end = Math.min(k + every, beats.length - 1);
    while (end > k && beats[end]! - start > room) end--;
    let duration: number;
    if (end > k) {
      duration = whole(u.lead, beats[end]! - start);
      placed++;
      k = end;
    } else {
      duration = u.lead.duration;
      while (k < beats.length && beats[k]! < start + duration) k++;
    }
    geo.set(u.lead.id, { start, duration });
  }
  if (geo.size === 0) return { ops: [], placed: 0, why: why ?? "outOfBeats" };

  const park = Math.max(0, ...all.map((x) => x.c.start + x.c.duration)) + 705_600_000;
  const phase1: Op[] = [];
  const phase2: Op[] = [];
  let slot = park;
  for (const u of units) {
    const g = geo.get(u.lead.id);
    if (!g) continue;
    const clips = [u.lead, ...u.partners];
    const lo = Math.min(...clips.map((c) => c.start));
    const hi = Math.max(...clips.map((c) => c.start + c.duration));
    for (const c of clips) phase1.push({ op: "set_clip", clip: c.id, start: slot + (c.start - lo), source_in: c.source_in, duration: c.duration });
    slot += hi - lo + 705_600_000;
    const shift = g.start - u.lead.start;
    const grow = g.duration - u.lead.duration;
    phase2.push({ op: "set_clip", clip: u.lead.id, start: g.start, source_in: u.lead.source_in, duration: g.duration });
    for (const p of u.partners) {
      const d = whole(p, Math.max(1, Math.min(maxLength(project, p), p.duration + grow)));
      phase2.push({ op: "set_clip", clip: p.id, start: p.start + shift, source_in: p.source_in, duration: d });
    }
  }
  return { ops: batch([...phase1, ...phase2]), placed, why };
}
