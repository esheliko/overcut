import type { StreamTargetChunk } from "mediabunny";
import { LOSSY_CEILING_DB } from "./loudness";
import type { Project } from "../model.generated";
import type { FrameDescription, MediaApi } from "../types";
import type { Denoiser, FxProcessor, Stretcher } from "../audio-stretch";
import { AudioMixer } from "./audio-mix";
import { FLAC_BLOCK, FLAC_HEADER_BYTES, FlacEncoder, flacHeader, toInt16 } from "./flac";
import { createAudioMuxer, maxAudioPackets, type AudioMuxer } from "./mux";
import { outputSampleMicros, type AudioPort, type ExportEnv, type VideoPort } from "./pipeline";
import { planExport, type ExportPlan } from "./plan";
import { webCodecsProbe, type CodecProbe } from "./presets";
import { AUDIO_FORMATS, CODEC_STRING, audioOnlyBitrate } from "./audio-formats";
import type { ExportFile, ExportStorage } from "./storage";
import { openUsedMedia } from "./web-env";
import { ExportError, type ExportSettings } from "./types";

/**
 * Audio-only export (M3 T2-07, AU-12; `docs/features/export.md` "Audio only"). The same loop as a video export (`runExport`: mix, sound presets,
 * noise reduction, master limiter, loudness normalization, progress, cancel) with a picture that is never drawn, and the sound written as:
 * - WAV: 16-bit PCM, our own header; FLAC: 16-bit, our own encoder (`flac.ts`). Both on every platform (no codec needed).
 * - Opus in Ogg (`.opus`) and AAC in MP4 (`.m4a`): the platform's encoder (WebCodecs), offered only where `isConfigSupported` says yes.
 * - No MP3: ADR 0004 bundles no MP3 encoder and no platform exposes one to WebCodecs.
 */

/** Positioned writes in order (an OPFS file on the web, the exports folder on the desktop). */
export interface ByteSink {
  write(data: Uint8Array, at: number): Promise<void>;
}

/** What turns planar float blocks into a file. `finish` resolves with the file size; `abort` stops without finishing (the caller deletes the file). */
export interface AudioWriter {
  audio: AudioPort;
  finish(): Promise<number>;
  abort(): Promise<void>;
  codecs: string;
  /** AAC or Opus: the limiter keeps `LOSSY_CEILING_DB` of headroom for the encoder's overshoot. */
  lossy?: boolean;
}

const WRITE_BYTES = 1 << 20;
const MAX_PENDING_WRITES = 4;
/** WAV's 32-bit sizes: about 6.2 hours of 48 kHz 16-bit stereo. */
const WAV_MAX_DATA = 0xffff_ffff - 36;

/** Buffers bytes and appends them to `sink`; `ready` holds the loop back while too many writes are in flight. */
function appender(sink: ByteSink, start: number): { put(b: Uint8Array): void; ready(): Promise<void>; flush(): Promise<number> } {
  let buf = new Uint8Array(WRITE_BYTES);
  let used = 0;
  let at = start;
  let chain: Promise<void> = Promise.resolve();
  let pending = 0;
  let error: unknown;
  const send = (): void => {
    if (used === 0) return;
    const data = buf.subarray(0, used);
    const pos = at;
    at += used;
    buf = new Uint8Array(WRITE_BYTES);
    used = 0;
    pending++;
    chain = chain.then(() => sink.write(data, pos)).catch((e) => { error ??= e; }).finally(() => void pending--);
  };
  const check = (): void => {
    if (error !== undefined) throw new ExportError("storage_failed", `Writing the file failed: ${error instanceof Error ? error.message : String(error)}`);
  };
  return {
    put(b) {
      check();
      let off = 0;
      while (off < b.length) {
        const n = Math.min(b.length - off, WRITE_BYTES - used);
        buf.set(b.subarray(off, off + n), used);
        used += n;
        off += n;
        if (used === WRITE_BYTES) send();
      }
    },
    async ready() {
      while (pending > MAX_PENDING_WRITES) await chain;
      check();
    },
    async flush() {
      send();
      await chain;
      check();
      return at;
    },
  };
}

