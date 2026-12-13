/** Flat, typed-array view of a Project's timeline for the canvas (ADR 0007, S8). Built once per project change, read every frame without allocating.
 *  Times here are SECONDS as floats, for drawing and hit-testing only; the model keeps integer ticks (ADR 0010). */
import { shapeLabel } from "../shapes/shapeModel";
import type { MediaRef, Project } from "@app/engine-client";
import { clipKeyTimes } from "../inspector/keyframeModel";

export const TICKS_PER_SECOND = 705_600_000;

export type TrackKind = "video" | "audio";
/** What a clip is, for its colour (r16 lane look): a video clip on the main track, a still picture, anything on a track above the main one (an overlay), the sound that came with a
 *  picture (linked), or a sound file of its own (music, voice-over). */
export const CK_VIDEO = 0, CK_PHOTO = 1, CK_OVERLAY = 2, CK_SOUND = 3, CK_MUSIC = 4;

export interface Scene {
  trackCount: number;
  clipCount: number;
  /** Seconds covered by the last clip end (0 when empty). */
  endSec: number;
  trackKind: Uint8Array; // 0 video, 1 audio
  /** 1 on a title track (kind "text"): it draws as a picture lane, but only titles go on it and titles go nowhere else (audit 5, S3). */
  trackText: Uint8Array;
  trackName: string[];
  /** Clips of track t are indices [trackFirst[t], trackFirst[t + 1]) of the arrays below, sorted by start. */
  trackFirst: Uint32Array;
  start: Float64Array;
  end: Float64Array;
  name: string[];
  id: string[];
  /** Exact integer ticks for building ops (a Float64 holds them exactly): start, duration, source_in, speed as a ratio, media length (0 = unknown). */
  tStart: Float64Array;
  tDur: Float64Array;
  tSrcIn: Float64Array;
  speedNum: Float64Array;
  speedDen: Float64Array;
  /** 1 when the clip has a speed ramp (M5A-24: the timeline shows a "ramp" badge, like "2x"). */
  ramped: Uint8Array;
  /** 1 for a reversed clip: its sound is silent while reversed, so the lane draws its waveform faded (FD5-7). */
  reversed: Uint8Array;
  /** 1 for a nested clip with sound, 2 for a silent one (FD5-5: the timeline marks that its inner sound plays, as the lane under it shows nothing). */
  nested: Uint8Array;
  mediaDur: Float64Array;
  /** Per clip: 1 = no source time to run out of (a picture, a title, an adjustment layer): its start trims earlier freely (audit 4, M2). */
  timeless: Uint8Array;
  /** Per clip: volume (linear, 1 = as recorded) and fade in / out in ticks (clip volume and fades, round 16). Only audio-track clips draw them. */
  volume: Float64Array;
  tFadeIn: Float64Array;
  tFadeOut: Float64Array;
  /** Per clip: noise reduction `0..=1` (M3 T1-08): not drawn, carried so a volume or fade drag keeps it. */
  denoise: Float32Array;
  /** Per clip: seconds of the transition into this clip (UX-7: a mark at the cut), 0 = none. */
  transition: Float64Array;
  /** Per clip (lane R, a mark on the timeline): how many effects it has, how many of them are on (255 at most), and how many masks. */
  fx: Uint8Array;
  fxOn: Uint8Array;
  masks: Uint8Array;
  /** Per track: locked (1) or not (0), and the track id. */
  trackLocked: Uint8Array;
  trackId: string[];
  /** Per track: muted, soloed, hidden (1/0), and whether it takes part in the output given the solos of its kind (`trackLive`). */
  trackMuted: Uint8Array;
  trackSolo: Uint8Array;
  trackHidden: Uint8Array;
  trackLive: Uint8Array;
  /** Where each row sits in the model's track stack (0 = bottom), and the sequence the tracks belong to. Rows are shown top to bottom as
   *  the video tracks from the highest down, then the audio tracks from the first, so a track above another is composited over it. */
  trackModel: Uint16Array;
  sequenceId: string;
  /** Track index of each clip. */
  clipTrack: Uint16Array;
  /** Per clip: its kind (`CK_*`); per track: 1 when the lane holds sound files of their own and no camera sound (it is drawn as a music lane). */
  clipKind: Uint8Array;
  trackMusic: Uint8Array;
  /** Ticks per frame of the sequence (integer for every common rate). */
  frameTicks: number;
  /** Media id per clip, where in the media the clip starts (seconds), and the project's media by id (waveforms, thumbnails). */
  media: string[];
  srcIn: Float64Array;
  mediaById: Map<string, MediaRef>;
  /** Link id per clip ("" = alone) and, per link id, the indices of its clips (TL-05: linked clips are selected and edited together). */
  link: string[];
  linkGroups: Map<string, number[]>;
  /** Group id per clip ("" = not grouped, T2-01): grouped clips are selected, moved, trimmed and deleted together. */
  group: string[];
  /** Clip index -> absolute times (seconds) of its keyframes (transform, effects, masks); only clips that have some. */
  keys: Map<number, number[]>;
  /** Markers in time order (ticks exact, seconds for drawing), and the in/out range (ticks; null = the whole sequence) and whether playback loops it. */
  markers: SceneMarker[];
  range: { start: number; end: number } | null;
  loop: boolean;
}

