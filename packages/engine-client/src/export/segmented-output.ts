import type { VideoPort } from "./pipeline";
import { outputSampleMicros } from "./pipeline";
import type { ExportPlan } from "./plan";
import { exportChapters } from "./chapters";
import { maxAudioPackets, createMuxer, type Muxer } from "./mux";
import { describeAudioConfig, describeVideoConfig, type ResolvedPreset } from "./presets";
import type { ExportFile } from "./storage";
import type { JobLog, JobStore } from "./job-store";
import { decodeHeader, encodeEntry, fromBase64, LOG_HEADER, sameConfig, toBase64, type ExportJobRecord, type StoredDecoderConfig } from "./resume";
import { ExportError } from "./types";
import type { WebOutput } from "./web-output";

const MAX_ENCODE_QUEUE = 4;

/** The job's persisted state while it runs: its record (moved forward at each segment end) and its two chunk logs. */
export interface Journal {
  store: JobStore;
  record: ExportJobRecord;
  video: JobLog;
  audio: JobLog;
}

export interface SegmentedOutput extends WebOutput {
  video: VideoPort<VideoFrame> & { segmentEnd(framesDone: number, paused?: boolean): Promise<void> };
}

const storeConfig = (c: VideoDecoderConfig | AudioDecoderConfig): StoredDecoderConfig => ({
  codec: c.codec,
  description: c.description ? toBase64(c.description as ArrayBuffer | ArrayBufferView) : undefined,
  codedWidth: (c as VideoDecoderConfig).codedWidth,
  codedHeight: (c as VideoDecoderConfig).codedHeight,
  sampleRate: (c as AudioDecoderConfig).sampleRate,
  numberOfChannels: (c as AudioDecoderConfig).numberOfChannels,
  colorSpace: (c as VideoDecoderConfig).colorSpace,
});

const restoreConfig = (c: StoredDecoderConfig): VideoDecoderConfig & AudioDecoderConfig => {
  const out: Record<string, unknown> = { codec: c.codec };
  if (c.description) out.description = fromBase64(c.description);
  for (const k of ["codedWidth", "codedHeight", "sampleRate", "numberOfChannels", "colorSpace"] as const) if (c[k] !== undefined) out[k] = c[k];
  return out as unknown as VideoDecoderConfig & AudioDecoderConfig;
};

/**
 * The resumable output (ADR 0018): the video encoder writes into the job's video log, one fresh encoder per segment (so a resumed segment is encoded
 * exactly as an uninterrupted one would be); at each segment end the log is flushed and the record moves forward. Audio goes to the audio log in one
 * pass after the picture. `finish` muxes both logs, in timestamp order, into `file`.
 */
