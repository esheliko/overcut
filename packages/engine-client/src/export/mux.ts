import { EncodedAudioPacketSource, EncodedPacket, EncodedVideoPacketSource, Mp4OutputFormat, OggOutputFormat, Output, StreamTarget, WebMOutputFormat, type StreamTargetChunk } from "mediabunny";
import { chplPayload, matroskaChapters, type ExportChapter } from "./chapters";
import type { AudioCodecName, VideoCodecName } from "./presets";

/**
 * The narrow door to the container writer (ADR 0004: swappable). Today it is Mediabunny (MPL-2.0, the maintained successor of mp4-muxer and
 * webm-muxer, which are deprecated in its favour). Everything the rest of the export code knows about muxing is this interface.
 */
export interface Muxer {
  /** Chunks must arrive in decode order per track. The promise resolves when the muxer (and storage behind it) can take more. */
  addVideo(chunk: EncodedVideoChunk, meta?: EncodedVideoChunkMetadata, alpha?: Uint8Array): Promise<void>;
  addAudio(chunk: EncodedAudioChunk, meta?: EncodedAudioChunkMetadata): Promise<void>;
  /** Writes the index and the last bytes. The target stream is closed. */
  finalize(): Promise<void>;
  /** Stops without writing the index. */
  cancel(): Promise<void>;
  mime(): Promise<string>;
}

export interface MuxerOptions {
  container: "mp4" | "webm";
  videoCodec: VideoCodecName;
  audioCodec: AudioCodecName;
  /** Frames per second of the video track (timestamps snap to it). */
  frameRate: number;
  /** Upper bounds on packets per track; sizes the reserved index of a fast-start MP4. */
  maxVideoPackets: number;
  maxAudioPackets: number;
  /** Where the picture ends, in seconds: the sound is cut there (`fitAudioPacket`). Omit to keep every packet. */
  endSeconds?: number;
  /** The video carries alpha (WebM VP9 `alpha: "keep"`): the encoder's alpha side data is written with each packet (M4 T2-06). */
  transparent?: boolean;
  /** Creation time metadata; default: now. */
  creationTime?: Date;
  /** Chapter marks written into the file (M3 T2-06): MP4 `udta/chpl`, WebM `Chapters`. Times from the start of the file. */
  chapters?: readonly ExportChapter[];
  /** Positioned writes (the muxer seeks back to patch headers). Closed by `finalize`. */
  target: WritableStream<StreamTargetChunk>;
}

/** Bytes buffered before a write reaches storage: the whole of the muxer's memory use, whatever the file size. */
export const WRITE_CHUNK_BYTES = 4 << 20;

export async function createMuxer(o: MuxerOptions): Promise<Muxer> {
  // MP4: `reserve` puts the index at the start (plays before it is fully downloaded) without holding the file in memory; WebM streams as clusters.
  const chapters = o.chapters?.length ? o.chapters : null;
  // Chapters in an MP4 are a raw `chpl` box, which Mediabunny writes only into `udta` (its default `meta/ilst` layout skips that key).
  const format = o.container === "mp4" ? new Mp4OutputFormat({ fastStart: "reserve", ...(chapters ? { metadataFormat: "udta" as const } : {}) }) : new WebMOutputFormat();
  const output = new Output({ format, target: new StreamTarget(o.target, { chunked: true, chunkSize: WRITE_CHUNK_BYTES }) });
  const video = new EncodedVideoPacketSource(o.videoCodec);
  const audio = new EncodedAudioPacketSource(o.audioCodec);
  if (o.creationTime || chapters) output.setMetadataTags({ ...(o.creationTime ? { creationTime: o.creationTime } : {}), ...(chapters && o.container === "mp4" ? { raw: { chpl: chplPayload(chapters) } } : {}) });
  if (chapters && o.container === "webm") addMatroskaChapters(output, matroskaChapters(chapters));
  output.addVideoTrack(video, { frameRate: o.frameRate, maximumPacketCount: o.maxVideoPackets, ...(o.transparent ? { canBeTransparent: true } : {}) });
  output.addAudioTrack(audio, { maximumPacketCount: o.maxAudioPackets });
  await output.start();
  return {
    addVideo: (chunk, meta, alpha) => video.add(EncodedPacket.fromEncodedChunk(chunk, alpha ? { alpha } : alphaSideData(meta)), meta),
    addAudio: async (chunk, meta) => {
      const packet = EncodedPacket.fromEncodedChunk(chunk);
      const fit = fitAudioPacket(packet.timestamp, packet.duration, o.endSeconds);
      if (fit === null) return; // after the picture's last frame: the encoder's padding packet
      await audio.add(fit === packet.duration ? packet : packet.clone({ duration: fit }), meta);
    },
    finalize: () => output.finalize(),
    cancel: () => output.cancel(),
    mime: () => output.getMimeType(),
  };
}

