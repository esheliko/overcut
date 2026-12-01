import type { Project } from "../model.generated";
import type { ExportPlan } from "./plan";
import type { ExportSettings } from "./types";

/**
 * Export resume (ADR 0018). A job writes its encoded video in segments: a fixed number of frames that starts on a keyframe, encoded by a fresh
 * encoder, appended to a chunk log. When a segment's last chunk is on storage the job record moves its `safeFrames` forward. A killed tab resumes at
 * `safeFrames` with the log cut back to `videoBytes`, so at most one segment of work is lost. Audio is one pass after the picture (cheap; redone
 * when the tab died during it), then the file is muxed from the two logs. An uninterrupted run takes exactly the same path, so a resumed file is
 * the same file (byte-identical with a deterministic encoder, frame-equal with any).
 */

/** Seconds of video per segment (rounded up to whole keyframe intervals): the most work a killed tab can lose. */
export const SEGMENT_SECONDS = 4;

export const RECORD_VERSION = 1;

/** The per-file facts of a source, so a resume can tell the same file from another one with the same media id. */
export interface SourceFingerprint {
  name: string;
  size: number;
  lastModified: number;
  /**
   * Hash of the file's first and last `SAMPLE_BYTES` (`sampleSources`). When both sides have it, it decides together with the size and the modified
   * time is ignored: after a reload the app hands over its kept copy of the picked file (M2.1 R-01), same bytes, but its own modified time (W1-2).
   */
  sample?: string;
}

/** Bytes read from each end of a source to tell the same file from another one (cheap: two small reads, whatever the file size). */
export const SAMPLE_BYTES = 64 * 1024;

/** FNV-1a 64 over bytes, as 16 hex digits. */
function hashBytes(parts: Uint8Array[]): string {
  let h = 0xcbf29ce484222325n;
  const p = 0x100000001b3n;
  for (const u of parts) for (let i = 0; i < u.length; i++) h = ((h ^ BigInt(u[i]!)) * p) & 0xffffffffffffffffn;
  return h.toString(16).padStart(16, "0");
}

/** `SourceFingerprint.sample` of every source (two reads of `SAMPLE_BYTES` each); a source that cannot be read gets none. */
export async function sampleSources(sources: Record<string, Blob> | undefined): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [id, b] of Object.entries(sources ?? {})) {
    try {
      const head = new Uint8Array(await b.slice(0, Math.min(b.size, SAMPLE_BYTES)).arrayBuffer());
      const tail = b.size > SAMPLE_BYTES ? new Uint8Array(await b.slice(Math.max(SAMPLE_BYTES, b.size - SAMPLE_BYTES)).arrayBuffer()) : new Uint8Array(0);
      out[id] = hashBytes([head, tail]);
    } catch { /* unreadable now: the size and modified time decide */ }
  }
  return out;
}

/** A track's decoder config as the muxer needs it (`EncodedVideoChunkMetadata.decoderConfig`), with the description as base64. */
export interface StoredDecoderConfig {
  codec: string;
  description?: string;
  codedWidth?: number;
  codedHeight?: number;
  sampleRate?: number;
  numberOfChannels?: number;
  colorSpace?: VideoColorSpaceInit;
}