function wavHeader(rate: number, dataBytes: number): Uint8Array {
  const h = new Uint8Array(44);
  const v = new DataView(h.buffer);
  const tag = (at: number, s: string): void => { for (let i = 0; i < 4; i++) h[at + i] = s.charCodeAt(i); };
  tag(0, "RIFF");
  v.setUint32(4, 36 + dataBytes, true);
  tag(8, "WAVE");
  tag(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 2, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 4, true);
  v.setUint16(32, 4, true);
  v.setUint16(34, 16, true);
  tag(36, "data");
  v.setUint32(40, dataBytes, true);
  return h;
}

/** WAV or FLAC, written by our own code into `sink`. Platform-neutral (the browser worker and the desktop webview). */
export async function createLosslessWriter(format: "wav" | "flac", plan: ExportPlan, sink: ByteSink): Promise<AudioWriter> {
  const rate = plan.sampleRate;
  if (format === "wav" && plan.totalSamples * 4 > WAV_MAX_DATA) throw new ExportError("invalid_settings", "A WAV file holds at most about 6 hours of sound; choose FLAC or export a shorter range.");
  const headerBytes = format === "wav" ? 44 : FLAC_HEADER_BYTES;
  await sink.write(format === "wav" ? wavHeader(rate, 0) : flacHeader(rate), 0);
  const out = appender(sink, headerBytes);
  const flac = format === "flac" ? new FlacEncoder(rate) : null;
  // FLAC frames are fixed blocks: samples wait here until a block is full (the last one may be short).
  const left = new Float32Array(FLAC_BLOCK);
  const right = new Float32Array(FLAC_BLOCK);
  let held = 0;
  let pcm = new Uint8Array(0);
  const audio: AudioPort = {
    encode(planar, frames) {
      if (flac) {
        let i = 0;
        while (i < frames) {
          const n = Math.min(frames - i, FLAC_BLOCK - held);
          left.set(planar.subarray(i, i + n), held);
          right.set(planar.subarray(frames + i, frames + i + n), held);
          held += n;
          i += n;
          if (held === FLAC_BLOCK) {
            out.put(flac.block(left, right, held));
            held = 0;
          }
        }
        return;
      }
      if (pcm.length < frames * 4) pcm = new Uint8Array(frames * 4);
      const v = new DataView(pcm.buffer);
      for (let i = 0; i < frames; i++) {
        v.setInt16(i * 4, toInt16(planar[i] ?? 0), true);
        v.setInt16(i * 4 + 2, toInt16(planar[frames + i] ?? 0), true);
      }
      out.put(pcm.subarray(0, frames * 4));
    },
    ready: () => out.ready(),
    flush: async () => {
      if (flac && held > 0) {
        out.put(flac.block(left, right, held));
        held = 0;
      }
    },
  };
  return {
    audio,
    codecs: format === "wav" ? "pcm_s16le" : "flac s16",
    finish: async () => {
      const end = await out.flush();
      await sink.write(flac ? flacHeader(rate, flac.info()) : wavHeader(rate, end - headerBytes), 0);
      return end;
    },
    abort: async () => undefined,
  };
}

