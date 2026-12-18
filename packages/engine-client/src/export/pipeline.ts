import type { FrameDescription } from "../types";
import { frameMicros, frameTicks, sampleMicros, sampleTicks, type ExportPlan } from "./plan";
import { ExportError, type ExportProgress } from "./types";
import { MasterStage, measureForTarget, type LoudnessReport, type LoudnessSettings } from "./loudness";

/** Samples handed to the audio encoder at a time (about 43 ms at 48 kHz: shorter than one video frame at 24 fps). */
export const AUDIO_BLOCK = 2048;

/** Where encoded video goes. The real one wraps `VideoEncoder` + the muxer; tests use a recording fake. */
export interface VideoPort<F extends { close(): void }> {
  /** Takes ownership of nothing: the pipeline closes `frame` right after. */
  encode(frame: F, keyFrame: boolean): void;
  /** Resolves when the encoder and muxer can take more (encode queue small, muxer writes caught up). Rejects on an encoder error. */
  ready(): Promise<void>;
  flush(): Promise<void>;
  /** Segmented exports (ADR 0018): frames `[0, framesDone)` are all encoded; flush them to storage and start the next segment with a fresh encoder. */
  /** `paused`: the segment ends early because the job was asked to pause (its end is then a valid resume point, ADR 0018). */
  segmentEnd?(framesDone: number, paused?: boolean): Promise<void>;
}

export interface AudioPort {
  /** `planar` holds `channels` runs of `frames` samples; `startSample` is relative to the first exported sample. */
  encode(planar: Float32Array, frames: number, startSample: number): void;
  ready(): Promise<void>;
  flush(): Promise<void>;
}

/** Everything the loop needs from the platform. `web-env.ts` builds the real one, unit tests build fakes. */
export interface ExportEnv<F extends { close(): void }> {
  plan: ExportPlan;
  /** `FrameDescription` at `ticks` with an audio window of `audioSamples` (the engine's `evaluate`). */
  evaluate(ticks: number, audioSamples: number): Promise<FrameDescription> | FrameDescription;
  /** Decodes and composites one output frame. `index` is relative to the first exported frame. */
  render(desc: FrameDescription, index: number): Promise<F>;
  /** Mixes the audio of `desc` (an evaluate with a window of `frames` samples) into `out` (planar, 2 x `frames`). */
  mix(desc: FrameDescription, frames: number, out: Float32Array): Promise<void>;
  video: VideoPort<F>;
  audio: AudioPort;
  /**
   * The master bus (`docs/features/loudness.md`): the limiter (default on) and loudness normalization (`loudness`: measured before the first
   * frame). From `ExportSettings.limiter` / `.loudness`; absent = limiter on, no normalization.
   */
  master?: { limiter?: boolean; loudness?: LoudnessSettings; /** Limiter ceiling in dBTP (default -1; lossy sound uses `LOSSY_CEILING_DB`). */ ceilingDb?: number };
  /** Finalizes the file (index, flush to storage) and returns its size. Only after both ports flushed. */
  /** `beat` is called while the file is written; the host re-arms its stall watchdog on every progress report (lane AP: a 20 min export was killed in finish). */
  finish(beat?: () => void): Promise<{ fileBytes: number }>;
  /** Closes everything without flushing and deletes the partial file. Safe to call at any point, more than once. */
  abort(): Promise<void>;
  now(): number;
  /** Most frames that were waiting in the video encoder at any moment. */
  peakQueue(): number;
  /**
   * A resumable export (ADR 0018): the picture is encoded in segments of `size` frames (each starts with a keyframe and ends with `video.segmentEnd`),
   * starting at frame `from` (a segment boundary; > 0 when resuming), and the sound is encoded in one pass after the picture.
   */
  segments?: { from: number; size: number };
  /** Called after every frame: resolves at once, or after a short gap while the person is using the app (R-04). */
  pace?(): Promise<void>;
  /** Segmented exports: true once the job was asked to pause; the loop then ends the segment at the frame it just encoded and stops (`ExportError("paused")`). */
  pauseRequested?(): boolean;
  /** Optional finer split of `render` (decode vs composite) in ms since the start, for the stats. */
  timing?(): Record<string, number>;
  /**
   * The picture while exporting (T2-06): called with a rendered frame (still open) at most once per `PICTURE_EVERY_MS`, before it is encoded.
   * NOT awaited (W5-1): it must take what it needs before it returns (`VideoFrame.clone()`, a copy of the bytes), because the frame is encoded
   * and closed right after; no new call is made while the returned promise is pending. Its synchronous time is `timingMs.picture`; a failure is ignored.
   */
  snapshot?(frame: F): Promise<void>;
}

