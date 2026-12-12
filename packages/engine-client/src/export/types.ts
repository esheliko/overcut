import type { Project } from "../model.generated";
import type { ExportChapter } from "./chapters";
import type { LoudnessReport, LoudnessSettings } from "./loudness";

/** Container choices. `auto` picks the best the browser can encode (docs/features/export.md, presets). */
export type ExportContainer = "auto" | "mp4" | "webm";
export type ExportVideoCodec = "auto" | "h264" | "vp9" | "av1";
export type ExportAudioCodec = "auto" | "aac" | "opus";

/** What to export. Everything but `sequence` has a sensible default. The export dialog (M1-035) builds this from a preset. */
export interface ExportSettings {
  /** Sequence id in the open project. The project is snapshotted when `start` is called: later edits do not change a running export. */
  sequence: string;
  container?: ExportContainer;
  videoCodec?: ExportVideoCodec;
  audioCodec?: ExportAudioCodec;
  /** Output size in pixels (default: the sequence resolution). Rounded down to even numbers (4:2:0 video). */
  width?: number;
  height?: number;
  /** Output frame rate (default: the sequence's). Frames are evaluated from the project at this rate; the export dialog offers only rates at or below the project's. */
  frameRate?: { num: number; den: number };
  /** Bits per second. Defaults scale with pixels and frame rate. */
  videoBitrate?: number;
  audioBitrate?: number;
  /** Seconds between keyframes (default 2). */
  keyframeIntervalSeconds?: number;
  hardware?: "no-preference" | "prefer-hardware" | "prefer-software";
  /**
   * Creation time written into the file, in ms since the Unix epoch (default: now). Pin it for a reproducible file: with the same project,
   * settings and a deterministic encoder (software VP9), two exports are byte-identical.
   */
  creationTime?: number;
  /** How the composited frame reaches the encoder: from a GPU readback (default) or straight from the canvas. For measuring and tests; both give the same pixels. */
  capture?: "readback" | "canvas";
  /** The picture while exporting (`ExportJob.onPicture`, T2-06); default on. `false` skips it (for measuring its cost). */
  picture?: boolean;
  /**
   * The files behind the project's media, by media id (`File`s the user picked; cloned to the worker without copying their bytes).
   * Media without an entry here is looked up in the registered resolvers, then fails with `media_unavailable`.
   */
  sources?: Record<string, Blob>;
  /**
   * Transparent background (M4 T2-06, EX-06): the picture keeps an alpha channel. The project background is ignored (nothing is drawn behind the
   * layers), the compositor writes straight alpha and the video is VP9 with alpha in WebM (`alpha: "keep"`). Web only; a browser whose VP9 encoder
   * cannot keep alpha fails with `unsupported` and a plain message, never an opaque file. Not stored (no pause, no resume after a reload), like
   * pictures. Ignored for `audioOnly` and `image` exports.
   */
  transparent?: boolean;
  /** Sequence frames to export, `[startFrame, endFrame)`. Default: the whole sequence (to the end of its last clip). */
  range?: { startFrame: number; endFrame: number };
  /**
   * Loudness normalization (T1-09, `docs/features/loudness.md`): measure the mix first (EBU R128) and bring it to `target` LUFS integrated; the
   * master limiter keeps the true peak at or under -1 dBTP. Absent = the mix as made. Stored with the export settings, never in the project.
   */
  loudness?: LoudnessSettings;
  /** The master limiter on the exported mix (T1-07): on unless `false` (then the mix is hard-clipped at full scale, as before M3). */
  limiter?: boolean;
  /**
   * Compatibility level (0 = the normal preset). The host raises it by itself when a worker crashes or an encoder fails, then starts over with
   * more conservative encoder settings: 1 = Main profile H.264, constant bitrate, realtime latency; 2 = Baseline H.264, software encoder;
   * 3 = no H.264 (VP9 + Opus in WebM). See `presets.ts`. Level 1 and up also composite on WebGL2, never WebGPU. Normally left unset.
   */
  safeLevel?: 0 | 1 | 2 | 3;
  /**
   * Export pictures instead of a video (M2-032, `docs/features/export.md` "Image formats"): an animated GIF / WebP / APNG of `range`, one still
   * frame (`range.startFrame`), or every frame of `range` as numbered files in a ZIP. No sound; `container`, codecs, bitrates and `safeLevel` are
   * ignored. Image jobs are not stored (no pause, no resume after a reload).
   */
  image?: ImageExportSettings;
  /**
   * Export only the sound (T2-07, `docs/features/export.md` "Audio only"): the same mix, presets, noise reduction, limiter and loudness
   * normalization as a video export, written as an audio file. `container`, the video settings, `safeLevel` and `image` are ignored;
   * `audioBitrate` applies to Opus and AAC. Audio-only jobs are not stored (no pause, no resume after a reload).
   */
  audioOnly?: AudioOnlySettings;
}

/** The audio file formats (`audio-export.ts`). WAV and FLAC are written by our own code (16-bit), Opus and AAC by the platform's encoder. No MP3: ADR 0004. */
export type AudioExportFormat = "wav" | "flac" | "opus" | "aac";

