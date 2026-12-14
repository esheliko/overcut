/**
 * Pure import logic (no DOM, no engine): what kind of file is this, what does the project look like after adding it,
 * which edit ops put it on the timeline. Unit tests: tests/unit/media-plan.test.ts. Behaviour: docs/features/media-bin.md.
 */
import { adoptedFormat } from "../canvas";
import { planSound } from "../timeline/soundLane";
import type { Clip, MediaKind, MediaRef, Op, Project, Rational, Resolution, Track } from "@app/engine-client";
import { countClips } from "@app/engine-client";

/** Ticks per second (ADR 0010). */
export const TICKS = 705_600_000;
/** A still image sits on the timeline this long until the user trims it. */
export const STILL_SECONDS = 3; // audit 6 (N1): CapCut and most phone editors bring photos in at 3 s; at 5 s a six-photo montage took 40+ actions to retime

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
/** A fresh 32-hex id (the form the engine requires for ids a caller creates). */
export const newId = (): string => hex(crypto.getRandomValues(new Uint8Array(16)));

const VIDEO_EXT = new Set(["mp4", "m4v", "mov", "webm", "mkv", "avi", "mpg", "mpeg", "3gp", "ts", "mts", "m2ts", "wmv", "flv", "ogv"]);
const AUDIO_EXT = new Set(["m4a", "mp3", "aac", "wav", "ogg", "oga", "opus", "flac", "aif", "aiff", "wma"]);
const IMAGE_EXT = new Set(["jpg", "jpeg", "png", "webp", "gif", "avif", "bmp", "heic", "heif"]);

/** An engine message as a sentence: first letter up, a full stop at the end (it is shown inside a longer message). */
export const sentence = (m: string): string => {
  const t = m.trim();
  return t === "" ? t : `${t[0]!.toUpperCase()}${t.slice(1)}${/[.!?]$/.test(t) ? "" : "."}`;
};

export const extOf = (name: string): string => (name.includes(".") ? name.slice(name.lastIndexOf(".") + 1).toLowerCase() : "");

/** Video, audio or image by MIME type, falling back to the extension (phones and some desktops give no type). `null` = not media. */
export function classify(name: string, mime: string): MediaKind | null {
  const major = mime.split("/")[0];
  if (major === "video" || major === "audio" || major === "image") return major;
  const e = extOf(name);
  if (VIDEO_EXT.has(e)) return "video";
  if (AUDIO_EXT.has(e)) return "audio";
  if (IMAGE_EXT.has(e)) return "image";
  return null;
}

/** The bin icon for a media kind. Audio-only files must get the audio icon whatever their container says. */
export const iconForKind = (kind: MediaKind): "video" | "audio" | "media" => (kind === "audio" ? "audio" : kind === "image" ? "media" : "video");

/** What import learned about a file. */
export interface Probed {
  kind: MediaKind;
  /** Source length in ticks; `null` for a still. */
  durationTicks: number | null;
  width?: number;
  height?: number;
  /** Clockwise display rotation of the video (90 and 270 swap width and height). */
  rotation?: number;
  fps?: Rational;
  hasAudio: boolean;
  hasVideo: boolean;
}

export const DEFAULT_RATE: Rational = { num: 30, den: 1 };

/** Clips as a person counts them (a linked picture + sound is one). Zero exactly when the timeline is empty. */
export const clipCount = (p: Project): number => countClips(p);

/** End of the last clip on any track of the first sequence, in ticks. */
export function timelineEnd(p: Project): number {
  // Clips of a track are sorted and never overlap (`Project::validate`), so the last one ends last: O(tracks), not O(clips) (called on every render).
  let end = 0;
  for (const t of p.sequences[0]?.tracks ?? []) { const c = t.clips[t.clips.length - 1]; if (c) end = Math.max(end, c.start + c.duration); }
  return end;
}

/**
 * Largest canvas a first picture sets: the 4K class (long side 3840, short side 2160, the canvas dialog's top quality). M5 lane AL: a 48 MP
 * phone photo is 6000x8000 and an S24 shoots 8K video; a canvas that size previewed black and exported a black WebM. Bigger pictures keep
 * their shape and are scaled to fit (even sizes, as encoders want); the clip itself keeps every pixel for zooms.
 */
export const ADOPT_MAX = { long: 3840, short: 2160 } as const;

/** Frame rate and size the sequence should take from this file, or `null` when it has no picture. */
export function sequenceFrom(p: Probed): { frame_rate: Rational; resolution: Resolution } | null {
  if (!p.hasVideo || !p.width || !p.height) return null;
  const turned = p.rotation === 90 || p.rotation === 270;
  const [w, h] = turned ? [p.height, p.width] : [p.width, p.height];
  const fps = p.fps && p.fps.num > 0 && p.fps.den > 0 ? p.fps : DEFAULT_RATE;
  const s = Math.min(1, ADOPT_MAX.long / Math.max(w, h), ADOPT_MAX.short / Math.min(w, h));
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  return { frame_rate: fps, resolution: s < 1 ? { width: even(w * s), height: even(h * s) } : { width: w, height: h } };
}