/** The alpha plane the encoder produced next to a frame (`EncodedVideoChunkMetadata.alphaSideData`, WebCodecs alpha), as Mediabunny's packet side data. */
function alphaSideData(meta?: EncodedVideoChunkMetadata): { alpha: Uint8Array } | undefined {
  const a = (meta as { alphaSideData?: ArrayBuffer | ArrayBufferView } | undefined)?.alphaSideData;
  if (!a) return undefined;
  return { alpha: ArrayBuffer.isView(a) ? new Uint8Array(a.buffer.slice(a.byteOffset, a.byteOffset + a.byteLength) as ArrayBuffer) : new Uint8Array(a.slice(0)) };
}

type EbmlNode = { id?: number; data?: unknown } | Uint8Array | null;
type MatroskaInternals = { createSegment?: () => void; ebmlWriter?: { writeEBML(e: EbmlNode): void } };

/** The Segment element's EBML id. */
const SEGMENT_ID = 0x18538067;

/**
 * Puts a ready-made `Chapters` element into a Matroska / WebM output's segment header, before the first cluster (where FFmpeg and browsers read it
 * without a SeekHead entry). Mediabunny has no chapter API, so this wraps its segment writer once; its EBML writer writes a `Uint8Array` as is.
 * Returns false (and writes no chapters) if the writer is not the shape this expects: `tests/unit/export-chapters.test.ts` reads the bytes back, so
 * a Mediabunny update that changes it fails there, not silently in the field.
 */
export function addMatroskaChapters(output: Output, element: Uint8Array): boolean {
  const muxer = (output as unknown as { _muxer?: MatroskaInternals })._muxer;
  const create = muxer?.createSegment;
  if (!muxer || typeof create !== "function" || element.length === 0) return false;
  muxer.createSegment = function (this: MatroskaInternals) {
    const writer = this.ebmlWriter;
    const write = writer?.writeEBML;
    if (writer && write) {
      writer.writeEBML = function (e: EbmlNode) {
        writer.writeEBML = write; // once: only the segment itself
        if (e && !(e instanceof Uint8Array) && e.id === SEGMENT_ID && Array.isArray(e.data)) e.data.push(element);
        return write.call(this, e);
      };
    }
    try { create.call(this); } finally { if (writer && write) writer.writeEBML = write; }
  };
  return true;
}

/** The audio-only muxer (T2-07): one audio track in Ogg (Opus) or MP4 (`.m4a`, AAC). */
export type AudioMuxer = Omit<Muxer, "addVideo">;

export async function createAudioMuxer(o: { container: "ogg" | "m4a"; codec: AudioCodecName; maxPackets: number; endSeconds: number; creationTime?: Date; target: WritableStream<StreamTargetChunk> }): Promise<AudioMuxer> {
  const format = o.container === "m4a" ? new Mp4OutputFormat({ fastStart: "reserve" }) : new OggOutputFormat();
  const output = new Output({ format, target: new StreamTarget(o.target, { chunked: true, chunkSize: WRITE_CHUNK_BYTES }) });
  const audio = new EncodedAudioPacketSource(o.codec);
  if (o.creationTime) output.setMetadataTags({ creationTime: o.creationTime });
  output.addAudioTrack(audio, { maximumPacketCount: o.maxPackets });
  await output.start();
  return {
    addAudio: async (chunk, meta) => {
      const packet = EncodedPacket.fromEncodedChunk(chunk);
      const fit = fitAudioPacket(packet.timestamp, packet.duration, o.endSeconds);
      if (fit === null) return;
      await audio.add(fit === packet.duration ? packet : packet.clone({ duration: fit }), meta);
    },
    finalize: () => output.finalize(),
    cancel: () => output.cancel(),
    mime: () => output.getMimeType(),
  };
}

/**
 * What to do with an encoded audio packet at `timestamp` of `duration` (seconds) when the picture ends at `end`: `null` = drop it (it starts at or after the end),
 * else the duration to keep (cut back so the track ends with the picture). The Opus encoder flushes a last, padded 20 ms packet past the final sample, which
 * made the audio 20 ms longer than the video (#138). Without an `end` every packet is kept as it is.
 */
export function fitAudioPacket(timestamp: number, duration: number, end: number | undefined): number | null {
  if (end === undefined) return duration;
  const eps = 1e-9;
  if (timestamp >= end - eps) return null;
  return Math.min(duration, end - timestamp);
}

/** Audio packets are at most one per 480 samples (Opus 10 ms) in practice 960/1024; the bound adds a third on top, as the library advises. */
export const maxAudioPackets = (samples: number): number => Math.ceil((samples / 480) * 1.34) + 32;
