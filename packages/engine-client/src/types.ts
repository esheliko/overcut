import type { SpeechApi } from "./speech";
import type { ExportApi } from "./export/types";
import type { Animated, AudioFx, VoiceFx, Background, BlendMode, Clip, ClipAudio, ClipId, ClipTransition, ClipTransform, Easing, EffectId, EffectInstance, Fit, GroupId, Keyframe, LinkId, LutRef, Marker, MarkerId, MarkerKind, Mask, MaskId, MediaId, MediaRef, Project, Rational, Resolution, Sequence, SequenceId, SpeedRamp, TextContent, Time, TimeRange, Track, TrackDuck, TrackId } from "./model.generated";
import type { Capabilities } from "./capabilities";
import type { EditPatch } from "./patch";
import type { ProxyPlanner } from "./proxy";

export * from "./capabilities";

/** What the engine says about itself. Mirrors `app_core::EngineInfo` (crates/core/src/lib.rs). */
export interface EngineInfo {
  name: string;
  version: string;
  /** Bumped when anything crossing the JS boundary changes incompatibly. */
  abi: number;
}

/** Which implementation answers: the WebAssembly build in a browser, or the native engine inside a Tauri shell. */
export type EngineBackend = "wasm" | "tauri";

/**
 * The ONLY way UI code talks to the engine. Add methods here, implement them in both backends (`wasm.ts`, `tauri.ts`),
 * and cover both with the same tests. UI code must never import wasm or Tauri modules itself (`npm run check:boundaries`).
 */
export interface Engine {
  readonly backend: EngineBackend;
  /** Native-shell abilities (dialogs, paths, projects folder, "Show in folder"); undefined in a browser (M1-041, docs/features/desktop.md). */
  readonly desktop?: DesktopApi;
  info(): Promise<EngineInfo>;
  /** What this device can do (codecs, GPU, storage, cores). Never rejects for a partly failed probe; unknowns are reported as such. */
  capabilities(): Promise<Capabilities>;
  /** Edit the open project: apply ops, undo, redo (M1-003). The UI wiring comes with the timeline (M1-034). */
  readonly editing: Editing;
  /** Renders a sequence of the open project to a video file (M1-022). Web: a Worker streaming to OPFS. Tauri: rejects `not_yet` until native encode (M1-015). */
  readonly export: ExportApi;
  /** Reads a `.overcut` file (M1-005). Rejects with `ProjectFileError` (corrupt, too new to display, ...). */
  openProject(bytes: Uint8Array): Promise<OpenedProject>;
  /**
   * Writes a `.overcut` file. Pass the bytes you opened as `previous` (omit for a new file) so unknown fields and extra
   * entries (thumbnails, peaks, journal) survive. Rejects with code `read_only` when `previous` came from a newer app.
   */
  saveProject(project: Project, previous?: Uint8Array): Promise<Uint8Array>;
  /**
   * Content fingerprint `b3-64k:<size>:<hash>` of a media file, from its size and its first and last 64 KiB (the whole file when
   * smaller): cheap for multi-GB files. Used on import and to relink moved media (`fingerprintFile`, `relinkMedia`).
   */
  fingerprintMedia(size: number, first: Uint8Array, last: Uint8Array): Promise<string>;
  /**
   * Reads a CapCut desktop project (ADR 0024, `docs/features/capcut-import.md`): its folder zipped, the folder's JSON files as
   * `{"capcut_files": {path: text}}`, or one draft file. Media is referenced by name and path (it shows as missing until relinked). Rejects with
   * `ProjectFileError`: `encrypted` (JianYing 6+, CapCut templates), `not_capcut`, `empty`, `corrupt`, `limits`.
   */
  importCapcut(input: Uint8Array): Promise<CapcutImport>;
  /** Proxy job logic (ADR 0016): policy, shape, resume and the job state machine, the same Rust code on every backend. */
  readonly proxies?: ProxyPlanner;
  /** Opens video/audio files for decoding (M1-016). */
  readonly media: MediaApi;
  /** Waveform peaks (M1-013): extract from PCM, then read min/max columns for drawing. */
  readonly peaks: PeaksApi;
  /** Subtitle files (M3 T1-05, T2-06, `docs/features/subtitles.md`): `.srt` / `.vtt` to cues and back, the same Rust code on every backend. */
  readonly subtitles: SubtitlesApi;
  /** Auto captions (M3 T1-02, `docs/features/captions.md`): speech in a sequence to subtitle cues with word timings, on this device. */
  readonly speech: SpeechApi;
  /** Effects and transitions (EF-20, ADR 0022, `docs/features/effects.md`): the built-in catalogue, the same Rust data on every backend. */
  readonly effects: EffectsApi;
}

/** A parameter of an effect (EF-20 manifest, formats 1 and 2). The flat value list a renderer takes has `valueLen(type)` numbers per parameter
 *  (a `lut` has none: its data is a LUT the renderer holds, `LayerEffect.lut`). */
export interface EffectParam {
  id: string;
  name: string;
  /** float (min..max), angle (degrees), bool, choice (index of `options`), colour (`#rrggbb[aa]`, sRGB), point ([x, y] in 0..1 of the picture),
   *  lut (format 2: a data texture, default "identity"; `dims` 3 = a .cube colour cube, 1 = curves). */
  type: "float" | "angle" | "bool" | "choice" | "colour" | "point" | "lut";
  default: number | boolean | string | [number, number];
  min?: number;
  max?: number;
  step?: number;
  options?: { id: string; name: string }[];
  /** `lut` only. */
  dims?: 1 | 3;
  ui: { widget?: string; unit?: string; display_scale?: number; group?: string; advanced?: boolean };
}