/** True while no picture has been added: the next picture sets the sequence's frame rate and size. */
export const sequenceIsUnset = (p: Project): boolean => !p.media.some((m) => m.kind !== "audio");

export function mediaRef(id: string, name: string, uri: string, probed: Probed, hash: string | null): MediaRef {
  return { id, kind: probed.kind, name, uri, duration: probed.kind === "image" ? null : probed.durationTicks, hash };
}

/**
 * The ops that record an import: the media entry and, for the first picture, the sequence's frame rate and size. Applied together with
 * the timeline insert (first import) as one undo step.
 */
/** `mayAdopt`: whether this file may set the canvas; by default when it is the project's first picture. An import batch with a video passes false for its
 *  photos, so the first VIDEO sets it (audit 2 R1: a title photo picked first turned the project 4:3). */
export function importOps(p: Project, ref: MediaRef, probed: Probed, mayAdopt = sequenceIsUnset(p)): Op[] {
  const ops: Op[] = [{ op: "add_media", media: ref }];
  const seq = p.sequences[0];
  // The first picture sets size and frame rate ("match first clip") except for what the user fixed in the canvas settings.
  const from = seq && mayAdopt ? sequenceFrom(probed) : null;
  const adopt = seq && from ? adoptedFormat(seq, from) : null;
  if (seq && adopt) ops.push({ op: "set_sequence_format", sequence: seq.id, ...adopt });
  return ops;
}

/** Where a clip of `length` should start: at `want` if both tracks are free there, else after everything already on the timeline. */
export function placeAt(p: Project, want: number, length: number, only?: readonly string[]): number {
  const tracks = (p.sequences[0]?.tracks ?? []).filter((t) => !only || only.includes(t.id));
  const free = tracks.every((t) => t.clips.every((c) => want + length <= c.start || c.start + c.duration <= want));
  return free ? Math.max(0, want) : timelineEnd(p);
}

/**
 * The main video track (V1): the first unlocked video track. Pictures (video, photo) always append to its end.
 * @see landingStart
 */
export const mainVideoTrack = (p: Project): Track | undefined => (p.sequences[0]?.tracks ?? []).find((t) => t.kind === "video" && !t.locked);

/** End of the last clip on the main video track: where the next picture lands. Audio-only items never move this point (UX r16, DESK-1). */
export function pictureEnd(p: Project): number {
  const last = mainVideoTrack(p)?.clips[mainVideoTrack(p)!.clips.length - 1];
  return last ? last.start + last.duration : 0;
}

/**
 * The one rule for where media lands (CapCut's): a picture (video, photo) goes right after the last picture on V1, whatever else the project holds
 * (music longer than the pictures never pushes it); sound-only media goes at `start` (a drop) or the playhead, on a free audio track (`insertOps`).
 * A picture dropped on another video lane (a picture-in-picture) lands at the dropped time when the room is free there, else at the end of that lane.
 * `start` is the dropped time; when absent, the playhead.
 */
export function landingStart(p: Project, media: MediaRef, o: { start?: number; playhead: number; track?: string }): number {
  if (media.kind === "audio") return Math.max(0, o.start ?? o.playhead);
  const main = mainVideoTrack(p);
  const lane = o.track && o.track !== main?.id ? p.sequences[0]?.tracks.find((t) => t.id === o.track && t.kind === "video" && !t.locked) : undefined;
  if (!lane) return pictureEnd(p);
  const len = media.kind === "image" ? STILL_SECONDS * TICKS : media.duration ?? 0;
  const want = Math.max(0, o.start ?? o.playhead);
  const free = lane.clips.every((c) => want + len <= c.start || c.start + c.duration <= want);
  const last = lane.clips[lane.clips.length - 1];
  return free ? want : last ? last.start + last.duration : 0;
}

/**
 * Audit 2, R7: where a picture dropped on the main track at `tick` goes in, CapCut's way: before the first clip whose middle is later than the drop,
 * so the clips from there on move later. `k` is how many clips come after it (0: it goes at the end); `at` is where it starts.
 * `clips` are the main track's clips in time order.
 */
export function mainInsert(clips: readonly { start: number; duration: number }[], tick: number): { at: number; k: number } {
  let k = 0;
  for (const c of clips) if (c.start + c.duration / 2 > tick) k++;
  const last = clips[clips.length - 1];
  return { at: k === 0 ? (last ? last.start + last.duration : 0) : clips[clips.length - k]!.start, k };
}