export interface SceneMarker { id: string; ticks: number; sec: number; name: string; colour: string | null; chapter: boolean; /** A beat (M3 T3-03): drawn as a ruler tick, left out of the marker list. */ beat?: boolean }

export const EMPTY_SCENE: Scene = buildScene(null);

/** Model stack indices in display order: video tracks from the top of the stack down, then audio tracks bottom-up. */
export function displayOrder(tracks: readonly { kind: string }[]): number[] {
  const video: number[] = [], audio: number[] = [];
  tracks.forEach((t, i) => { if (t.kind === "audio") audio.push(i); else video.push(i); });
  return [...video.reverse(), ...audio];
}

/** A nested clip's inner sequence has sound when an unmuted audio track holds a clip that is not at volume 0 (the "♪ sound" chip is only true then). */
function innerHasSound(project: Project | null, id: string): boolean {
  const inner = project?.sequences.find((q) => q.id === id);
  if (!inner) return false;
  return inner.tracks.some((t) => t.kind === "audio" && !t.muted && t.clips.some((c) => (c.audio?.volume ?? 1) > 0));
}
export function buildScene(project: Project | null, sequence = 0): Scene {
  const stack = project?.sequences[sequence]?.tracks ?? [];
  const order = displayOrder(stack);
  const tracks = order.map((i) => stack[i]!);
  const media = new Map<string, string>();
  const mediaLen = new Map<string, number>();
  const mediaById = new Map<string, MediaRef>();
  for (const m of project?.media ?? []) { media.set(m.id, m.name); mediaById.set(m.id, m); if (m.duration) mediaLen.set(m.id, m.duration); }
  const rate = project?.sequences[sequence]?.frame_rate;
  let total = 0;
  for (const t of tracks) total += t.clips.length;
  const scene: Scene = {
    trackCount: tracks.length,
    clipCount: total,
    endSec: 0,
    trackKind: new Uint8Array(tracks.length),
    trackText: new Uint8Array(tracks.length),
    trackName: [],
    trackFirst: new Uint32Array(tracks.length + 1),
    start: new Float64Array(total),
    end: new Float64Array(total),
    name: new Array<string>(total),
    id: new Array<string>(total),
    tStart: new Float64Array(total),
    tDur: new Float64Array(total),
    tSrcIn: new Float64Array(total),
    speedNum: new Float64Array(total),
    speedDen: new Float64Array(total),
    ramped: new Uint8Array(total),
    reversed: new Uint8Array(total),
    nested: new Uint8Array(total),
    mediaDur: new Float64Array(total),
    timeless: new Uint8Array(total),
    volume: new Float64Array(total),
    tFadeIn: new Float64Array(total),
    tFadeOut: new Float64Array(total),
    denoise: new Float32Array(total),
    transition: new Float64Array(total),
    fx: new Uint8Array(total),
    fxOn: new Uint8Array(total),
    masks: new Uint8Array(total),
    trackLocked: new Uint8Array(tracks.length),
    trackId: [],
    trackMuted: new Uint8Array(tracks.length),
    trackSolo: new Uint8Array(tracks.length),
    trackHidden: new Uint8Array(tracks.length),
    trackLive: new Uint8Array(tracks.length),
    trackModel: Uint16Array.from(order),
    sequenceId: project?.sequences[sequence]?.id ?? "",
    clipTrack: new Uint16Array(total),
    clipKind: new Uint8Array(total),
    trackMusic: new Uint8Array(tracks.length),
    frameTicks: rate && rate.num > 0 ? Math.round((TICKS_PER_SECOND * rate.den) / rate.num) : TICKS_PER_SECOND / 30,
    media: new Array<string>(total),
    srcIn: new Float64Array(total),
    mediaById,
    link: new Array<string>(total),
    linkGroups: new Map(),
    group: new Array<string>(total),
    keys: new Map(),
    markers: (project?.sequences[sequence]?.markers ?? []).map((m) => ({ id: m.id, ticks: m.time, sec: m.time / TICKS_PER_SECOND, name: m.name ?? "", colour: m.colour ?? null, chapter: m.kind === "chapter", beat: m.kind === "beat" })),
    range: project?.sequences[sequence]?.range ?? null,
    loop: project?.sequences[sequence]?.loop_range === true,
  };
  let i = 0;
  tracks.forEach((t, ti) => {
    scene.trackKind[ti] = t.kind === "audio" ? 1 : 0;
    scene.trackText[ti] = t.kind === "text" ? 1 : 0;
    scene.trackName.push(t.name);
    scene.trackId.push(t.id);
    scene.trackLocked[ti] = t.locked ? 1 : 0;
    scene.trackMuted[ti] = t.muted ? 1 : 0;
    scene.trackSolo[ti] = t.solo ? 1 : 0;
    scene.trackHidden[ti] = t.hidden ? 1 : 0;
    scene.trackFirst[ti] = i;
    // The model guarantees sorted, non-overlapping clips; sort anyway so a bad document cannot break the binary search.
    const clips = isSorted(t.clips) ? t.clips : [...t.clips].sort((a, b) => a.start - b.start);
    for (const c of clips) {
      scene.start[i] = c.start / TICKS_PER_SECOND;
      scene.end[i] = (c.start + c.duration) / TICKS_PER_SECOND;
      // A title shows its words (M3 T1-03), a graphic its kind (T3-02).
      scene.name[i] = c.text ? (c.text.shape ? shapeLabel(c.text.shape) : c.text.text.split("\n")[0]!.trim() || "T") : media.get(c.media) ?? c.media;
      scene.id[i] = c.id;
      scene.clipTrack[i] = ti;
      scene.tStart[i] = c.start;
      scene.tDur[i] = c.duration;
      scene.tSrcIn[i] = c.source_in;
      scene.speedNum[i] = c.speed?.num ?? 1;
      scene.speedDen[i] = c.speed?.den ?? 1;
      scene.ramped[i] = c.ramp ? 1 : 0;
      scene.reversed[i] = c.reverse ? 1 : 0;
      scene.nested[i] = c.nested ? (innerHasSound(project, c.nested) ? 1 : 2) : 0;
      scene.mediaDur[i] = mediaLen.get(c.media) ?? 0;
      scene.timeless[i] = c.text || c.adjustment || mediaById.get(c.media)?.kind === "image" ? 1 : 0;
      scene.volume[i] = c.audio?.volume ?? 1;
      scene.tFadeIn[i] = c.audio?.fade_in ?? 0;
      scene.tFadeOut[i] = c.audio?.fade_out ?? 0;
      scene.denoise[i] = c.audio?.denoise ?? 0;
      scene.transition[i] = c.transition ? c.transition.duration / TICKS_PER_SECOND : 0;
      if (c.effects?.length) { scene.fx[i] = Math.min(255, c.effects.length); scene.fxOn[i] = Math.min(255, c.effects.filter((e) => e.enabled !== false).length); }
      if (c.masks?.length) scene.masks[i] = Math.min(255, c.masks.filter((m) => m.enabled !== false).length);
      scene.media[i] = c.media;
      scene.link[i] = c.link ?? "";
      scene.group[i] = c.group ?? "";
      if (c.link) { const g = scene.linkGroups.get(c.link); if (g) g.push(i); else scene.linkGroups.set(c.link, [i]); }
      scene.srcIn[i] = c.source_in / TICKS_PER_SECOND;
      if (c.transform || c.effects || c.masks) { const kt = clipKeyTimes(c); if (kt.length) scene.keys.set(i, kt.map((k) => k / TICKS_PER_SECOND)); }
      if (scene.end[i]! > scene.endSec) scene.endSec = scene.end[i]!;
      i++;
    }
  });
  scene.trackFirst[tracks.length] = i;
  // Clip kinds: the main track is the lowest video track (CapCut's magnetic track); a picture on any other video track is an overlay.
  let main = -1;
  // A text track is never the main track: titles draw like overlays (M3 T1-03).
  for (let t = 0; t < tracks.length; t++) if (scene.trackKind[t] === 0 && tracks[t]!.kind !== "text" && (main < 0 || scene.trackModel[t]! < scene.trackModel[main]!)) main = t;
  for (let t = 0; t < tracks.length; t++) {
    let music = 0, sound = 0;
    for (let k = scene.trackFirst[t]!; k < scene.trackFirst[t + 1]!; k++) {
      if (scene.trackKind[t] === 1) { const own = scene.link[k] === "" && scene.mediaById.get(scene.media[k]!)?.kind === "audio"; scene.clipKind[k] = own ? CK_MUSIC : CK_SOUND; if (own) music++; else sound++; }
      else scene.clipKind[k] = t !== main ? CK_OVERLAY : scene.mediaById.get(scene.media[k]!)?.kind === "image" ? CK_PHOTO : CK_VIDEO;
    }
    scene.trackMusic[t] = music > 0 && sound === 0 ? 1 : 0;
  }
  // Live = not muted, not hidden, and (when some track of the same kind is soloed) soloed itself; the engine's own rule (`Track::is_live`).
  const soloed = [false, false];
  for (let t = 0; t < tracks.length; t++) if (scene.trackSolo[t]) soloed[scene.trackKind[t]!] = true;
  for (let t = 0; t < tracks.length; t++) scene.trackLive[t] = !scene.trackMuted[t] && !scene.trackHidden[t] && (!soloed[scene.trackKind[t]!] || scene.trackSolo[t]) ? 1 : 0;
  return scene;
}

function isSorted(clips: { start: number }[]): boolean {
  for (let i = 1; i < clips.length; i++) if (clips[i]!.start < clips[i - 1]!.start) return false;
  return true;
}

/** First clip index in [lo, hi) whose end is > sec (clips are sorted and non-overlapping, so ends are sorted too). */
export function firstEndingAfter(scene: Scene, lo: number, hi: number, sec: number): number {
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (scene.end[mid]! > sec) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}