/** Opus (Ogg) or AAC (M4A) through the platform's `AudioEncoder` and Mediabunny, into an export file. Web only. */
export async function createCodecWriter(format: "opus" | "aac", plan: ExportPlan, settings: ExportSettings, file: ExportFile, signal: AbortSignal, probe: CodecProbe = webCodecsProbe): Promise<AudioWriter> {
  const config: AudioEncoderConfig = { codec: CODEC_STRING[format], sampleRate: plan.sampleRate, numberOfChannels: 2, bitrate: audioOnlyBitrate(format, settings) };
  if (typeof AudioEncoder === "undefined" || !(await probe.audio(config))) {
    throw new ExportError("unsupported", `This device cannot encode ${AUDIO_FORMATS[format].label} audio. Choose WAV or FLAC instead.`);
  }
  let failure: ExportError | null = null;
  const fail = (code: ExportError["code"], e: unknown): void => {
    failure ??= new ExportError(code, `${code === "storage_failed" ? "Writing the file failed" : "Encoding failed"}: ${e instanceof Error ? e.message : String(e)}`, { audio: `${config.codec} ${config.sampleRate}Hz x2 ${config.bitrate}bps` });
  };
  const check = (): void => {
    if (failure) throw failure;
    if (signal.aborted) throw new ExportError("cancelled", "The export was cancelled.");
  };
  const muxer: AudioMuxer = await createAudioMuxer({
    container: format === "aac" ? "m4a" : "ogg",
    codec: format,
    maxPackets: maxAudioPackets(plan.totalSamples),
    endSeconds: plan.totalSamples / plan.sampleRate,
    creationTime: settings.creationTime === undefined ? undefined : new Date(settings.creationTime),
    target: file.writable as WritableStream<StreamTargetChunk>,
  });
  let chain: Promise<void> = Promise.resolve();
  let backlog = 0;
  const enc = new AudioEncoder({
    output: (chunk, meta) => {
      backlog++;
      chain = chain.then(() => muxer.addAudio(chunk, meta)).catch((e) => fail("storage_failed", e)).finally(() => void backlog--);
    },
    error: (e) => fail("encode_failed", e),
  });
  try {
    enc.configure(config);
  } catch (e) {
    await muxer.cancel().catch(() => undefined);
    throw new ExportError("encode_failed", `Could not start encoding: ${e instanceof Error ? e.message : String(e)}`);
  }
  return {
    codecs: config.codec,
    lossy: true,
    audio: {
      encode(planar, frames, startSample) {
        check();
        const data = new AudioData({ format: "f32-planar", sampleRate: plan.sampleRate, numberOfFrames: frames, numberOfChannels: 2, timestamp: outputSampleMicros(plan, startSample), data: planar as Float32Array<ArrayBuffer> });
        enc.encode(data);
        data.close();
      },
      async ready() {
        for (;;) {
          check();
          if (enc.encodeQueueSize > 8) await new Promise((r) => setTimeout(r, 1));
          else if (backlog > 16) await chain;
          else return;
        }
      },
      async flush() {
        check();
        await enc.flush();
        check();
      },
    },
    finish: async () => {
      await chain;
      check();
      await muxer.finalize();
      return file.close();
    },
    abort: async () => {
      if (enc.state !== "closed") enc.close();
      await muxer.cancel().catch(() => undefined);
    },
  };
}

/** The picture of an audio-only export: never drawn. */
export interface NoFrame {
  close(): void;
}
const NO_FRAME: NoFrame = { close: () => undefined };
const NO_VIDEO: VideoPort<NoFrame> = { encode: () => undefined, ready: async () => undefined, flush: async () => undefined };
const EMPTY_FRAME: FrameDescription = { time: 0, frame: 0, video_time: 0, sample: 0, audio_samples: 0, layers: [], audio: [] };

/** The loop's environment around an `AudioWriter`: the frame clock still drives the loop (progress in frames, audio cut per frame) but nothing is evaluated or drawn for the picture. */
export function audioOnlyEnv(plan: ExportPlan, writer: AudioWriter, evaluate: (ticks: number, samples: number) => Promise<FrameDescription> | FrameDescription, mixer: Pick<AudioMixer, "mix">, settings: ExportSettings, abortFile: () => Promise<void>): ExportEnv<NoFrame> {
  let aborting: Promise<void> | null = null;
  return {
    plan: { ...plan, keyframeEvery: Number.MAX_SAFE_INTEGER },
    evaluate: (ticks, samples) => (samples === 0 ? EMPTY_FRAME : evaluate(ticks, samples)),
    render: async () => NO_FRAME,
    mix: (desc, frames, out) => mixer.mix(desc, frames, out),
    master: { limiter: settings.limiter, loudness: settings.loudness, ...(writer.lossy ? { ceilingDb: LOSSY_CEILING_DB } : null) },
    video: NO_VIDEO,
    audio: writer.audio,
    finish: async () => ({ fileBytes: await writer.finish() }),
    abort: () => (aborting ??= writer.abort().finally(abortFile)),
    now: () => performance.now(),
    peakQueue: () => 0,
  };
}