export async function createSegmentedOutput(plan: ExportPlan, preset: ResolvedPreset, file: ExportFile, signal: AbortSignal, journal: Journal, makeMuxer: typeof createMuxer = createMuxer): Promise<SegmentedOutput> {
  let failure: ExportError | null = null;
  const configs = { video: describeVideoConfig(preset.video), audio: describeAudioConfig(preset.audio) };
  const fail = (code: ExportError["code"], e: unknown): void => {
    failure ??= new ExportError(code, `${code === "storage_failed" ? "Writing the file failed" : "Encoding failed"}: ${e instanceof Error ? `${e.name === "Error" ? "" : `${e.name}: `}${e.message}` : String(e)}`, {
      name: e instanceof Error ? e.name : undefined,
      message: e instanceof Error ? e.message : String(e),
      stack: e instanceof Error ? e.stack : undefined,
      ...configs,
    });
  };
  const check = (): void => {
    if (failure) throw failure;
    if (signal.aborted) throw new ExportError("cancelled", "The export was cancelled.");
  };
  const append = (log: JobLog, chunk: EncodedVideoChunk | EncodedAudioChunk): void => {
    try {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      log.append(encodeEntry({ key: chunk.type === "key", timestamp: chunk.timestamp, duration: chunk.duration ?? 0, data }));
    } catch (e) {
      fail("storage_failed", e);
    }
  };

  let audioConfig: StoredDecoderConfig | undefined;
  const open = (): VideoEncoder => {
    const enc = new VideoEncoder({
      output: (chunk, meta) => {
        if (meta?.decoderConfig) {
          const got = storeConfig(meta.decoderConfig);
          // A fresh encoder must describe the stream exactly as the first one did (same parameter sets), or one file cannot hold both segments.
          if (!sameConfig(journal.record.video, got)) fail("encode_failed", new Error("the encoder changed its stream parameters between segments"));
          journal.record.video ??= got;
        }
        append(journal.video, chunk);
      },
      error: (e) => fail("encode_failed", e),
    });
    try {
      enc.configure(preset.video);
    } catch (e) {
      enc.close();
      throw new ExportError("encode_failed", `Could not start encoding: ${e instanceof Error ? e.message : String(e)}`, { name: e instanceof Error ? e.name : undefined, message: e instanceof Error ? e.message : String(e), ...configs });
    }
    return enc;
  };
  let venc: VideoEncoder | null = open(); // opened now so a rejected config fails before any frame is drawn
  const aenc = new AudioEncoder({
    output: (chunk, meta) => {
      if (meta?.decoderConfig) audioConfig ??= storeConfig(meta.decoderConfig);
      append(journal.audio, chunk);
    },
    error: (e) => fail("encode_failed", e),
  });
  try {
    aenc.configure(preset.audio);
  } catch (e) {
    venc.close();
    aenc.close();
    throw new ExportError("encode_failed", `Could not start encoding: ${e instanceof Error ? e.message : String(e)}`, { name: e instanceof Error ? e.name : undefined, message: e instanceof Error ? e.message : String(e), ...configs });
  }

  const aborted = new Promise<void>((r) => signal.addEventListener("abort", () => r(), { once: true }));
  const nextDequeue = (enc: VideoEncoder | AudioEncoder): Promise<void> =>
    new Promise((r) => {
      const done = (): void => {
        enc.removeEventListener("dequeue", done);
        r();
      };
      enc.addEventListener("dequeue", done);
    });
  let peak = 0;
  const ready = async (enc: VideoEncoder | AudioEncoder | null): Promise<void> => {
    for (;;) {
      check();
      if (!enc) return;
      if (enc instanceof VideoEncoder) peak = Math.max(peak, enc.encodeQueueSize);
      if (enc.encodeQueueSize > MAX_ENCODE_QUEUE) await Promise.race([nextDequeue(enc), aborted]);
      else return;
    }
  };
  const flushed = async (enc: VideoEncoder | AudioEncoder): Promise<void> => {
    check();
    try {
      await enc.flush();
    } catch (e) {
      check();
      throw e;
    }
    check();
  };

  let aborting: Promise<void> | null = null;
  return {
    video: {
      encode: (frame, keyFrame) => {
        check();
        venc ??= open();
        venc.encode(frame, { keyFrame });
      },
      ready: () => ready(venc),
      flush: async () => { if (venc) await flushed(venc); },
      segmentEnd: async (framesDone, paused) => {
        if (venc) {
          await flushed(venc);
          venc.close();
          venc = null;
        }
        try {
          journal.video.flush();
        } catch (e) {
          fail("storage_failed", e);
        }
        check();
        journal.record = await journal.store.writeRecord({ ...journal.record, safeFrames: framesDone, videoBytes: journal.video.size(), ...(paused ? { pausedAt: framesDone } : null) });
      },
    },
    audio: {
      encode: (planar, frames, startSample) => {
        check();
        const data = new AudioData({ format: "f32-planar", sampleRate: plan.sampleRate, numberOfFrames: frames, numberOfChannels: 2, timestamp: outputSampleMicros(plan, startSample), data: planar as Float32Array<ArrayBuffer> });
        aenc.encode(data);
        data.close();
      },
      ready: () => ready(aenc),
      flush: () => flushed(aenc),
    },
    peakQueue: () => peak,
    finish: async (beat) => {
      check();
      journal.audio.flush();
      const muxer: Muxer = await makeMuxer({
        container: preset.container,
        videoCodec: preset.videoCodec,
        audioCodec: preset.audioCodec,
        frameRate: plan.fpsNum / plan.fpsDen,
        maxVideoPackets: plan.totalFrames + 8,
        maxAudioPackets: maxAudioPackets(plan.totalSamples),
        endSeconds: plan.totalSamples / plan.sampleRate,
        creationTime: journal.record.settings.creationTime === undefined ? undefined : new Date(journal.record.settings.creationTime),
        chapters: exportChapters(plan),
        target: file.writable,
      });
      try {
        await muxLogs(muxer, journal, audioConfig, signal, beat);
        await muxer.finalize();
      } catch (e) {
        await muxer.cancel().catch(() => undefined);
        check();
        throw e instanceof ExportError ? e : new ExportError("storage_failed", `Writing the file failed: ${e instanceof Error ? e.message : String(e)}`);
      }
      const mime = await muxer.mime();
      const fileBytes = await file.close();
      check();
      return { fileBytes, mime };
    },
    abort: () =>
      (aborting ??= (async () => {
        for (const enc of [venc, aenc]) if (enc && enc.state !== "closed") enc.close();
        journal.video.close();
        journal.audio.close();
        await file.abort();
      })()),
  };
}

/** Reads a log entry by entry (the cursor keeps the position). */
function* entries(log: JobLog, end: number): Generator<{ key: boolean; timestamp: number; duration: number; data: Uint8Array }> {
  let at = 0;
  while (at + LOG_HEADER <= end) {
    const h = decodeHeader(log.read(at, LOG_HEADER));
    if (!h || at + LOG_HEADER + h.bytes > end) return;
    yield { key: h.key, timestamp: h.timestamp, duration: h.duration, data: log.read(at + LOG_HEADER, h.bytes) };
    at += LOG_HEADER + h.bytes;
  }
}

/** Both logs into the muxer, merged by timestamp (video first on a tie), so the tracks interleave the same way on every run. */
async function muxLogs(muxer: Muxer, journal: Journal, audioConfig: StoredDecoderConfig | undefined, signal: AbortSignal, beat?: () => void): Promise<void> {
  const v = entries(journal.video, journal.record.videoBytes);
  const a = entries(journal.audio, journal.audio.size());
  let nv = v.next();
  let na = a.next();
  let firstV = true;
  let firstA = true;
  while (!nv.done || !na.done) {
    if (signal.aborted) throw new ExportError("cancelled", "The export was cancelled.");
    beat?.();
    if (!nv.done && (na.done || nv.value.timestamp <= na.value.timestamp)) {
      const e = nv.value;
      const chunk = new EncodedVideoChunk({ type: e.key ? "key" : "delta", timestamp: e.timestamp, duration: e.duration, data: e.data });
      await muxer.addVideo(chunk, firstV && journal.record.video ? { decoderConfig: restoreConfig(journal.record.video) } : undefined);
      firstV = false;
      nv = v.next();
    } else if (!na.done) {
      const e = na.value;
      const chunk = new EncodedAudioChunk({ type: e.key ? "key" : "delta", timestamp: e.timestamp, duration: e.duration, data: e.data });
      await muxer.addAudio(chunk, firstA && audioConfig ? { decoderConfig: restoreConfig(audioConfig) } : undefined);
      firstA = false;
      na = a.next();
    }
  }
}