export interface AudioOnlySettings {
  format: AudioExportFormat;
}

/** What `ExportSettings.image` makes. */
export type ImageExportKind = "gif" | "webp" | "apng" | "still" | "sequence";
/** The file type of a still, or of every file in an image sequence. */
export type StillFormat = "png" | "jpeg" | "webp";

export interface ImageExportSettings {
  kind: ImageExportKind;
  /** `still` and `sequence` only (default `png`). JPEG and WebP use the browser's own encoder. */
  format?: StillFormat;
  /** 0..1 for JPEG and WebP (default 0.92 for stills, 0.8 for animated WebP). */
  quality?: number;
  /** Times an animation plays; 0 (default) = forever. */
  loops?: number;
  /** GIF error diffusion (default on): smoother gradients, slightly bigger files. */
  dither?: boolean;
}

/** Emitted at least four times a second while a job runs, and once when the last frame is encoded. */
export interface ExportProgress {
  framesDone: number;
  totalFrames: number;
  /** 0..1 */
  fraction: number;
  elapsedMs: number;
  /** Milliseconds left, from the recent encode rate; null until there is enough data (about one second). */
  etaMs: number | null;
  /** Encode speed in output frames per second (recent). */
  fps: number;
  /** `finalizing` once the last frame is in: flushing the encoders and writing the index. */
  /** `measuring` first when loudness normalization is on (T1-09): the mix is measured before any frame is encoded (`measured` = 0..1). */
  phase: "measuring" | "encoding" | "finalizing";
  measured?: number;
  /** A resumed export (ADR 0018): the frames kept from before the reload; the first progress already says `framesDone` = this. */
  resumedFrom?: number;
}

export type ExportErrorCode =
  | "cancelled"
  | "invalid_settings"
  | "empty_sequence"
  | "unsupported"
  | "media_unavailable"
  | "media_failed"
  | "encode_failed"
  | "storage_failed"
  | "not_yet"
  /** `ExportJob.pause()` stopped it at a segment end: the job is stored and `Engine.export.resume(id)` continues it (T1-06). */
  | "paused";

/** What was known when an export attempt failed: enough for a device report to show the cause (diagnostics, M2 W7). All fields best effort. */
export interface ExportFailureDetail {
  /** Last step the worker announced: `loading-engine`, `preset`, `media`, `renderer`, `file`, `encoders`, `encoding`, `finishing`, or `starting` / `none` when it never spoke. */
  stage?: string;
  /** Frames encoded when it failed. */
  frames?: number;
  /** Compatibility level of the attempt (`ExportSettings.safeLevel`). */
  level?: number;
  name?: string;
  message?: string;
  stack?: string;
  /** The clip (file name) whose read or decode failed, and where in it: `video frame 812 (source 13.533 s)` / `audio samples 650240..652288 (48000 Hz)` / `bytes 1048576..2097152 of 3221225472`. */
  clip?: string;
  at?: string;
  /** From the worker's error event (`ErrorEvent.filename/lineno/colno`). */
  filename?: string;
  lineno?: number;
  colno?: number;
  /** The encoder configs of the attempt, e.g. `avc1.640028 1920x1080 4000000bps variable hw:no-preference`. */
  video?: string;
  audio?: string;
  /** Earlier attempts of the same export (each failed), oldest first. */
  attempts?: ExportFailureDetail[];
}

/** Every way an export fails. `message` is fit to show the user; `code` is stable. */
export class ExportError extends Error {
  constructor(readonly code: ExportErrorCode, message: string, readonly detail?: ExportFailureDetail) {
    super(message);
    this.name = "ExportError";
  }
}

/** What the finished file is and how it was made. */
export interface ExportStats {
  frames: number;
  durationSeconds: number;
  fileBytes: number;
  encodeMs: number;
  /** Seconds of video produced per second of work (>= 1 means faster than realtime). */
  speedVsRealtime: number;
  /** Most frames ever waiting inside the video encoder (back-pressure holds it at a handful, so memory stays flat whatever the length). */
  peakEncodeQueue: number;
  /** Codec strings actually used, e.g. "avc1.640028 + mp4a.40.2". */
  codecs: string;
  /** Where the time went, ms summed over the run: `evaluate`, `render`, `decode` and `composite` (parts of `render`), `encode`, `audio`, `wait` (waiting for the encoder). Whatever dominates is what to speed up. */
  timingMs?: Record<string, number>;
  /** Loudness normalization's measure and gain, when it was on. */
  loudness?: LoudnessReport;
  /** How frames reached the encoder: `canvas` (VideoFrame of the compositor's canvas, no readback) or `readback`. */
  capture?: string;
  /** Compatibility level that finally worked (0 = the normal preset; see `ExportSettings.safeLevel`). */
  safeLevel?: number;
  /** Attempts that failed before this one worked (empty or absent when the first one did). */
  failedAttempts?: ExportFailureDetail[];
  /** Frame the job continued from after a reload or a killed tab (absent when it ran in one go). ADR 0018. */
  resumedFrom?: number;
  /** Frames this run encoded (`frames - resumedFrom` after a resume). */
  encodedFrames?: number;
}