/** An effect or transition manifest (EF-20, format 1 or 2; 2 adds `passes` and `lut` parameters, ADR 0022 amendment 1). */
export interface EffectManifest {
  format: number;
  /** `vendor.name`, e.g. `overcut.vignette`. */
  id: string;
  /** Semver of the effect. */
  version: string;
  kind: "effect" | "transition";
  name: string;
  category: string;
  description?: string;
  params: EffectParam[];
  /** How far outside the picture it may draw (fraction of its height). */
  bleed?: number;
  /** Format 2: the passes of a multi-pass effect (absent: one). */
  passes?: { entry: string; scale?: number }[];
}

export interface EffectsApi {
  /** Every built-in effect and transition, in pack order. */
  catalog(): Promise<EffectManifest[]>;
}

/** One subtitle: shown from `start` until just before `end` (ticks). */
export interface Cue {
  start: number;
  end: number;
  /** The words; `\n` between lines. */
  text: string;
}

export type SubtitleFormat = "srt" | "vtt";

/** A subtitle file that could not be read: `line` is 1-based (0 = the file as a whole). */
export class SubtitleError extends Error {
  constructor(readonly line: number, message: string) {
    super(line > 0 ? `line ${line}: ${message}` : message);
    this.name = "SubtitleError";
  }
}

/** Turns what the engine threw (`{line, message}` JSON) into a `SubtitleError`. */
export function toSubtitleError(e: unknown): SubtitleError {
  const raw = e instanceof Error ? e.message : String(e);
  try {
    const o = JSON.parse(raw) as { line?: unknown; message?: unknown };
    if (typeof o.line === "number" && typeof o.message === "string") return new SubtitleError(o.line, o.message);
  } catch {
    // not JSON: fall through
  }
  return new SubtitleError(0, raw);
}

export interface SubtitlesApi {
  /** Reads a subtitle file; `fileName` picks the dialect by extension (a file starting `WEBVTT` is always WebVTT). Rejects with `SubtitleError`. */
  parse(text: string, fileName: string): Promise<Cue[]>;
  /** Writes cues as a file (times rounded to the nearest millisecond). */
  write(cues: readonly Cue[], format: SubtitleFormat): Promise<string>;
}

import type { DesktopApi } from "./desktop";
export { MediaDecodeError, type MediaErrorKind } from "./decode/errors";

export interface OpenMediaOptions {
  /** Sample rate `audio()` returns (the project rate). Default 48000. */
  audioRate?: number;
  /** Ask for GPU-resident frames (`VideoFrame` handles). Default true; falls back to CPU RGBA when the host cannot. */
  gpu?: boolean;
}

/** The colour description a container declares for a video track (ISO 23001-8 code points; 0 = not given). `fullRange` is null when the container does not say. */
export interface ColourInfo {
  primaries: number;
  transfer: number;
  matrix: number;
  fullRange: boolean | null;
}

export interface TrackInfo {
  /** WebCodecs codec string. */
  codec: string;
  width: number;
  height: number;
  /** Clockwise degrees to apply when displaying (frames are returned in coded orientation). */
  rotation: number;
  /** Shape of one coded pixel, horizontal : vertical (MP4 `pasp`), absent = square. An HDV camcorder clip is 1440x1080 with [4, 3]: shown 1920x1080. */
  pixelAspect?: [number, number];
  /** Colour primaries, transfer, matrix and range from the container (WebM `Colour`, MP4 `colr`/`vpcC`); absent when it declares none. Video only. */
  colour?: ColourInfo | null;
  sampleRate: number;
  channels: number;
  durationTicks: number;
  /** Frames (video) or packets (audio). */
  packets: number;
  fps?: { num: number; den: number };
  vfr: boolean;
}

export interface MediaFileInfo {
  container: string;
  durationTicks: number;
  video?: TrackInfo;
  audio?: TrackInfo;
  /** Codec string of a sound track this device cannot decode, left out so the picture still opens (FF-1: e.g. "ac-3"); `audio` is then absent. */
  mutedAudio?: string;
}

/** One decoded video frame. Call `release()` when done: a GPU frame holds decoder/GPU memory until then. */
export type DecodedFrame = { index: number; ptsTicks: number; width: number; height: number; release(): void } & (
  | { kind: "gpu"; /** The WebCodecs `VideoFrame`; valid until `release()`. */ frame: VideoFrame }
  | { kind: "cpu"; /** RGBA8, row-major, no padding. */ rgba: Uint8Array }
);

/** A running sequential decode (see `MediaHandle.stream`). */
export interface FrameStream {
  /** The next frame in presentation order, or `null` at the end of the media. Rejects `MediaDecodeError` on a decoder fault. Release every frame. */
  next(): Promise<DecodedFrame | null>;
  /** Decoded frames waiting for `next()`. */
  buffered(): number;
  close(): void;
}

