/**
 * Nested clips (M4 T2-03, `docs/features/nested.md`): "Make nested clip" from selected clips, and where the playhead lands when one is opened or
 * closed. Pure. `project.sequences[0]` is the sequence on screen (the store's nested view).
 */
import type { Clip, Op, Project, Sequence, Track } from "@app/engine-client";
import { NO_MEDIA } from "./adjustModel";

export type NestResult = { ops: Op[]; clip: string; sequence: string } | { why: "none" | "subtitles" | "locked" };

const free = (tr: Track, start: number, end: number, gone: ReadonlySet<string>): boolean =>
  tr.clips.every((c) => gone.has(c.id) || c.start + c.duration <= start || c.start >= end);

/**
 * Ops (one undo step) that move the selected clips, and the clips linked to them, into a new sequence named `name` and put one nested clip
 * in their place: on the lowest video track that held one of them when it is free there afterwards, else on a new video track above the others.
 * The clips keep their ids, tracks (new ids, same names and kinds) and timing relative to the first of them.
 */
export function makeNestedOps(project: Project, selection: ReadonlySet<string>, newId: () => string, name: string, trackName: (n: number) => string): NestResult {
  const seq = project.sequences[0];
  if (!seq) return { why: "none" };
  const links = new Set<string>();
  for (const tr of seq.tracks) for (const c of tr.clips) if (selection.has(c.id) && c.link) links.add(c.link);
  const picked = (c: Clip) => selection.has(c.id) || (!!c.link && links.has(c.link));
  const used = seq.tracks.filter((tr) => tr.clips.some(picked));
  if (used.length === 0) return { why: "none" };
  if (used.some((tr) => tr.subtitle_style)) return { why: "subtitles" };
  if (used.some((tr) => tr.locked)) return { why: "locked" };
  const clips = used.flatMap((tr) => tr.clips.filter(picked));
  const start = Math.min(...clips.map((c) => c.start));
  const end = Math.max(...clips.map((c) => c.start + c.duration));
  const gone = new Set(clips.map((c) => c.id));
  const inner: Sequence = {
    id: newId(),
    name,
    frame_rate: seq.frame_rate,
    resolution: seq.resolution,
    sample_rate: seq.sample_rate,
    tracks: used.map((tr) => ({ ...tr, id: newId(), solo: false, hidden: false, muted: false, clips: tr.clips.filter(picked).map((c) => ({ ...c, start: c.start - start })) })),
  };
  const ops: Op[] = clips.map((c) => ({ op: "delete", clip: c.id }));
  ops.push({ op: "add_sequence", sequence: inner, index: project.sequences.length });
  let track = used.find((tr) => tr.kind === "video" && free(tr, start, end, gone));
  if (!track) {
    let top = -1;
    seq.tracks.forEach((tr, i) => { if (tr.kind === "video") top = i; });
    const n = seq.tracks.filter((tr) => tr.kind === "video").length + 1;
    track = { id: newId(), kind: "video", name: trackName(n), muted: false, locked: false, clips: [] };
    ops.push({ op: "add_track", sequence: seq.id, track, index: top + 1 });
  }
  const clip: Clip = { id: newId(), media: NO_MEDIA, start, source_in: 0, duration: end - start, speed: { num: 1, den: 1 }, nested: inner.id };
  ops.push({ op: "insert_clip", track: track.id, clip });
  return { ops: [{ op: "batch", ops }], clip: clip.id, sequence: inner.id };
}

/** The selected clip when it is exactly one nested clip of the sequence on screen. */
export function selectedNested(project: Project | null, selection: ReadonlySet<string>): Clip | null {
  if (!project || selection.size !== 1) return null;
  for (const tr of project.sequences[0]?.tracks ?? []) for (const c of tr.clips) if (selection.has(c.id)) return c.nested ? c : null;
  return null;
}

/** The nested clip in `outer` that shows `inner` (the first one), or null. */
export function clipShowing(outer: Sequence, inner: string): Clip | null {
  for (const tr of outer.tracks) for (const c of tr.clips) if (c.nested === inner) return c;
  return null;
}

/** Timeline ticks in the nested sequence for outer ticks `t` on clip `c` (clamped into the clip), and back. */
export const innerTicks = (c: Clip, t: number): number => Math.max(c.start, Math.min(t, c.start + c.duration - 1)) - c.start + c.source_in;
export const outerTicks = (c: Clip, t: number): number => Math.max(c.start, Math.min(c.start + c.duration - 1, t - c.source_in + c.start));
