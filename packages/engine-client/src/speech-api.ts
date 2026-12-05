/**
 * `Engine.speech` on both platforms (`docs/features/captions.md`). The web runs everything in a captions Worker (mix, then Whisper on
 * onnxruntime-web). With a `NativeSpeech` runner (the desktop shell's native ONNX Runtime, `speech-native.ts`) the Worker only mixes and
 * the shell recognises the 16 kHz audio with the same Rust pipeline; without one the desktop webview takes the web path.
 */
import { defaultSpeechModel, type ModelEntry, type ModelStore } from "./models/store";
import { SpeechError, type CaptionCue, type SpeechApi, type SpeechInput, type SpeechOptions, type SpeechResult, type SpeechStats } from "./speech";
import type { SpeechWorkerIn, SpeechWorkerOut } from "./speech-worker";

export interface SpeechWorkerLike {
  postMessage(msg: SpeechWorkerIn): void;
  onmessage: ((e: { data: SpeechWorkerOut }) => void) | null;
  onerror: ((e: unknown) => void) | null;
  terminate(): void;
}

/** Native recognition (the Tauri command): 16 kHz mono in, the transcript JSON out; progress 0..1, cancel through `signal`. */
export type NativeSpeech = (audio: Float32Array, model: ModelEntry, language: string | undefined, opts?: { signal?: AbortSignal; onProgress?(fraction: number): void }) => Promise<string>;

async function ensureReady(store: ModelStore, model: ModelEntry): Promise<void> {
  const status = await store.status(model.id);
  if (status !== "ready") throw new SpeechError("model_missing", `The speech model (${model.name}) is not installed.`);
}

function runWorker(spawn: () => SpeechWorkerLike, start: SpeechWorkerIn, opts: SpeechOptions): Promise<Extract<SpeechWorkerOut, { type: "done" | "audio" }>> {
  return new Promise((resolve, reject) => {
    const w = spawn();
    const end = () => {
      opts.signal?.removeEventListener("abort", abort);
      w.terminate();
    };
    const abort = () => {
      w.postMessage({ type: "cancel" });
      end();
      reject(new SpeechError("cancelled", "Captions were cancelled."));
    };
    if (opts.signal?.aborted) return abort();
    opts.signal?.addEventListener("abort", abort);
    w.onerror = (e) => {
      end();
      reject(new SpeechError("failed", `The captions worker stopped: ${e instanceof ErrorEvent ? e.message : String(e)}`));
    };
    w.onmessage = ({ data }) => {
      if (data.type === "progress") return opts.onProgress?.(data.phase, data.value);
      end();
      if (data.type === "error") reject(new SpeechError(data.code, data.message));
      else resolve(data);
    };
    w.postMessage(start);
  });
}

/** `model`: the default to offer instead of the platform's (the desktop's pick among installed models, `pickDesktopModel`). */
export function createSpeechApi(platform: "web" | "desktop", spawn: () => SpeechWorkerLike, native?: NativeSpeech, model?: ModelEntry): SpeechApi {
  return {
    // Without a native runner the desktop webview runs the web path, so it takes the web's model (tiny: base on WASM misses the 3 min bar).
    defaultModel: () => model ?? defaultSpeechModel(platform === "desktop" && native ? "desktop" : "web"),
    async transcribe(input: SpeechInput, model: ModelEntry, store: ModelStore, opts: SpeechOptions = {}): Promise<SpeechResult> {
      await ensureReady(store, model);
      const base = { type: "start" as const, project: input.projectJson, sequence: input.sequence, sources: input.sources, language: opts.language };
      if (platform === "desktop" && native) {
        const out = await runWorker(spawn, { ...base, audioOnly: true }, opts);
        if (out.type !== "audio") throw new SpeechError("failed", "The captions worker sent no audio.");
        opts.onProgress?.("speech", 0);
        const t0 = performance.now();
        const json = JSON.parse(await native(out.audio, model, opts.language, { signal: opts.signal, onProgress: (f) => opts.onProgress?.("speech", f) })) as { language: string | null; cues: CaptionCue[]; load_seconds?: number; speech_seconds?: number; threads?: number };
        const speechSeconds = json.speech_seconds ?? (performance.now() - t0) / 1000;
        const audioSeconds = out.audio.length / 16_000;
        opts.onProgress?.("speech", 1);
        const stats: SpeechStats = { audioSeconds, mixSeconds: out.mixSeconds, loadSeconds: json.load_seconds ?? 0, speechSeconds, rtf: speechSeconds / Math.max(audioSeconds, 1e-9), backend: "onnxruntime-native", threads: json.threads ?? 0 };
        return { language: json.language, cues: json.cues, stats };
      }
      const files = Object.fromEntries(await store.files(model.id));
      const out = await runWorker(spawn, { ...base, files }, opts);
      if (out.type !== "done") throw new SpeechError("failed", "The captions worker sent no result.");
      return { language: out.language, cues: out.cues as CaptionCue[], stats: out.stats };
    },
  };
}