/** An open media file. */
export interface MediaHandle {
  readonly info: MediaFileInfo;
  /** Which kind `videoFrame` returns. */
  readonly frameKind: "gpu" | "cpu";
  readonly audioRate: number;
  /**
   * Frame-accurate decode of frame `index` (presentation order). Latest wins: a call made while an older one is running or queued
   * makes the older reject with `MediaDecodeError` kind `cancelled` (scrubbing). Rejects `unsupported` naming the codec.
   */
  videoFrame(index: number): Promise<DecodedFrame>;
  /**
   * The frame to show at source time `ticks` (integer ticks): the last frame whose timestamp is not after it, so a variable-frame-rate
   * clip plays at its real speed. Use this, not `ticks * fps`, to pick the `index` for `videoFrame` / `stream`.
   */
  frameIndexAt(ticks: number): number;
  /**
   * Keyframe spacing of the video track from the demuxer index (web backend; absent where the engine does not expose it): `frames`, the longest and the
   * mean number of frames between keyframes. The preview uses it to decide whether a clip needs a scrub strip.
   */
  gop?(): { frames: number; maxGop: number; meanGop: number };
  /**
   * Sequential decode for playback: frames `startIndex, startIndex+1, ...` in order, each decoded once from one decoder run (a
   * `videoFrame` call per frame would restart at the keyframe every time). At most `maxBuffered` frames are held ahead of `next()`.
   * Independent of `videoFrame`: scrubbing never disturbs a running stream. Call `close()` to free the decoder and held frames.
   */
  stream(startIndex: number, maxBuffered?: number): FrameStream;
  /** Interleaved f32 PCM at `audioRate`, `count` frames from `startSample` (silence past the end of the stream). */
  audio(startSample: number, count: number): Promise<Float32Array>;
  /** Decoder frame accounting (`open` must be 0 once every result is released: the no-leak check). */
  stats(): { received: number; closed: number; open: number };
  close(): Promise<void>;
}

export interface MediaApi {
  /** Opens a `File`/`Blob`; bytes are read on demand with range reads, never loaded whole. Rejects `MediaDecodeError`. */
  open(file: Blob, opts?: OpenMediaOptions): Promise<MediaHandle>;
}

/** A running waveform extraction. Dispose it (or `finish`) to free the engine-side state. */
export interface PeaksJob {
  /** First frame the next `push` must start at (0 unless the job resumed a cached partial file). */
  readonly nextFrame: number;
  /** Adds interleaved i16 PCM, in order, any chunk size. */
  push(pcm: Int16Array): Promise<void>;
  /** The peaks file so far (flagged incomplete); the job keeps running. */
  snapshot(): Promise<Uint8Array>;
  /** The final peaks file (flagged complete) and frees the job. */
  finish(): Promise<Uint8Array>;
  /** Frees the job without a result (cancelled). Safe after `finish`. */
  dispose(): Promise<void>;
}

/** A parsed peaks file held by the engine for drawing. Close it when the media leaves the timeline. */
export interface PeaksView {
  readonly sampleRate: number;
  /** Frames extracted so far. */
  readonly frames: number;
  readonly complete: boolean;
  /** `count` columns, column i = frames [start + i*fpp, start + (i+1)*fpp), as interleaved `[min, max]` i16; min > max = no data yet. */
  columns(startFrame: number, framesPerPx: number, count: number): Promise<Int16Array>;
  close(): Promise<void>;
}

export interface PeaksApi {
  /** `resume`: a cached partial file to continue from (see `PeaksJob.nextFrame`). */
  begin(sampleRate: number, channels: number, resume?: Uint8Array): Promise<PeaksJob>;
  open(file: Uint8Array): Promise<PeaksView>;
}

/** Result of `Engine.openProject`. Mirrors `app_model::open_json`. */
export interface OpenedProject {
  project: Project;
  /** True when the file is from a newer app: show it, never save it. */
  readOnly: boolean;
  /** Schema version found on disk, before migration. */
  foundVersion: number;
  /** The file was older and has been upgraded in memory (saving rewrites it in the current format). */
  migrated: boolean;
  /** Names of the extra container entries (thumbnails, peaks, ...). */
  entries: string[];
}

export type ProjectFileErrorCode = "corrupt" | "missing_project" | "bad_project" | "newer_version" | "read_only" | "limits" | "invalid" | "encrypted" | "not_capcut" | "empty" | "unknown";

/** What a CapCut import brought over, as a close match, or not at all (`app_interchange::capcut::Report`). */
export interface CapcutReport {
  /** "CapCut 9.5.0", empty when the draft does not say. */
  app: string;
  /** The draft file read, relative to the project folder. */
  file: string;
  clips: number;
  titles: number;
  sounds: number;
  transitions: number;
  effects: number;
  media: { media: string; name: string; path: string; capcut_library: boolean }[];
  close: CapcutNote[];
  left_out: CapcutNote[];
}

/** Codes of `CapcutReport.close` / `left_out` (worded by the UI, listed in `docs/features/capcut-import.md`). */
export type CapcutNoteCode =
  | "transition" | "effect" | "filter" | "speed_curve" | "reverse" | "keyframe_easing" | "volume_above_200" | "text_ranges" | "text_animation"
  | "overlap" | "hidden_clip" | "sticker" | "mask" | "clip_animation" | "keyframes_other" | "volume_keyframes" | "background_image" | "other_clip";

export interface CapcutNote {
  what: CapcutNoteCode;
  count: number;
}