export interface ExportResult {
  /** `video/mp4` or `video/webm` with codecs; for image exports `image/gif`, `image/webp`, `image/apng`, `image/png`, `image/jpeg` or `application/zip`. */
  mime: string;
  fileName: string;
  fileBytes: number;
  stats: ExportStats;
  /** Anything the user should know, e.g. "MP4 with Opus audio has limited player support". */
  warnings: string[];
  /** The chapter marks written into a video (M3 T2-06, `exportChapters`), for the done card's "Save chapters". Absent or empty: none. */
  chapters?: ExportChapter[];
  /** The finished file, read lazily from storage (an OPFS file): hand it to a download link, `navigator.share`, or `File.stream()`. */
  file(): Promise<File>;
  /** Frees the storage. Call after the file has been saved or shared. */
  remove(): Promise<void>;
}

export interface ExportJob {
  readonly id: string;
  /** Listens for progress. Returns the unsubscribe function. */
  onProgress(listener: (p: ExportProgress) => void): () => void;
  /** Stops the job and deletes any partial file. `result` then rejects with `ExportError` code `cancelled`. */
  cancel(): void;
  /**
   * Stops the job at the end of the segment being encoded and keeps it stored (T1-06): `result` rejects with `ExportError` code `paused`, and
   * `Engine.export.resume(id, sources)` continues it. Absent where jobs are not stored (the desktop encoder).
   */
  pause?(): void;
  /**
   * The person is using the app (scrubbing, tapping, typing): for the next `ms` the export leaves a gap after every frame so the device's CPU and GPU
   * serve the UI first (R-04, audit PHONE-8). Optional: backends without a worker loop ignore it.
   */
  yieldTo?(ms: number): void;
  /**
   * The picture while exporting (T2-06): about every 2 s (W5-1), a small copy (`EXPORT_PICTURE_WIDTH` wide) of the frame being exported. The
   * listener owns the bitmap (close it when replaced); with no listener it is closed at once. Optional: backends without one show no picture.
   */
  onPicture?(listener: (bitmap: ImageBitmap) => void): () => void;
  /** Resolves when the file is complete; rejects with `ExportError`. */
  readonly result: Promise<ExportResult>;
}

/** Width of the picture `ExportJob.onPicture` gives (height follows the output's shape). */
export const EXPORT_PICTURE_WIDTH = 320;

/** A stored export (ADR 0018) that a reload or a closed tab interrupted, or that finished but was not saved yet. */
export interface ResumableExport {
  id: string;
  label?: string;
  createdAt: number;
  /** Frames already safe on storage, of `totalFrames`. */
  safeFrames: number;
  totalFrames: number;
  /** True when the file is complete (only saving is left). */
  done: boolean;
  /** Media ids whose files the resume needs (`ExportApi.resume`'s `sources`). */
  media: string[];
}

export interface ExportApi {
  /**
   * Starts exporting the sequence of the open project. Runs in a Worker; the UI thread only receives progress.
   * Rejects with `ExportError` when the settings are invalid or the platform cannot export yet (Tauri: `not_yet`).
   * `opts.label` names the job in the resume prompt. `opts.project`: a snapshot the caller took earlier (a queued export keeps the project as it
   * was when Export was pressed, so editing meanwhile does not change it); default: the open project, snapshotted now.
   */
  start(settings: ExportSettings, opts?: { label?: string; project?: Project }): Promise<ExportJob>;
  /** Exports a reload or a closed tab interrupted (ADR 0018), newest first. Empty where jobs are not persisted. */
  resumable(): Promise<ResumableExport[]>;
  /** Continues a stored export from its last safe segment, with the same project snapshot and settings. `sources`: the files of `media`. */
  resume(id: string, sources: Record<string, Blob>): Promise<ExportJob>;
  /** Deletes a stored export and its partial or finished file. */
  discard(id: string): Promise<void>;
}

/** Message protocol between the host (`job.ts`) and the export worker (`worker.ts`). */
export type ToWorker =
  /** `resume`: continue the stored job `jobId` from its last safe segment (ADR 0018). */
  | { type: "start"; jobId: string; project: Project; settings: ExportSettings; resume?: boolean; label?: string }
  | { type: "cancel"; jobId: string }
  /** Stop at the next segment end and keep the job stored (T1-06). */
  | { type: "pause"; jobId: string }
  /** The person is interacting: leave room for the UI for `ms` (R-04). */
  | { type: "yield"; jobId: string; ms: number };

export type FromWorker =
  | { type: "progress"; jobId: string; progress: ExportProgress }
  /** The frame being exported, small (T2-06), about every 2 s; transferred. */
  | { type: "picture"; jobId: string; bitmap: ImageBitmap }
  | { type: "done"; jobId: string; mime: string; path: string; fileName: string; fileBytes: number; stats: ExportStats; warnings: string[] }
  /** The step the worker is on now (`ExportFailureDetail.stage`): the host keeps the last one to say where a crash happened. */
  | { type: "stage"; jobId: string; stage: string; video?: string; audio?: string }
  | { type: "error"; jobId: string; code: ExportErrorCode; message: string; detail?: ExportFailureDetail };
