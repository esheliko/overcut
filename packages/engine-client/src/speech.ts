/**
 * Auto captions (M3 T1-02, ADR 0008 "Results", `docs/features/captions.md`): the types the app sees and the driver that runs the Rust
 * step machine (`app_ai::stt::Transcriber`, wasm `SpeechJob`) over a runtime that executes the two networks (onnxruntime-web here,
 * `speech-web.ts`; the `ort` crate in the desktop shell).
 */
import type { ModelEntry, ModelStore } from "./models/store";

/** A word of a cue, ticks from the cue's start. */
export interface SpeechWord {
  text: string;
  start: number;
  end: number;
}

/** A subtitle cue made from speech, ticks on the sequence. Its words joined spell `text` exactly. */
export interface CaptionCue {
  start: number;
  end: number;
  text: string;
  words: SpeechWord[];
}

export interface SpeechStats {
  /** Seconds of audio transcribed. */
  audioSeconds: number;
  /** Seconds spent mixing the project's audio, loading the model, and recognising. */
  mixSeconds: number;
  loadSeconds: number;
  speechSeconds: number;
  /** speechSeconds / audioSeconds. */
  rtf: number;
  backend: "onnxruntime-web" | "onnxruntime-native";
  threads: number;
}

export interface SpeechResult {
  /** The spoken language (`en`, `he`, ...), detected or given. */
  language: string | null;
  cues: CaptionCue[];
  stats: SpeechStats;
}

export type SpeechPhase = "audio" | "model" | "speech";

export interface SpeechOptions {
  /** The spoken language, or detect it. */
  language?: string;
  /** 0..1 within a phase. */
  onProgress?(phase: SpeechPhase, fraction: number): void;
  signal?: AbortSignal;
}

/** What to transcribe: a sequence of the open project and the files its clips read. */
export interface SpeechInput {
  projectJson: string;
  sequence: string;
  sources: Record<string, Blob>;
}

/** Captions for a sequence with an installed model (`Engine.speech`). */
export interface SpeechApi {
  /** The model this platform uses by default (tiny on the web, base on desktop). */
  defaultModel(): ModelEntry;
  transcribe(input: SpeechInput, model: ModelEntry, store: ModelStore, opts?: SpeechOptions): Promise<SpeechResult>;
}

/** Recognition failed or was refused; `code` says why (the message is for people). */
export class SpeechError extends Error {
  constructor(
    readonly code: "model_missing" | "no_audio" | "cancelled" | "failed",
    message: string,
  ) {
    super(message);
    this.name = "SpeechError";
  }
}

/** The wasm `SpeechJob` (the Rust step machine). */
export interface SpeechSteps {
  request(): string;
  mel(): Float32Array;
  encoded(): void;
  decoded(logits: Float32Array, attention: Float32Array): void;
  progress(): number;
  result(): string;
  free?(): void;
}

/** Runs the networks: the encoder on one window, the decoder over tokens with its key/value cache (see `Request` in `app_ai::stt`). */
export interface SpeechRuntime {
  encode(mel: Float32Array): Promise<void>;
  decode(tokens: readonly number[], fresh: boolean, attention: boolean): Promise<{ logits: Float32Array; attention: Float32Array }>;
  release?(): Promise<void>;
}

type Req = { kind: "encode" } | { kind: "decode"; tokens: number[]; fresh: boolean; attention: boolean } | { kind: "done" };

/** Drives `job` to the end over `rt`; progress after every window. Throws `SpeechError("cancelled")` when `signal` aborts. */
export async function runSpeech(job: SpeechSteps, rt: SpeechRuntime, opts: { signal?: AbortSignal; onProgress?(f: number): void } = {}): Promise<{ language: string | null; cues: CaptionCue[] }> {
  let last = -1;
  const none = new Float32Array(0);
  for (;;) {
    if (opts.signal?.aborted) throw new SpeechError("cancelled", "Captions were cancelled.");
    const req = JSON.parse(job.request()) as Req;
    if (req.kind === "done") break;
    if (req.kind === "encode") {
      await rt.encode(job.mel());
      job.encoded();
    } else {
      const out = await rt.decode(req.tokens, req.fresh, req.attention);
      job.decoded(out.logits, req.attention ? out.attention : none);
    }
    const p = job.progress();
    if (p !== last) {
      last = p;
      opts.onProgress?.(p);
    }
  }
  const r = JSON.parse(job.result()) as { language: string | null; cues: CaptionCue[] };
  return { language: r.language, cues: r.cues };
}

/** The files a Whisper model needs, as the runtime and the step machine take them. */
export interface WhisperFiles {
  encoder: Uint8Array;
  decoder: Uint8Array;
  config: string;
  generationConfig: string;
  vocab: string;
}

async function bytesOf(x: Uint8Array | Blob | undefined, name: string): Promise<Uint8Array> {
  if (!x) throw new SpeechError("model_missing", `The speech model is missing ${name}.`);
  return x instanceof Uint8Array ? x : new Uint8Array(await x.arrayBuffer());
}

export async function whisperFiles(files: Map<string, Uint8Array | Blob>): Promise<WhisperFiles> {
  const text = async (n: string) => new TextDecoder().decode(await bytesOf(files.get(n), n));
  return {
    encoder: await bytesOf(files.get("onnx/encoder_model.onnx"), "onnx/encoder_model.onnx"),
    decoder: await bytesOf(files.get("onnx/decoder_model_merged.onnx"), "onnx/decoder_model_merged.onnx"),
    config: await text("config.json"),
    generationConfig: await text("generation_config.json"),
    vocab: await text("vocab.json"),
  };
}

/** The alignment heads (`[layer, head]`) of a model's `generation_config.json`. */
export function alignmentHeads(generationConfig: string): [number, number][] {
  const g = JSON.parse(generationConfig) as { alignment_heads?: [number, number][] };
  return g.alignment_heads ?? [];
}