/** Result of `Engine.importCapcut`: a new project (not yet saved anywhere) and its report. */
export interface CapcutImport {
  project: Project;
  report: CapcutReport;
}

/** A failure to read or write a `.overcut` file; `message` is fit to show the user. */
export class ProjectFileError extends Error {
  constructor(readonly code: ProjectFileErrorCode, message: string) {
    super(message);
    this.name = "ProjectFileError";
  }
}

const FILE_ERROR_CODES: readonly string[] = ["corrupt", "missing_project", "bad_project", "newer_version", "read_only", "limits", "invalid", "encrypted", "not_capcut", "empty"];

/** Turns what a backend threw (a `{code, message}` JSON string, or anything else) into a `ProjectFileError`. */
export function toProjectFileError(thrown: unknown): ProjectFileError {
  if (thrown instanceof ProjectFileError) return thrown;
  const text = typeof thrown === "string" ? thrown : thrown instanceof Error ? thrown.message : String(thrown);
  try {
    const v: unknown = JSON.parse(text);
    if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      if (typeof o.code === "string" && typeof o.message === "string") {
        return new ProjectFileError(FILE_ERROR_CODES.includes(o.code) ? (o.code as ProjectFileErrorCode) : "unknown", o.message);
      }
    }
  } catch {
    /* not JSON: fall through */
  }
  return new ProjectFileError("unknown", text);
}

export function parseOpenedProject(json: string): OpenedProject {
  const v: unknown = JSON.parse(json);
  if (!v || typeof v !== "object") throw new Error("opened project is not an object");
  const o = v as Record<string, unknown>;
  if (!o.project || typeof o.project !== "object" || typeof o.read_only !== "boolean" || typeof o.found_version !== "number" || typeof o.migrated !== "boolean" || !Array.isArray(o.entries)) {
    throw new Error("opened project has the wrong shape");
  }
  return { project: o.project as Project, readOnly: o.read_only, foundVersion: o.found_version, migrated: o.migrated, entries: o.entries.map(String) };
}

/** The animatable numbers of a clip's transform (mirrors `app_model::TransformProp`). */
export type TransformProp =
  | "position_x"
  | "position_y"
  | "scale_x"
  | "scale_y"
  | "rotation"
  | "anchor_x"
  | "anchor_y"
  | "crop_left"
  | "crop_top"
  | "crop_right"
  | "crop_bottom"
  | "opacity";

/**
 * One edit (ADR 0006; mirrors `app_timeline::Op`, kept in sync by `schema/edit-contract.json`, which both sides test against).
 * Ops address things by id; ids they create (`clip` in insert_clip, `new_id` in split) come from the caller: 32 lowercase hex chars.
 * Times are integer ticks.
 */
