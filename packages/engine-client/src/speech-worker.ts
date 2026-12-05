/**
 * The captions Worker's logic (spawned per job from `index.ts`, entry `speech-worker-entry.ts`): mixes the sequence's sound to 16 kHz mono
 * (the export mixer, without the master bus), then runs Whisper over it with onnxruntime-web, or hands the audio back for the desktop's
 * native runtime. Messages: `start` / `cancel` in, `progress` / `done` / `audio` / `error` out.
 */
import { AudioMixer } from "./export/audio-mix";
import { sampleTicks, sequenceEnd, type ExportPlan } from "./export/plan";
import { openUsedMedia } from "./export/web-env";
import type { Evaluator } from "./wasm";
import { alignmentHeads, runSpeech, SpeechError, whisperFiles, type SpeechPhase, type SpeechSteps, type SpeechStats } from "./speech";
import { openOrtSpeech, type OrtLike } from "./speech-web";
import type { Project } from "./model.generated";

export const SPEECH_RATE = 16_000;
const TICKS_PER_SECOND = 705_600_000;
const BLOCK = SPEECH_RATE * 10;

export type SpeechWorkerIn =
  | { type: "start"; project: string; sequence: string; sources: Record<string, Blob>; files?: Record<string, Uint8Array | Blob>; language?: string; audioOnly?: boolean }
  | { type: "cancel" };
export type SpeechWorkerOut =
  | { type: "progress"; phase: SpeechPhase; value: number }
  | { type: "done"; language: string | null; cues: unknown[]; stats: SpeechStats }
  | { type: "audio"; audio: Float32Array; mixSeconds: number }
  | { type: "error"; code: SpeechError["code"]; message: string };

export interface SpeechWorkerScope {
  onmessage: ((e: { data: SpeechWorkerIn }) => void) | null;
  postMessage(msg: SpeechWorkerOut, transfer?: Transferable[]): void;
}

export interface SpeechWorkerDeps {
  openEvaluator(projectJson: string): Promise<Evaluator>;
  /** The wasm `SpeechJob` constructor (from the same package the evaluator loaded). */
  speechJob(audio: Float32Array, generationConfig: string, vocab: string, options: string): Promise<SpeechSteps>;
  ort(): Promise<{ ort: OrtLike; threads: number }>;
  now(): number;
}

/** The sequence's sound, 16 kHz mono (the two channels averaged; no limiter or loudness: recognition wants the raw mix). */
export async function mixSpeechAudio(project: Project, sequence: string, ev: Evaluator, sources: Record<string, Blob>, onProgress: (f: number) => void, signal: AbortSignal): Promise<Float32Array> {
  const seq = project.sequences.find((s) => s.id === sequence);
  if (!seq) throw new SpeechError("no_audio", "The project has no such sequence.");
  const total = Math.ceil((sequenceEnd(seq) * SPEECH_RATE) / TICKS_PER_SECOND);
  if (!(total > 0) || !seq.tracks.some((t) => t.kind !== "text" && t.clips.length > 0)) throw new SpeechError("no_audio", "There is no sound to caption.");
  const plan = { sequence: seq, sampleRate: SPEECH_RATE } as ExportPlan;
  const used = await openUsedMedia(plan, project, { sequence, sources } as Parameters<typeof openUsedMedia>[2], ev.media);
  try {
    const mixer = new AudioMixer(SPEECH_RATE, used.audioOf, ev.stretch, ev.denoise);
    const out = new Float32Array(total);
    const planar = new Float32Array(BLOCK * 2);
    for (let at = 0; at < total; at += BLOCK) {
      if (signal.aborted) throw new SpeechError("cancelled", "Captions were cancelled.");
      const n = Math.min(BLOCK, total - at);
      const buf = planar.subarray(0, n * 2);
      buf.fill(0);
      await mixer.mix(ev.evaluate(sequence, sampleTicks(at, SPEECH_RATE), n), n, buf);
      for (let i = 0; i < n; i++) out[at + i] = (buf[i]! + buf[n + i]!) * 0.5;
      onProgress(Math.min(1, (at + n) / total));
    }
    return out;
  } finally {
    used.dispose();
  }
}

export function serveSpeechWorker(scope: SpeechWorkerScope, deps: SpeechWorkerDeps): void {
  const ctl = new AbortController();
  const post = (m: SpeechWorkerOut, t?: Transferable[]) => scope.postMessage(m, t);
  const progress = (phase: SpeechPhase) => (value: number) => post({ type: "progress", phase, value });
  scope.onmessage = (e) => {
    const msg = e.data;
    if (msg.type === "cancel") return ctl.abort();
    void (async () => {
      let ev: Evaluator | undefined;
      try {
        const t0 = deps.now();
        ev = await deps.openEvaluator(msg.project);
        const audio = await mixSpeechAudio(JSON.parse(msg.project) as Project, msg.sequence, ev, msg.sources, progress("audio"), ctl.signal);
        const t1 = deps.now();
        if (msg.audioOnly) return post({ type: "audio", audio, mixSeconds: (t1 - t0) / 1000 }, [audio.buffer]);
        if (!msg.files) throw new SpeechError("model_missing", "The speech model is not installed.");
        progress("model")(0);
        const files = await whisperFiles(new Map(Object.entries(msg.files)));
        const { ort, threads } = await deps.ort();
        const rt = await openOrtSpeech(ort, files, alignmentHeads(files.generationConfig));
        const job = await deps.speechJob(audio, files.generationConfig, files.vocab, JSON.stringify({ language: msg.language ?? null, word_timestamps: true }));
        progress("model")(1);
        const t2 = deps.now();
        try {
          const r = await runSpeech(job, rt, { signal: ctl.signal, onProgress: progress("speech") });
          const t3 = deps.now();
          const audioSeconds = audio.length / SPEECH_RATE;
          const speechSeconds = (t3 - t2) / 1000;
          post({ type: "done", language: r.language, cues: r.cues, stats: { audioSeconds, mixSeconds: (t1 - t0) / 1000, loadSeconds: (t2 - t1) / 1000, speechSeconds, rtf: speechSeconds / Math.max(audioSeconds, 1e-9), backend: "onnxruntime-web", threads } });
        } finally {
          job.free?.();
          await rt.release?.();
        }
      } catch (err) {
        const code = err instanceof SpeechError ? err.code : "failed";
        post({ type: "error", code, message: err instanceof Error ? err.message : String(err) });
      } finally {
        ev?.free();
      }
    })();
  };
}
