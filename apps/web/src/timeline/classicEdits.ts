/**
 * Classic edits from the editor (T2-03, TL-20, M2-010): replace a clip's media, extend an edit to the playhead, insert or overwrite media at the
 * playhead. Pure planning on top of the engine ops (`replace_media`, `extend_edit`, `insert_edit`, `overwrite_edit`); every result is ONE undo step
 * (a `batch` when it needs more than one op). The rules are in `docs/features/timeline-ops.md` ("Classic edits").
 */
import type { Clip, MediaRef, Op, Project, Track } from "@app/engine-client";
import { buildScene } from "./scene";
import { batchOp, splitOps } from "./edit";
import { addTrack } from "./tracks";

/** A still lasts this long when it is inserted or overwritten (the same as an import). */
const STILL_TICKS = 5 * 705_600_000;

/** What the edit puts on the timeline: a media item of the project, and whether it has sound (a video's picture brings its sound along). */
export interface Source { id: string; kind: MediaRef["kind"]; duration: number | null; hasAudio: boolean }
/** Why an edit cannot run: an i18n key suffix (`timeline.why.<reason>`). */
export type ClassicWhy = "noMedia" | "noTrack" | "select" | "locked" | "kind" | "short" | "same" | "atEdge";

const seq = (p: Project) => p.sequences[0];
const end = (c: Clip) => c.start + c.duration;
const tracksOf = (p: Project): Track[] => seq(p)?.tracks ?? [];
const trackOfClip = (p: Project, id: string): Track | undefined => tracksOf(p).find((t) => t.clips.some((c) => c.id === id));
/** Timeline ticks the clip shows of its source (`duration * speed`). */
const sourceLength = (c: Clip) => Math.round((c.duration * (c.speed?.num ?? 1)) / (c.speed?.den ?? 1));

/** The media's own facts, plus whether it has sound: what the bin knows (`known`), else whether any clip of it already sits on an audio track. */
export function sourceOf(p: Project, id: string, known?: boolean): Source | null {
  const m = p.media.find((x) => x.id === id);
  if (!m) return null;
  const hasAudio = m.kind === "audio" || (m.kind === "video" && (known ?? tracksOf(p).some((t) => t.kind === "audio" && t.clips.some((c) => c.media === id))));
  return { id, kind: m.kind, duration: m.kind === "image" ? null : m.duration ?? null, hasAudio };
}

/**
 * The placement plan: which tracks an insert or overwrite uses. The selected clip's track when it is unlocked and of the right kind, else the
 * first unlocked track of that kind (top of the stack for video = the main track V1, A1 for sound). A video with sound uses both kinds; a
 * missing audio track for a video's sound is created (`newAudio`); a missing track for the picture or for sound-only media refuses the edit.
 */
export function placementTracks(p: Project, src: Source, selected: string | null): { video?: string; audio?: string; newAudio?: boolean } | { why: ClassicWhy } {
  const tracks = tracksOf(p);
  const sel = tracks.find((t) => t.id === selected && !t.locked);
  const pick = (kind: Track["kind"]) => (sel?.kind === kind ? sel : tracks.find((t) => t.kind === kind && !t.locked));
  if (src.kind === "audio") {
    const a = pick("audio");
    return a ? { audio: a.id } : { why: tracks.some((t) => t.kind === "audio") ? "locked" : "noTrack" };
  }
  const v = pick("video");
  if (!v) return { why: tracks.some((t) => t.kind === "video") ? "locked" : "noTrack" };
  if (!src.hasAudio) return { video: v.id };
  const a = pick("audio");
  return a ? { video: v.id, audio: a.id } : { video: v.id, newAudio: true };
}