export type Op =
  | { op: "insert_clip"; track: TrackId; clip: Clip }
  /** `new_link`: the link of the right part of a linked clip (give both pieces of a linked pair the same one); absent = the right part is alone. */
  | { op: "split"; clip: ClipId; at: Time; new_id: ClipId; new_link?: LinkId }
  | { op: "trim_in"; clip: ClipId; start: Time }
  | { op: "trim_out"; clip: ClipId; end: Time }
  | { op: "move"; clip: ClipId; track: TrackId; start: Time }
  /** Link the clip to others sharing `link`, or with `null` let it edit alone (TL-05). */
  | { op: "set_link"; clip: ClipId; link: LinkId | null }
  /** Replace the clip's transform (position, scale, rotation, anchor, crop, flip, opacity, fit). One drag = many of these = one undo step. */
  | { op: "set_clip_transform"; clip: ClipId; transform: ClipTransform }
  /** Replace the clip's volume and fades (round 16). One slider drag = many of these = one undo step. */
  | { op: "set_clip_audio"; clip: ClipId; audio: ClipAudio }
  | { op: "add_effect"; clip: ClipId; at: number; effect: EffectInstance }
  | { op: "remove_effect"; clip: ClipId; effect: EffectId }
  | { op: "move_effect"; clip: ClipId; effect: EffectId; to: number }
  | { op: "set_effect_value"; clip: ClipId; effect: EffectId; value: number; to: Animated }
  | { op: "set_effect_enabled"; clip: ClipId; effect: EffectId; enabled: boolean }
  | { op: "set_effect_lut"; clip: ClipId; effect: EffectId; lut: LutRef | null }
  | { op: "set_clip_blend"; clip: ClipId; blend: BlendMode }
  | { op: "set_clip_ramp"; clip: ClipId; ramp?: SpeedRamp }
  | { op: "add_mask"; clip: ClipId; at: number; mask: Mask }
  | { op: "remove_mask"; clip: ClipId; mask: MaskId }
  | { op: "move_mask"; clip: ClipId; mask: MaskId; to: number }
  | { op: "set_mask"; clip: ClipId; mask: Mask }
  | { op: "set_clip_transition"; clip: ClipId; transition: ClipTransition | null }
  | { op: "set_clip_text"; clip: ClipId; text: TextContent }
  | { op: "set_subtitle_style"; track: TrackId; style: TextContent }
  /** Add a keyframe to one animatable property, or replace the key at the same clip-relative time (M2-004, `docs/features/keyframes.md`). */
  | { op: "set_keyframe"; clip: ClipId; prop: TransformProp; key: Keyframe }
  /** Move the key at `from` to `to` (refused when another key is there) and optionally give it `value`. A drag = many of these = one undo step. */
  | { op: "move_keyframe"; clip: ClipId; prop: TransformProp; from: Time; to: Time; value?: number }
  | { op: "delete_keyframe"; clip: ClipId; prop: TransformProp; t: Time }
  /** Change the easing of the segment leaving the key at `t`. */
  | { op: "set_easing"; clip: ClipId; prop: TransformProp; t: Time; easing: Easing }
  | { op: "delete"; clip: ClipId }
  /** Add a marker or chapter (TL-07, M2-007, `docs/features/markers.md`). The marker's id is the caller's; time >= 0; name 0-120 chars without surrounding spaces; colour `#rrggbb`. */
  | { op: "add_marker"; sequence: SequenceId; marker: Marker }
  /** Move a marker (time >= 0). A drag = many of these under one coalesce key = one undo step. */
  | { op: "move_marker"; marker: MarkerId; time: Time }
  /** Patch a marker; fields left out stay. `colour`: a value sets it, `null` resets it. */
  | { op: "set_marker_props"; marker: MarkerId; name?: string; kind?: MarkerKind; colour?: string | null }
  | { op: "delete_marker"; marker: MarkerId }
  /** Set the in/out range and whether playback loops over it; `range: null` clears it (`looping` must then be false). Needs 0 <= start < end. */
  | { op: "set_range"; sequence: SequenceId; range: TimeRange | null; looping?: boolean }
  /** `speed` left out = unchanged; given, `duration` must read whole source ticks at it (the inverse of `set_clip_speed` uses this). */
  | { op: "set_clip"; clip: ClipId; start: Time; source_in: Time; duration: Time; speed?: Rational }
  /**
   * Set a clip's playback speed, 1/4..4 (anything else is refused, `BadSpeed`). The clip keeps its start and source window, so its length becomes
   * `source length / speed`, rounded down to the whole ticks that speed reads exactly (under a millisecond lost). Without `ripple` the clip must
   * still fit its neighbours (`Overlap`); with it the later clips of the same track shift by the change. One undo step.
   * `links` (H-03): the clip's linked partners on unlocked tracks get the same speed, and the ripple moves every later clip with its linked
   * partners (as `ripple_trim` with `links`), so a soundless clip's speed change never pulls the next picture off its sound.
   */
  | { op: "set_clip_speed"; clip: ClipId; speed: Rational; ripple?: boolean; links?: boolean }
  | { op: "set_media"; media: MediaId; uri: string; hash: string | null }
  | { op: "set_media_tags"; media: MediaId; tags: string[] }
  | { op: "add_media"; media: MediaRef }
  | { op: "remove_media"; media: MediaId }
  | { op: "set_sequence_format"; sequence: SequenceId; frame_rate: Rational; resolution: Resolution }
  /** The project canvas (PM-01). `*_fixed` false = follows the first picture imported ("match first clip"). */
  | { op: "set_canvas"; sequence: SequenceId; frame_rate: Rational; resolution: Resolution; size_fixed: boolean; rate_fixed: boolean }
  | { op: "set_background"; sequence: SequenceId; background: Background }
  /** Add a track at stack position `index` (0 = bottom of the stack = drawn first; `tracks.length` = top). The id is the caller's. */
  | { op: "add_track"; sequence: SequenceId; track: Track; index: number }
  /** Remove a track and its clips (undo restores both). A locked track is refused. */
  | { op: "remove_track"; track: TrackId }
  /** Add a whole sequence at `index` (>= 1; the first stays the edited and exported one): the content of a nested clip (M4 T2-03). Every id new. */
  | { op: "add_sequence"; sequence: Sequence; index: number }
  /** Remove a sequence (refused for the first one and while a nested clip shows it). Undo puts it back whole. */
  | { op: "remove_sequence"; sequence: SequenceId }
  /** Move a track to stack position `index` (in the order after it is lifted out; `tracks.length - 1` = top). */
  | { op: "move_track"; track: TrackId; index: number }
  /** Change track properties; fields left out stay as they are (`TrackProps`). Valid on a locked track. */
  | ({ op: "set_track_props"; track: TrackId } & TrackProps)
  /**
   * Ripple trim (TL-04): move one edge of the clip by `delta` ticks (positive = later) and shift everything that starts at/after its old end by the
   * length change. `in` keeps the start and moves `source_in`. `all_tracks`: also shift the other UNLOCKED tracks (sync); locked tracks never move.
   * An edit that would overlap anything, run past the media or empty the clip is refused whole.
   * `links` (H-01): the clip's linked partners on unlocked tracks get the same trim, and every clip that shifts takes its linked partners
   * along, so a linked picture and sound never drift apart. Absent = the old behaviour (links not read).
   */
  | { op: "ripple_trim"; clip: ClipId; edge: "in" | "out"; delta: Time; all_tracks?: boolean; links?: boolean }
  /** Delete the clip and pull everything after it earlier by its length (`all_tracks`, `links` as in `ripple_trim`: with `links` its partners go too). */
  | { op: "ripple_delete"; clip: ClipId; all_tracks?: boolean; links?: boolean }
  /** Close the empty gap on `track` that contains `at` (also the gap before the first clip). Refused (`NotInGap`) when `at` is on a clip or after the last one. */
  | { op: "close_gap"; track: TrackId; at: Time; all_tracks?: boolean; links?: boolean }
  /** Roll: move the cut between two touching clips of a track (`left` ends where `right` starts) to `to`. Refused (`NotAdjacent`) otherwise.
   *  `links` (H-02): every clip whose start (or end) moves takes its linked partners' start (or end) along, and a clip touching such a partner
   *  gives or takes the difference, so no picture leaves its sound. Absent = the old behaviour. */
  | { op: "roll"; left: ClipId; right: ClipId; to: Time; links?: boolean }
  /** Slip: shift the clip's source window by `delta` SOURCE ticks; position and length stay. */
  | { op: "slip"; clip: ClipId; delta: Time }
  /** Slide: move the clip by `delta` ticks; neighbours that touch it give/take the difference at their adjacent edge.
   *  `links` (H-02): its linked partners slide with it and the neighbours' partners follow their edges (as in `roll`). */
  | { op: "slide"; clip: ClipId; delta: Time; links?: boolean }
  /** Reorder (H-04): on each track of `clips` the selected run jumps over the next `n` clips (`n` < 0: the previous ones); the jumped clips
   *  settle, packed, where the run was. `links`: every clip that moves takes its linked partners along (a listed clip linked to one on the
   *  first clip's track is carried, not hopped), so a jumped picture keeps its sound. Refused whole (`Overlap`, `NotAdjacent`, `OutOfRange`). */
  | { op: "reorder"; clips: ClipId[]; n: number; links?: boolean }
  /** Detach audio (T2-02): the picture and its linked sounds stop being linked (the sound stays a clip of its own, played once). A picture with
   *  no linked sound gets a new sound clip `sound` of the same media and timing on audio track `track` (`NoSound` when not given). */
  | { op: "detach_audio"; clip: ClipId; sound?: ClipId; track?: TrackId }
  /** Attach audio (T2-02): link a picture and a sound of the same media, speed and timing (`NotInSync` otherwise) with the new `link`. */
  | { op: "attach_audio"; picture: ClipId; sound: ClipId; link: LinkId }
  /** Batch (T2-01): several ops as ONE edit and ONE undo step, all or none (the error is the failing step's). May nest. */
  | { op: "batch"; ops: Op[] }
  /** One clip into a group (or out, `null`): the primitive behind `group` / `ungroup`. */
  | { op: "set_group"; clip: ClipId; group: GroupId | null }
  /** Group (T2-01): the clips (two or more, unlocked), their linked partners and the members of their old groups all get `group`. */
  | { op: "group"; clips: ClipId[]; group: GroupId }
  /** Ungroup: every clip sharing a group with one of `clips` leaves it (links stay). */
  | { op: "ungroup"; clips: ClipId[] }
  /** Replace (T2-03): the clip shows `media` from `source_in` (absent = its own) with the same start, length and settings. `links`: its linked
   *  partners showing the same media switch too. Refused whole (`KindMismatch`, `BeyondMedia`). */
  | { op: "replace_media"; clip: ClipId; media: MediaId; source_in?: Time; links?: boolean }
  /** Extend edit (T2-03): move the clip's edge to `to`: a roll when a clip touches that edge, else a trim. `links`: partners follow. */
  | { op: "extend_edit"; clip: ClipId; edge: "in" | "out"; to: Time; links?: boolean }
  /** Overwrite (T2-03): put the clips on their tracks, cutting away what was under them there (a clip sticking out on both sides must be
   *  split first, in the same batch). */
  | { op: "overwrite_edit"; clips: Placed[] }
  /** Insert (T2-03): every clip starts at `at`; later clips on their tracks move later by the longest one, taking linked partners along
   *  (a clip running over `at` there must be split first, in the same batch). */
  | { op: "insert_edit"; at: Time; clips: Placed[] }
  /** Reverse (T2-04): the clip plays backwards (`reverse: true`) or forwards again, keeping its place, length and source range (the stored
   *  window is mirrored: `source_in` becomes negative). `links`: linked partners flip too; a reversed clip is silent. A freeze frame is refused. */
  | { op: "set_clip_reverse"; clip: ClipId; reverse: boolean; links?: boolean };