export interface PipelineResult {
  frames: number;
  /** Frames encoded by this run (fewer than `frames` after a resume). */
  encodedFrames: number;
  fileBytes: number;
  encodeMs: number;
  peakEncodeQueue: number;
  /** Where the time went, ms summed over the run (the loop is serial, so they add up to about `encodeMs`): `evaluate`, `render` (decode + composite + capture), `encode` (handing the frame over), `audio`, `wait` (back-pressure from the encoder and muxer), plus whatever `env.timing` adds. */
  timingMs: Record<string, number>;
  /** How many pictures were taken while exporting (W5-1: about one per `PICTURE_EVERY_MS`, never while one is still being made). */
  pictures?: number;
  /** What loudness normalization measured and applied (only when it was on). */
  loudness?: LoudnessReport;
}

const PROGRESS_EVERY_MS = 200;
/** How often the export shows the frame it is on (T2-06). */
export const PICTURE_EVERY_MS = 2000;
const RATE_WINDOW_MS = 3000;

/**
 * The export loop: per frame `evaluate -> render -> encode`, audio mixed from `evaluate`'s segments just far enough to cover the frame,
 * then wait for the encoder (back-pressure keeps memory flat). Frame times are integer ticks and microseconds from the plan (no float drift).
 * Not tied to real time: it runs as fast as the encoder allows. Cancelling (`signal`) aborts the env and throws `ExportError("cancelled")`.
 */