/** The plan of an audio-only export: the sequence's range at its frame rate; a sound-only sequence with no picture still has frames to count progress in. */
export function planAudioOnly(project: Project, settings: ExportSettings): ExportPlan {
  const plan = planExport(project, { ...settings, width: undefined, height: undefined });
  if (plan.totalSamples === 0) throw new ExportError("empty_sequence", "The sequence has no sound to export.");
  return plan;
}

export interface AudioEnvInput {
  jobId: string;
  project: Project;
  settings: ExportSettings;
  signal: AbortSignal;
  storage: ExportStorage;
  evaluate(sequence: string, ticks: number, audioSamples: number): FrameDescription;
  stretch?: Stretcher;
  denoise?: Denoiser;
  fx?: FxProcessor;
  media?: MediaApi;
  probe?: CodecProbe;
  onStage?(stage: string, info?: { video?: string; audio?: string }): void;
}

/** What the worker gets back (the same shape as an image env: not stored, no resume). */
export interface AudioEnv {
  env: ExportEnv<NoFrame>;
  plan: ExportPlan;
  fileName: string;
  path: string;
  mime(): string;
  capture(): "readback";
  dispose(): void;
  warnings: string[];
  codecs: string;
  journal?: undefined;
  restarted?: undefined;
}

/** The browser's audio-only export: media opened first (an unreadable clip fails at 0%), then the file and the writer. */
export async function createAudioEnv(input: AudioEnvInput): Promise<AudioEnv> {
  const { project, settings } = input;
  const format = settings.audioOnly?.format;
  if (!format || !(format in AUDIO_FORMATS)) throw new ExportError("invalid_settings", "Unknown audio format.");
  const info = AUDIO_FORMATS[format];
  const stage = input.onStage ?? (() => undefined);
  const plan = planAudioOnly(project, settings);
  stage("preset", { audio: `${format} ${plan.sampleRate}Hz x2` });
  stage("media");
  const { audioOf, dispose } = await openUsedMedia(plan, project, settings, input.media);
  const fileName = `${input.jobId}.${info.ext}`;
  stage("file");
  let file: ExportFile;
  try {
    file = await input.storage.create(fileName);
  } catch (e) {
    dispose();
    throw e;
  }
  stage("encoders");
  let writer: AudioWriter;
  try {
    if (format === "wav" || format === "flac") {
      const w = file.writable.getWriter();
      const sink: ByteSink = { write: (data, position) => w.write({ type: "write", data: data as Uint8Array<ArrayBuffer>, position }) };
      const lossless = await createLosslessWriter(format, plan, sink);
      writer = {
        ...lossless,
        finish: async () => {
          await lossless.finish();
          w.releaseLock();
          return file.close();
        },
        abort: async () => {
          try { w.releaseLock(); } catch { /* already released */ }
        },
      };
    } else writer = await createCodecWriter(format, plan, settings, file, input.signal, input.probe);
  } catch (e) {
    await file.abort();
    dispose();
    throw e instanceof ExportError ? e : new ExportError("encode_failed", `Could not start encoding: ${e instanceof Error ? e.message : String(e)}`);
  }
  const mixer = new AudioMixer(plan.sampleRate, audioOf, input.stretch, input.denoise, input.fx);
  const env = audioOnlyEnv(plan, writer, (ticks, samples) => input.evaluate(settings.sequence, ticks, samples), mixer, settings, () => file.abort());
  return { env, plan, fileName, path: file.path, mime: () => info.mime, capture: () => "readback", dispose, warnings: [], codecs: writer.codecs };
}