/** A clip to put on a track (`overwrite_edit`, `insert_edit`). */
export interface Placed { track: TrackId; clip: Clip }

/**
 * A track patch (`set_track_props`): leave a field out to keep it. `height` / `colour`: a value sets it, `null` resets to the default.
 * `name` is 1-64 characters without surrounding spaces; `height` 24-400 (UI px); `colour` is `#rrggbb`.
 * `hidden` takes the track out of the output; `muted` silences / blanks it; `solo` limits output to the soloed tracks of the same kind
 * (video solos never silence audio and vice versa); hide and mute win over solo.
 * `gain_db` is the mixer fader (M3 AU-02, `docs/features/mixer.md`): -60..+12 dB, -60 = silent ("-inf"), 0 = as recorded.
 */
export interface TrackProps {
  name?: string;
  muted?: boolean;
  solo?: boolean;
  locked?: boolean;
  hidden?: boolean;
  height?: number | null;
  colour?: string | null;
  gain_db?: number;
  /** Music ducking (M3 T2-02): a value marks the track as music, `null` makes it plain again. */
  duck?: TrackDuck | null;
  /** The track's sound preset (M3 T2-03): a value sets it, `null` clears it. */
  fx?: AudioFx | null;
}

/** What the engine reports after every edit. Re-read `project()` when `revision` moved. */
export interface EditOutcome {
  revision: number;
  can_undo: boolean;
  can_redo: boolean;
  /** False for an undo/redo that had nothing to do. */
  changed: boolean;
  /** What this edit changed (ADR 0020). Absent when nothing changed or the engine could not express the change as a patch: then re-read `project()`. */
  patch?: EditPatch;
}