/** What is persisted for one export: enough to start it again from its last safe segment after the tab was closed. */
export interface ExportJobRecord {
  v: number;
  /** The attempt id (`ExportJob.id`, plus `-lN` for a compatibility retry): the job's folder and output file name. */
  id: string;
  /** Written every time the record is; the reader keeps the highest (two slots, so a torn write never loses the record). */
  seq: number;
  createdAt: number;
  updatedAt: number;
  /** Shown in the resume prompt. */
  label?: string;
  /** Hash of the snapshotted project (the snapshot itself is stored beside the record). */
  projectHash: string;
  /** The settings, without the files, with `creationTime` pinned at the first start so a resumed file carries the same date. */
  settings: Omit<ExportSettings, "sources">;
  sources: Record<string, SourceFingerprint>;
  /** Frames to encode and frames per segment (a multiple of the keyframe interval). */
  totalFrames: number;
  segmentFrames: number;
  /** Frames whose encoded chunks are all in the video log, up to `videoBytes`: where a resume starts. Always a segment boundary. */
  safeFrames: number;
  /** Set when a pause ended a segment early (W3-2): that frame is a valid resume point although it is not a multiple of `segmentFrames`. */
  pausedAt?: number;
  videoBytes: number;
  /** The codec strings of the encoders that wrote the log (a resume must use the same ones). */
  codecs: string;
  video?: StoredDecoderConfig;
  state: "running" | "done";
  /** Set once the file is complete. */
  output?: { path: string; fileName: string; mime: string; fileBytes: number; warnings: string[]; stats: unknown };
}

/** Frames per segment: `SEGMENT_SECONDS` rounded up to whole keyframe intervals, so every segment starts with a keyframe. */
export function segmentFramesOf(plan: Pick<ExportPlan, "fpsNum" | "fpsDen" | "keyframeEvery">, seconds = SEGMENT_SECONDS): number {
  const want = Math.max(1, Math.round((seconds * plan.fpsNum) / plan.fpsDen));
  return Math.max(1, Math.ceil(want / plan.keyframeEvery)) * plan.keyframeEvery;
}

/** Segment boundaries `[start, end)` of an export of `total` frames. */
export function segmentsOf(total: number, segmentFrames: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let s = 0; s < total; s += segmentFrames) out.push([s, Math.min(total, s + segmentFrames)]);
  return out;
}

/** True when frame `i` ends a segment (its chunks are then flushed and the record moves forward). */
export const isSegmentEnd = (i: number, total: number, segmentFrames: number): boolean => i + 1 === total || (i + 1) % segmentFrames === 0;

/** FNV-1a 64 over the UTF-16 code units, as 16 hex digits: the project snapshot's identity (not security). */
export function hashText(s: string): string {
  let h = 0xcbf29ce484222325n;
  const p = 0x100000001b3n;
  for (let i = 0; i < s.length; i++) h = ((h ^ BigInt(s.charCodeAt(i))) * p) & 0xffffffffffffffffn;
  return h.toString(16).padStart(16, "0");
}

export const fingerprintOf = (b: Blob): SourceFingerprint => ({ name: (b as File).name ?? "", size: b.size, lastModified: (b as File).lastModified ?? 0 });

/** A fresh record for a job about to start. */
export function newRecord(id: string, project: Project, settings: ExportSettings, plan: ExportPlan, codecs: string, now: number, label?: string, samples: Record<string, string> = {}): ExportJobRecord {
  const { sources, ...rest } = settings;
  return {
    v: RECORD_VERSION,
    id,
    seq: 0,
    createdAt: now,
    updatedAt: now,
    label,
    projectHash: hashText(JSON.stringify(project)),
    settings: { ...rest, creationTime: rest.creationTime ?? now },
    sources: Object.fromEntries(Object.entries(sources ?? {}).map(([k, b]) => [k, samples[k] ? { ...fingerprintOf(b), sample: samples[k] } : fingerprintOf(b)])),
    totalFrames: plan.totalFrames,
    segmentFrames: segmentFramesOf(plan),
    safeFrames: 0,
    videoBytes: 0,
    codecs,
    state: "running",
  };
}

