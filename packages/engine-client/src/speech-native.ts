/**
 * Desktop auto captions on the shell's native ONNX Runtime (M3 T1-02b, `docs/features/captions.md` "Desktop"): the `speech_*` commands
 * of `apps/desktop/src-tauri/src/speech.rs`. The captions Worker mixes the sequence to 16 kHz mono; the shell recognises it with the same
 * Rust pipeline as the web, on base by default (tiny when only tiny is installed). Without an ONNX Runtime library the shell says so and
 * the webview keeps the web path.
 */
import type { Listen } from "./desktop";
import type { Invoke } from "./native-media";
import { MODEL_REGISTRY, type ModelEntry, type ModelStore } from "./models/store";
import { SpeechError } from "./speech";
import type { NativeSpeech } from "./speech-api";

export interface NativeSpeechInfo {
  available: boolean;
  /** ONNX Runtime's version, when available. */
  version?: string;
  threads?: number;
  /** Why the runtime could not be loaded. */
  reason?: string;
}

const CODES: readonly SpeechError["code"][] = ["model_missing", "no_audio", "cancelled", "failed"];

/** The shell rejects with `{"code": ..., "message": ...}`. */
export function parseSpeechFailure(e: unknown): SpeechError {
  const raw = e instanceof Error ? e.message : String(e);
  try {
    const o = JSON.parse(raw) as { code?: unknown; message?: unknown };
    if (typeof o.code === "string" && typeof o.message === "string") return new SpeechError(CODES.includes(o.code as SpeechError["code"]) ? (o.code as SpeechError["code"]) : "failed", o.message);
  } catch { /* not JSON */ }
  return new SpeechError("failed", raw);
}

let jobs = 0;

/** The native recogniser, or null when the shell has no ONNX Runtime (the caller then keeps the web path). */
export async function createNativeSpeech(invoke: Invoke, listen: Listen): Promise<NativeSpeech | null> {
  let info: NativeSpeechInfo;
  try {
    info = JSON.parse(await invoke<string>("speech_native_info")) as NativeSpeechInfo;
  } catch {
    return null; // an older shell without the command
  }
  if (!info.available) return null;
  return async (audio, model, language, opts = {}) => {
    const job = `speech-${++jobs}`;
    const off = await listen<[string, number]>("overcut://speech-progress", (e) => {
      if (e.payload[0] === job) opts.onProgress?.(e.payload[1]);
    });
    let cancel: (e: SpeechError) => void = () => undefined;
    const aborted = new Promise<never>((_, reject) => (cancel = reject));
    // The shell stops at the end of the current 30 s window; the caller hears at once.
    const abort = () => {
      void invoke("speech_cancel", { job }).catch(() => undefined);
      cancel(new SpeechError("cancelled", "Captions were cancelled."));
    };
    opts.signal?.addEventListener("abort", abort);
    try {
      if (opts.signal?.aborted) throw new SpeechError("cancelled", "Captions were cancelled.");
      const body = new Uint8Array(audio.buffer, audio.byteOffset, audio.byteLength);
      const run = invoke<string>("speech_transcribe", body, { headers: { "x-job": job, "x-model": model.id, "x-version": model.version, "x-language": language ?? "" } });
      run.catch(() => undefined);
      return await Promise.race([run, aborted]);
    } catch (e) {
      throw e instanceof SpeechError ? e : parseSpeechFailure(e);
    } finally {
      opts.signal?.removeEventListener("abort", abort);
      off();
    }
  };
}

/** The desktop's model: base when installed, else tiny when installed, else base (so "not installed" names the one to get). */
export async function pickDesktopModel(store: ModelStore): Promise<ModelEntry> {
  const stt = MODEL_REGISTRY.filter((m) => m.task === "stt");
  const base = stt.find((m) => m.tier === "base") ?? stt[0]!;
  const tiny = stt.find((m) => m.tier === "tiny");
  if ((await store.status(base.id).catch(() => "missing")) === "ready") return base;
  if (tiny && (await store.status(tiny.id).catch(() => "missing")) === "ready") return tiny;
  return base;
}