export interface Editing {
  /** Opens a project (replacing any open one) with an empty history. Rejects a project that does not validate. */
  open(project: Project): Promise<void>;
  /**
   * Applies one op, or an array of ops as one atomic undo step. Rejects (and changes nothing) if any op is invalid.
   * Consecutive calls with the same `coalesce` number share one undo step (a drag = one Ctrl+Z).
   */
  apply(ops: Op | Op[], coalesce?: number): Promise<EditOutcome>;
  undo(): Promise<EditOutcome>;
  redo(): Promise<EditOutcome>;
  /** Keeps at most `limit` undo steps (0 = unlimited), dropping the oldest now; resolves to how many were dropped. The document, journal and redo are untouched. Set after `open`/`recover` (memory policy). */
  setUndoLimit(limit: number): Promise<number>;
  /** The current project document. */
  project(): Promise<Project>;
  /** Every applied op as JSON Lines (the raw op journal; autosave uses `takeLog`). */
  journal(): Promise<string>;
  /**
   * What is visible and audible in a sequence at `ticks` (integer ticks, ADR 0010), plus an audio window of `audioSamples`
   * samples starting there (0 = video only). See docs/features/evaluate.md.
   */
  evaluate(sequence: string, ticks: number, audioSamples?: number): Promise<FrameDescription>;
  /**
   * Snap a time (or a dragged span) to the sequence's clip edges, the playhead and markers (TL-03, `docs/features/snapping.md`). Tolerance in ticks, inclusive.
   * Cheap (a linear pass in the engine); call it per pointer move. Priority on ties: playhead, marker, clip edge.
   */
  snap(sequence: string, query: SnapQuery): Promise<SnapResult>;
  /**
   * The commit records (edits, undos, redos) produced since the last call, as JSON Lines; empty when nothing changed.
   * Autosave appends them to durable storage after every edit (`docs/features/persistence.md`).
   */
  takeLog(): Promise<string>;
  /** `{"seq","project"}` JSON: a full snapshot of the current state for the periodic checkpoint. */
  checkpoint(): Promise<string>;
  /**
   * Replaces the open editor with one rebuilt after a crash: `base` is the project as the session began, `log` the commit log
   * (a torn tail is dropped), `checkpoint` an optional `checkpoint()` string. Undo reaches back to the start of the session.
   * Rejects when neither the base nor the checkpoint is usable.
   */
  recover(base: Project | null, checkpoint: string | null, log: string): Promise<Recovery>;
}

export interface Transform {
  center: [number, number];
  scale: [number, number];
  rotation: number;
}

export interface VideoLayer {
  track: string;
  clip: string;
  media: string;
  /** Source time in ticks (floor to the media's own frame grid). */
  source_time: number;
  transform: Transform;
  /** The clip's own placement at this frame (units as `ClipTransform`; scale 1 = the size `fit` gives; crop = left, top, right, bottom). */
  props: TransformValues;
  /** 0..=1, the clip's opacity at this frame. */
  opacity: number;
  /** M4 T1-07: how the layer combines with the ones below it. Absent = normal. */
  blend?: BlendMode;
  /** T2-04: the clip plays backwards / is a freeze frame (decode hints; `source_time` is already the picture to show). Absent = false. */
  reverse?: boolean;
  freeze?: boolean;
  /** T3-02: the sequence's image background, not a clip (always the bottom layer; `clip`/`track` carry the media id). Absent = false. */
  backdrop?: boolean;
  /** A text clip (M3 T1-03): `media` is the nil id and the picture is the clip's `text`, read from the project by `clip` and drawn by `app-text`. */
  text?: boolean;
  /** A text clip's own clock (M3 T1-06 karaoke, T2-01 animations): ticks since its start and its length. Absent (0) on other layers. */
  local?: number;
  length?: number;
  /** Effects and transition at this frame (M4 T1-01), moved here from `FrameDescription.fx` by `attachFx`. Absent on a plain layer. */
  fx?: LayerFxData;
  /** M4 T2-03: an adjustment layer: no picture of its own (`media` is the nil id); its effects run on everything below it at its `depth`. */
  adjust?: boolean;
  /** M4 T2-03: a nested clip's picture: the layers just before it with a greater `depth` composited on their own, placed like a clip. */
  nest?: boolean;
  /** M4 T2-03: how many nested clips the layer is inside. Absent = 0. */
  depth?: number;
}

/** What `evaluate` says a layer carries besides its picture: enabled effects in order (flat values in UI units, keyframes evaluated) and the running transition. */
export interface LayerFxData {
  /** Clip-local seconds (`oc_frame.time`). */
  time: number;
  effects?: { effect: string; values: number[]; /** The LUT library key (T1-08). */ lut?: string }[];
  transition?: { effect: string; progress: number; values: number[] };
}