/** Why a record cannot be resumed as it is (it then starts over from frame 0), or null when it can. */
export function resumeProblem(rec: ExportJobRecord, project: Project, plan: ExportPlan, codecs: string, sources: Record<string, Blob> | undefined, samples: Record<string, string> = {}): string | null {
  if (rec.v !== RECORD_VERSION) return "the saved export is from another version of the app";
  if (rec.projectHash !== hashText(JSON.stringify(project))) return "the project snapshot changed";
  if (rec.totalFrames !== plan.totalFrames || rec.segmentFrames !== segmentFramesOf(plan)) return "the export length changed";
  if (rec.codecs !== codecs) return `the encoder changed (${rec.codecs} -> ${codecs})`;
  if (rec.safeFrames > rec.totalFrames || (rec.safeFrames % rec.segmentFrames !== 0 && rec.safeFrames !== rec.totalFrames && rec.safeFrames !== rec.pausedAt)) return "the saved point is not a segment boundary";
  for (const [id, fp] of Object.entries(rec.sources)) {
    const b = sources?.[id];
    if (!b) return `a clip's file is missing (${fp.name})`;
    const now = fingerprintOf(b);
    if (now.size !== fp.size) return `a clip's file changed (${fp.name})`;
    // Same bytes at both ends and the same size: the same file, whatever its modified time (the kept copy of a picked file has its own).
    if (fp.sample && samples[id]) {
      if (fp.sample !== samples[id]) return `a clip's file changed (${fp.name})`;
    } else if (fp.lastModified && now.lastModified && now.lastModified !== fp.lastModified) return `a clip's file changed (${fp.name})`;
  }
  return null;
}

/** Picks the newest readable record of the two slots (a write torn by a killed tab leaves the other one intact). */
export function pickRecord(slots: Array<string | null | undefined>): ExportJobRecord | null {
  let best: ExportJobRecord | null = null;
  for (const s of slots) {
    if (!s) continue;
    try {
      const r = JSON.parse(s) as ExportJobRecord;
      if (r && typeof r.seq === "number" && typeof r.id === "string" && (!best || r.seq > best.seq)) best = r;
    } catch { /* torn */ }
  }
  return best;
}

/** The slot the next write goes to (never the one holding the newest record). */
export const slotFor = (seq: number): 0 | 1 => (seq % 2) as 0 | 1;

// ---- the chunk log: [kind u8][key u8][pad u16][timestamp f64 µs][duration f64 µs][bytes u32] + data ----

export const LOG_HEADER = 28;

export interface LogEntry {
  key: boolean;
  /** Microseconds. */
  timestamp: number;
  duration: number;
  data: Uint8Array;
}

export function encodeEntry(e: LogEntry): Uint8Array {
  const out = new Uint8Array(LOG_HEADER + e.data.byteLength);
  const v = new DataView(out.buffer);
  v.setUint8(0, 1);
  v.setUint8(1, e.key ? 1 : 0);
  v.setFloat64(4, e.timestamp, true);
  v.setFloat64(12, e.duration, true);
  v.setUint32(20, e.data.byteLength, true);
  out.set(e.data, LOG_HEADER);
  return out;
}

/** Reads one entry at `at` from a log held in `read(at, len)`; null at the end or at a torn tail. */
export function decodeHeader(head: Uint8Array): { key: boolean; timestamp: number; duration: number; bytes: number } | null {
  if (head.byteLength < LOG_HEADER) return null;
  const v = new DataView(head.buffer, head.byteOffset, head.byteLength);
  if (v.getUint8(0) !== 1) return null;
  return { key: v.getUint8(1) === 1, timestamp: v.getFloat64(4, true), duration: v.getFloat64(12, true), bytes: v.getUint32(20, true) };
}

export const toBase64 = (b: ArrayBuffer | ArrayBufferView): string => {
  const u = b instanceof ArrayBuffer ? new Uint8Array(b) : new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
  let s = "";
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
};
export const fromBase64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Two decoder configs describe the same stream (a fresh encoder for the next segment must produce the same parameter sets, or the file would break). */
export const sameConfig = (a: StoredDecoderConfig | undefined, b: StoredDecoderConfig | undefined): boolean =>
  !a || !b || (a.codec === b.codec && (a.description ?? "") === (b.description ?? "") && a.codedWidth === b.codedWidth && a.codedHeight === b.codedHeight);