/** Insert (`insert`: later clips on those tracks move along, with their linked sound) or overwrite (what lies under is cut away) `src` at `at`. */
export function placeOps(p: Project, src: Source, at: number, mode: "insert" | "overwrite", selected: string | null, ids: () => string): { ops: Op[] } | { why: ClassicWhy } {
  const length = src.kind === "image" ? STILL_TICKS : src.duration ?? 0;
  if (length <= 0) return { why: "noMedia" };
  const plan = placementTracks(p, src, selected);
  if ("why" in plan) return plan;
  const ops: Op[] = [];
  let audio = plan.audio;
  if (plan.newAudio) {
    audio = ids();
    ops.push(...addTrack(buildScene(p), "audio", audio).ops);
  }
  const link = plan.video && audio ? ids() : undefined;
  const clip = (): Clip => ({ id: ids(), media: src.id, start: at, source_in: 0, duration: length, ...(link ? { link } : {}) });
  const placed = [...(plan.video ? [{ track: plan.video, clip: clip() }] : []), ...(audio ? [{ track: audio, clip: clip() }] : [])];
  // Pre-splits at the playhead: insert splits every clip running over `at` on the target tracks; overwrite only one sticking out on both sides
  // (the engine trims a clip sticking out on one side). Their linked partners are split too, so the pieces stay linked pairwise.
  const scene = buildScene(p);
  const targets = new Set(placed.map((x) => x.track));
  const crosses = (i: number) => scene.tStart[i]! < at && scene.tStart[i]! + scene.tDur[i]! > at;
  const cut = new Set<number>();
  for (let i = 0; i < scene.clipCount; i++) {
    if (!targets.has(scene.trackId[scene.clipTrack[i]!]!) || !crosses(i)) continue;
    if (mode === "overwrite" && scene.tStart[i]! + scene.tDur[i]! <= at + length) continue;
    cut.add(i);
    const l = scene.link[i];
    if (l) for (let j = 0; j < scene.clipCount; j++) if (j !== i && scene.link[j] === l && !scene.trackLocked[scene.clipTrack[j]!] && crosses(j)) cut.add(j);
  }
  ops.push(...splitOps(scene, [...cut].sort((a, b) => a - b), at, ids));
  ops.push(mode === "insert" ? { op: "insert_edit", at, clips: placed } : { op: "overwrite_edit", clips: placed });
  return { ops: batchOp(ops) };
}

/** The clip an edit on the selection acts on: the first selected clip on an unlocked track, a picture before its sound. */
export function targetClip(p: Project, selection: ReadonlySet<string>): { clip: Clip; track: Track } | { why: ClassicWhy } {
  let locked = false;
  let found: { clip: Clip; track: Track } | null = null;
  for (const track of tracksOf(p)) for (const clip of track.clips) {
    if (!selection.has(clip.id)) continue;
    if (track.locked) { locked = true; continue; }
    if (!found || (found.track.kind === "audio" && track.kind === "video")) found = { clip, track };
  }
  return found ?? { why: locked ? "locked" : "select" };
}

/** Extend edit: the selected clip's edge nearest the playhead moves to it (before the clip: its start; after it: its end), its linked sound along. */
export function extendOps(p: Project, selection: ReadonlySet<string>, at: number): { ops: Op[] } | { why: ClassicWhy } {
  const t = targetClip(p, selection);
  if ("why" in t) return t;
  const c = t.clip;
  const edge = at <= c.start ? "in" : at >= end(c) ? "out" : at - c.start < end(c) - at ? "in" : "out";
  if (at === (edge === "in" ? c.start : end(c))) return { why: "atEdge" };
  return { ops: [{ op: "extend_edit", clip: c.id, edge, to: at, links: true }] };
}

/** Replace: the clip (and its linked sound of the same media) shows `src` with the same start, length and settings. Keeps its source position
 *  when the new media is long enough there, else starts from the media's beginning; a still never takes the sound along. */
export function replaceOps(p: Project, clipId: string, src: Source): { ops: Op[] } | { why: ClassicWhy } {
  const track = trackOfClip(p, clipId);
  const c = track?.clips.find((x) => x.id === clipId);
  if (!track || !c) return { why: "select" };
  if (track.locked) return { why: "locked" };
  if (c.media === src.id) return { why: "same" };
  if ((track.kind === "video" && src.kind === "audio") || (track.kind === "audio" && (src.kind === "image" || !src.hasAudio))) return { why: "kind" };
  const need = sourceLength(c);
  let sourceIn: number | undefined;
  if (src.duration !== null) {
    if (need > src.duration) return { why: "short" };
    if (c.source_in + need > src.duration) sourceIn = 0;
  }
  const linked = !!c.link && src.kind !== "image";
  return { ops: [{ op: "replace_media", clip: c.id, media: src.id, ...(sourceIn !== undefined ? { source_in: sourceIn } : {}), links: linked }] };
}