export async function runExport<F extends { close(): void }>(env: ExportEnv<F>, signal: AbortSignal, onProgress: (p: ExportProgress) => void): Promise<PipelineResult> {
  const { plan } = env;
  const t0 = env.now();
  const seg = env.segments;
  const from = seg?.from ?? 0;
  const history: Array<[number, number]> = [[t0, 0]];
  let lastEmit = -Infinity;
  const emit = (framesDone: number, phase: ExportProgress["phase"], force: boolean): void => {
    const now = env.now();
    if (!force && now - lastEmit < PROGRESS_EVERY_MS) return;
    lastEmit = now;
    history.push([now, framesDone]);
    while (history.length > 2 && now - (history[1]?.[0] ?? now) > RATE_WINDOW_MS) history.shift();
    const [oldT, oldF] = history[0] ?? [t0, 0];
    const dt = now - oldT;
    const fps = dt > 0 ? ((framesDone - oldF) * 1000) / dt : 0;
    const elapsedMs = now - t0;
    const etaMs = elapsedMs >= 1000 && fps > 0 && phase === "encoding" ? Math.round(((plan.totalFrames - framesDone) * 1000) / fps) : phase === "finalizing" ? 0 : null;
    onProgress({ framesDone, totalFrames: plan.totalFrames, fraction: framesDone / plan.totalFrames, elapsedMs, etaMs, fps, phase, ...(from > 0 ? { resumedFrom: from } : null) });
  };
  const checkCancelled = (): void => {
    if (signal.aborted) throw new ExportError("cancelled", "The export was cancelled.");
  };

  if (from > 0) {
    history[0] = [t0, from];
    emit(from, "encoding", true); // the person sees where it continues from at once, not 0% (W1-2)
  }
  const timing: Record<string, number> = { evaluate: 0, render: 0, encode: 0, audio: 0, wait: 0 };
  const lap = (key: string, since: number): number => {
    const t = env.now();
    timing[key] = (timing[key] ?? 0) + (t - since);
    return t;
  };

  let lastPicture = -Infinity;
  let pictureBusy = false;
  let pictures = 0;
  const hasAudio = plan.totalSamples > 0;
  const audioStart = Number((BigInt(plan.startFrame) * BigInt(plan.sampleRate) * BigInt(plan.fpsDen) * 2n + BigInt(plan.fpsNum)) / (BigInt(plan.fpsNum) * 2n));
  const scratch = new Float32Array(AUDIO_BLOCK * 2);
  let part = new Float32Array(0);
  /** The raw mix of export samples `[start, start + n)` into planar `out` (silence past the end). */
  const mixRange = async (start: number, n: number, out: Float32Array): Promise<void> => {
    out.fill(0);
    const m = Math.max(0, Math.min(n, plan.totalSamples - start));
    if (m === 0) return;
    const desc = await env.evaluate(sampleTicks(audioStart + start, plan.sampleRate), m);
    if (m === n) return env.mix(desc, n, out);
    if (part.length < m * 2) part = new Float32Array(m * 2);
    const p = part.subarray(0, m * 2);
    p.fill(0);
    await env.mix(desc, m, p);
    out.set(p.subarray(0, m), 0);
    out.set(p.subarray(m, m * 2), n);
  };
  let loudness: LoudnessReport | undefined;
  let master: MasterStage | undefined;
  let rawDone = 0;
  /** Master bus: normalization measured first (only once a frame is due, so a resumed job measures again too), then the limiter primed with its look-ahead. */
  const openMaster = async (): Promise<MasterStage> => {
    if (master) return master;
    const want = env.master?.loudness;
    if (want && hasAudio) {
      const t = env.now();
      loudness = await measureForTarget(plan.totalSamples, plan.sampleRate, want.target, mixRange, checkCancelled, (f) => {
        const now = env.now();
        if (now - lastEmit < PROGRESS_EVERY_MS && f < 1) return;
        lastEmit = now;
        onProgress({ framesDone: from, totalFrames: plan.totalFrames, fraction: from / plan.totalFrames, elapsedMs: now - t0, etaMs: null, fps: 0, phase: "measuring", measured: f });
      }, env.master?.ceilingDb);
      lap("loudness", t);
    }
    const m = new MasterStage(plan.sampleRate, loudness?.gainDb ?? 0, env.master?.limiter !== false, env.master?.ceilingDb);
    if (m.latency > 0) {
      const head = new Float32Array(m.latency * 2);
      await mixRange(0, m.latency, head);
      m.process(head, m.latency); // the limiter's start-up silence comes out here and is dropped: output sample 0 lines up with mix sample 0
    }
    rawDone = m.latency;
    return (master = m);
  };
  let audioDone = 0;
  const feedAudio = async (target: number): Promise<void> => {
    if (!hasAudio) return;
    const bus = await openMaster();
    while (audioDone < Math.min(target, plan.totalSamples)) {
      const n = Math.min(AUDIO_BLOCK, Math.min(target, plan.totalSamples) - audioDone);
      const out = scratch.subarray(0, n * 2);
      await mixRange(rawDone, n, out);
      bus.process(out, n);
      env.audio.encode(out, n, audioDone);
      audioDone += n;
      rawDone += n;
    }
  };

  try {
    if (env.master?.loudness && hasAudio) await openMaster(); // measure up front (also before a segmented job's picture), so progress never steps back
    for (let i = from; i < plan.totalFrames; i++) {
      checkCancelled();
      let t = env.now();
      const desc = await env.evaluate(frameTicks(plan.startFrame + i, plan.fpsNum, plan.fpsDen), 0);
      t = lap("evaluate", t);
      const frame = await env.render(desc, i);
      t = lap("render", t);
      if (env.snapshot && !pictureBusy && t - lastPicture >= PICTURE_EVERY_MS) {
        // W5-1: never awaited (the encoder does not wait for the preview copy), and skipped while the last one is still being made.
        lastPicture = t;
        pictureBusy = true;
        pictures++;
        try {
          void env.snapshot(frame).catch(() => undefined).finally(() => { pictureBusy = false; });
        } catch { pictureBusy = false; /* only a preview: the export goes on */ }
        t = lap("picture", t);
      }
      try {
        env.video.encode(frame, i % plan.keyframeEvery === 0 || (seg !== undefined && (i % seg.size === 0 || i === from)));
      } finally {
        frame.close();
      }
      t = lap("encode", t);
      if (seg) {
        await env.video.ready();
        lap("wait", t);
        // A pause ends the segment right here (W3-2: within about a frame, not at the next 4 s boundary); the resumed job starts a fresh
        // segment with a keyframe at this frame and goes back to the regular boundaries after it.
        const pausing = i + 1 < plan.totalFrames && !!env.pauseRequested?.();
        if (pausing || i + 1 === plan.totalFrames || (i + 1) % seg.size === 0) {
          await env.video.segmentEnd?.(i + 1, pausing);
          if (pausing) {
            emit(i + 1, "encoding", true);
            throw new ExportError("paused", "The export was paused.");
          }
        }
        emit(i + 1, "encoding", i === plan.totalFrames - 1);
        if (env.pace) await env.pace();
        continue;
      }
      const target = i === plan.totalFrames - 1 ? plan.totalSamples : Number((BigInt(i + 1) * BigInt(plan.sampleRate) * BigInt(plan.fpsDen) * 2n + BigInt(plan.fpsNum)) / (BigInt(plan.fpsNum) * 2n));
      await feedAudio(target);
      t = lap("audio", t);
      await Promise.all([env.video.ready(), env.audio.ready()]);
      lap("wait", t);
      emit(i + 1, "encoding", i === plan.totalFrames - 1);
      if (env.pace) await env.pace();
    }
    checkCancelled();
    emit(plan.totalFrames, "finalizing", true);
    if (seg) {
      // The sound, in one pass after the picture: cheap next to video, and redone whole when a tab died during it.
      const t = env.now();
      while (audioDone < plan.totalSamples) {
        checkCancelled();
        await feedAudio(audioDone + AUDIO_BLOCK * 8);
        await env.audio.ready();
        emit(plan.totalFrames, "finalizing", false);
      }
      lap("audio", t);
      await env.audio.flush();
    } else await Promise.all([env.video.flush(), env.audio.flush()]);
    checkCancelled();
    const { fileBytes } = await env.finish(() => emit(plan.totalFrames, "finalizing", false));
    const split = Object.fromEntries(Object.entries({ ...timing, ...env.timing?.() }).map(([k, v]) => [k, Math.round(v)]));
    return { frames: plan.totalFrames, encodedFrames: plan.totalFrames - from, fileBytes, encodeMs: env.now() - t0, peakEncodeQueue: env.peakQueue(), timingMs: split, pictures, ...(loudness ? { loudness } : null) };
  } catch (e) {
    await env.abort();
    throw e;
  }
}

/** Timestamps the encoders and muxer see for output frame `i` and audio sample `s` (exposed for tests). */
export const outputFrameTimes = (plan: ExportPlan, i: number): { timestamp: number; duration: number } => {
  const timestamp = frameMicros(i, plan.fpsNum, plan.fpsDen);
  return { timestamp, duration: frameMicros(i + 1, plan.fpsNum, plan.fpsDen) - timestamp };
};
export const outputSampleMicros = (plan: ExportPlan, s: number): number => sampleMicros(s, plan.sampleRate);