/** R7: `ops` (a picture added at the end of the main track) plus ONE linked `reorder` that moves it in at `tick` (`mainInsert`); its sound comes along.
 *  Null when it already lands where it was dropped (the end), or the picture does not go on the main track. One undo step. */
export function dropInsertOps(p: Project, ops: Op[], tick: number): Op[] | null {
  const main = mainVideoTrack(p);
  const ins = ops.find((o): o is Extract<Op, { op: "insert_clip" }> => o.op === "insert_clip" && o.track === main?.id);
  if (!main || !ins) return null;
  const { k } = mainInsert(main.clips, tick);
  return k > 0 ? [...ops, { op: "reorder", clips: [ins.clip.id], n: -k, links: true }] : null;
}

/** The tracks a media item goes on: the first unlocked video and audio track, except that `target` (a dropped-on lane) takes the slot of its own kind. */
export function destTracks(p: Project, media: MediaRef, target?: string): { vt: Track | undefined; at: Track | undefined } {
  const tracks = p.sequences[0]?.tracks ?? [];
  const aim = tracks.find((t) => t.id === target && !t.locked);
  const pick = (kind: Track["kind"]) => (aim && aim.kind === kind && (kind === "audio" || media.kind !== "audio") ? aim : tracks.find((t) => t.kind === kind && !t.locked));
  return { vt: pick("video"), at: pick("audio") };
}

/**
 * The ops that put `media` on the timeline at `start`: a video file gives a clip on the first video track plus, when it has sound,
 * a matching clip on the first audio track; audio goes on the audio track; a still gets `STILL_SECONDS`. One array = one undo step.
 * Returns `null` when the sequence has no suitable track.
 */
export function insertOps(p: Project, media: MediaRef, probed: Probed, start: number, ids: () => string = newId, target?: string): Op[] | null {
  const { vt, at } = destTracks(p, media, target);
  const duration = media.kind === "image" ? STILL_SECONDS * TICKS : media.duration ?? 0;
  if (duration <= 0) return null;
  const link = ids(); // the picture and the sound of one video import are linked: they select, move, trim and cut together
  const clip = (linked = false): Clip => ({ id: ids(), media: media.id, start, source_in: 0, duration, ...(linked ? { link } : {}) });
  const ops: Op[] = [];
  if (media.kind === "audio") {
    if (!at) return null;
    // Like a video's sound: the first audio track that is free over the range, or a new one (music imported with videos lies under them, UX r15).
    const snd = planSound(p, [{ start, end: start + duration, prefer: at.id }], ids);
    ops.push(...snd.ops, { op: "insert_clip", track: snd.tracks[0]!, clip: clip() });
  } else {
    if (!vt) return null;
    const withSound = media.kind === "video" && probed.hasAudio;
    ops.push({ op: "insert_clip", track: vt.id, clip: clip(withSound) });
    if (withSound) {
      // The sound goes to the first audio track that is free over the picture's range, or a new one: the picture never moves because the sound clashes.
      const snd = planSound(p, [{ start, end: start + duration, prefer: at?.id }], ids);
      ops.push(...snd.ops, { op: "insert_clip", track: snd.tracks[0]!, clip: clip(true) });
    }
  }
  return ops;
}

/** "1:05", "0:07", "1:02:03": a length for a card. */
export function formatDuration(ticks: number | null | undefined): string {
  if (ticks == null) return "";
  const s = Math.max(0, Math.round(ticks / TICKS));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

export function formatBytes(n: number): string {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(n < 10 * 1024 ** 2 ? 1 : 0)} MB`;
  return `${(n / 1024 ** 3).toFixed(1)} GB`;
}

/** Short codec label for a card, from a WebCodecs string ("avc1.64001f" -> "H.264"). */
export function codecLabel(codec: string | undefined): string {
  if (!codec) return "";
  const c = codec.toLowerCase();
  if (c.startsWith("avc")) return "H.264";
  if (c.startsWith("hvc") || c.startsWith("hev")) return "H.265";
  if (c.startsWith("vp09")) return "VP9";
  if (c.startsWith("vp8")) return "VP8";
  if (c.startsWith("av01")) return "AV1";
  if (c.startsWith("mp4a")) return "AAC";
  return codec.toUpperCase();
}

/**
 * Why a card is offline. `moved`: a path or handle was kept and the file is gone or needs permission. `reopen`: the file came from a plain
 * file input, which no browser lets a page keep across a reload, so it has to be chosen again (one click, nothing was lost).
 */
export const offlineReason = (uri: string | undefined): "moved" | "reopen" => (uri?.startsWith("file:") ? "reopen" : "moved");