export interface TransformValues {
  position: [number, number];
  scale: [number, number];
  /** Degrees clockwise. */
  rotation: number;
  anchor: [number, number];
  crop: [number, number, number, number];
  opacity: number;
  flip: [boolean, boolean];
  fit: Fit;
}

export interface AudioSegment {
  track: string;
  clip: string;
  media: string;
  /** First sample of the segment, relative to the window start. */
  out_start: number;
  len: number;
  /** Source time in ticks of the segment's first sample. */
  source_start: number;
  speed: { num: number; den: number };
  /** The clip's volume (linear, 0..2). The fades come on top: `segmentGain`. */
  gain: number;
  /** Fade in / out of the whole clip in samples (already shortened to fit) and the clip's length in samples. */
  fade_in: number;
  fade_out: number;
  clip_len: number;
  /** The clip's first source tick and the source ticks it reads in all: the window the pitch-keeping stretch turns into the clip's length. */
  clip_source_in: number;
  clip_source_len: number;
  /** Samples from the clip's first sample to this segment's first sample (an index into the stretched clip). */
  clip_offset: number;
  /** Noise reduction `0..=1` (M3 T1-08): the mixers play the clip's whole source window cleaned (`ClipStretchCache`). Absent = 0 (off). */
  denoise?: number;
  /** A music track's duck (M3 T2-02): linear gain at full depth; absent = 1 (no ducking). The depth per sample comes from `FrameDescription.duck`. */
  duck?: number;
  /** The duck's attack and release in samples; absent = 0. */
  duck_attack?: number;
  duck_release?: number;
  /** The clip's own sound preset and its track's (M3 T2-03): the mixers play the clip's source window run through both (`ClipStretchCache`). */
  fx?: AudioFx;
  track_fx?: AudioFx;
  /** The clip's voice effect (M3 T3-04): after the presets, before the stretch (`ClipStretchCache`). */
  voice?: VoiceFx;
  /** The clip's speed ramp (M5 CI-03) and its timeline length in ticks: the clip's source window is stretched along the picture's time map. */
  ramp?: SpeedRamp;
  clip_duration?: number;
}

/** Where the voice plays in the window (window-relative samples `[start, end)`, sorted, never overlapping): what music tracks duck under. */
export interface DuckSpan {
  start: number;
  end: number;
}

export interface FrameDescription {
  time: number;
  frame: number;
  video_time: number;
  sample: number;
  audio_samples: number;
  /** Bottom to top; empty = black. */
  layers: VideoLayer[];
  /** Effects and transitions of the layers that have them (M4 T1-01): `layer` indexes `layers`. Absent when none. */
  fx?: (LayerFxData & { layer: number })[];
  /** Samples not covered are silence. */
  audio: AudioSegment[];
  /** Voice spans for the music tracks' ducking (M3 T2-02); absent when the window holds no ducking segment. */
  duck?: DuckSpan[];
  /** What is drawn behind `layers` (TL-19). Absent = black. */
  background?: Background;
}

/** Input of `Editing.snap`. All times are integer ticks. */
export interface SnapQuery {
  /** The time to snap, or the START of the dragged span when `span` is given. */
  t: number;
  tolerance: number;
  playhead?: number | null;
  /** Clips that are being dragged: their own edges are not targets. */
  exclude?: ClipId[];
  markers?: number[];
  /** Length of the dragged span: either its start or its end snaps, whichever moves less. */
  span?: number | null;
}

/** `time` is where `t` ends up (the new start for a span), `delta = time - t`, `hit` the target snapped to (`null` = none in range). */
export interface SnapResult {
  time: number;
  delta: number;
  hit: { time: number; kind: "playhead" | "marker" | "beat" | "clip_edge" } | null;
}

/** What `Editing.recover` did. Mirrors `app_timeline::Recovery`. */
export interface Recovery {
  /** Log records applied. */
  replayed: number;
  /** Non-empty log lines that could not be applied (torn tail, corruption). */
  dropped: number;
  /** False when a checkpoint stood in for a base that could not be replayed: undo then reaches back to the checkpoint only. */
  fullHistory: boolean;
  /** The valid prefix of the log, to write back so the next crash recovers from a clean file. */
  validLog: string;
}

export const EXPECTED_ABI = 19;

export function parseEngineInfo(json: string): EngineInfo {
  const v: unknown = JSON.parse(json);
  if (!v || typeof v !== "object") throw new Error("engine info is not an object");
  const o = v as Record<string, unknown>;
  if (typeof o.name !== "string" || typeof o.version !== "string" || typeof o.abi !== "number") throw new Error("engine info has the wrong shape");
  if (o.abi !== EXPECTED_ABI) throw new Error(`engine ABI ${o.abi} does not match the UI (${EXPECTED_ABI}): rebuild the engine`);
  return { name: o.name, version: o.version, abi: o.abi };
}

export function parseRecovery(json: string): Recovery {
  const o = JSON.parse(json) as Record<string, unknown>;
  if (typeof o.replayed !== "number" || typeof o.dropped !== "number" || typeof o.full_history !== "boolean" || typeof o.valid_log !== "string") {
    throw new Error("recovery report has the wrong shape");
  }
  return { replayed: o.replayed, dropped: o.dropped, fullHistory: o.full_history, validLog: o.valid_log };
}
