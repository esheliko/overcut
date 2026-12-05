/**
 * The onnxruntime-web runtime for Whisper (ADR 0008: ONNX Runtime everywhere; WASM SIMD, threads when the page is cross-origin isolated).
 * The encoder runs once per 30 s window; the merged decoder keeps its key/value cache here between steps. `ort` is passed in, so the same
 * code runs in the engine Worker (bundled) and in Node (tests).
 */
import { SpeechError, type SpeechRuntime, type WhisperFiles } from "./speech";

/** The parts of `onnxruntime-web` used here. */
export interface OrtLike {
  InferenceSession: { create(model: Uint8Array, opts?: object): Promise<OrtSession> };
  Tensor: new (type: string, data: unknown, dims: readonly number[]) => OrtTensor;
}
export interface OrtTensor {
  data: unknown;
  dims: readonly number[];
  dispose?(): void;
}
export interface OrtSession {
  run(feeds: Record<string, OrtTensor>): Promise<Record<string, OrtTensor>>;
  release(): Promise<void>;
}

export async function openOrtSpeech(ort: OrtLike, files: WhisperFiles, heads: readonly [number, number][]): Promise<SpeechRuntime> {
  const cfg = JSON.parse(files.config) as { decoder_layers: number; decoder_attention_heads: number; d_model: number; num_mel_bins?: number };
  const layers = cfg.decoder_layers;
  const nHeads = cfg.decoder_attention_heads;
  const headDim = cfg.d_model / nHeads;
  const mels = cfg.num_mel_bins ?? 80;
  const opts = { executionProviders: ["wasm"], graphOptimizationLevel: "all" };
  let encoder: OrtSession;
  let decoder: OrtSession;
  try {
    encoder = await ort.InferenceSession.create(files.encoder, opts);
    decoder = await ort.InferenceSession.create(files.decoder, opts);
  } catch (e) {
    throw new SpeechError("failed", `The speech model could not be loaded: ${e instanceof Error ? e.message : String(e)}`);
  }
  const empty = () => new ort.Tensor("float32", new Float32Array(0), [1, nHeads, 0, headDim]);
  let hidden: OrtTensor | null = null;
  let past: Record<string, OrtTensor> | null = null;
  let encKv: Record<string, OrtTensor> = {};
  return {
    async encode(mel) {
      const out = await encoder.run({ input_features: new ort.Tensor("float32", mel, [1, mels, mel.length / mels]) });
      hidden = out.last_hidden_state!;
      past = null;
      encKv = {};
    },
    async decode(tokens, fresh, attention) {
      if (!hidden) throw new SpeechError("failed", "decode before encode");
      if (fresh) past = null;
      const n = tokens.length;
      const feeds: Record<string, OrtTensor> = {
        input_ids: new ort.Tensor("int64", BigInt64Array.from(tokens, (t) => BigInt(t)), [1, n]),
        encoder_hidden_states: hidden,
        use_cache_branch: new ort.Tensor("bool", [past !== null], [1]),
      };
      for (let l = 0; l < layers; l++) {
        for (const kind of ["decoder", "encoder"] as const) {
          for (const kv of ["key", "value"] as const) {
            const name = `past_key_values.${l}.${kind}.${kv}`;
            feeds[name] = past ? (kind === "decoder" ? past[name]! : encKv[name]!) : empty();
          }
        }
      }
      const out = await decoder.run(feeds);
      const first = past === null;
      const next: Record<string, OrtTensor> = {};
      for (let l = 0; l < layers; l++) {
        for (const kv of ["key", "value"] as const) {
          next[`past_key_values.${l}.decoder.${kv}`] = out[`present.${l}.decoder.${kv}`]!;
          if (first) encKv[`past_key_values.${l}.encoder.${kv}`] = out[`present.${l}.encoder.${kv}`]!;
        }
      }
      past = next;
      const all = out.logits!.data as Float32Array;
      const vocab = out.logits!.dims[2]!;
      const logits = all.slice((n - 1) * vocab, n * vocab);
      let attn = new Float32Array(0);
      if (attention) {
        const frames = 1500;
        attn = new Float32Array(heads.length * n * frames);
        heads.forEach(([layer, head], i) => {
          const t = out[`cross_attentions.${layer}`]!;
          const src = t.data as Float32Array;
          const f = t.dims[3]!;
          for (let r = 0; r < n; r++) attn.set(src.subarray((head * n + r) * f, (head * n + r) * f + Math.min(f, frames)), (i * n + r) * frames);
        });
      }
      return { logits, attention: attn };
    },
    async release() {
      await encoder.release();
      await decoder.release();
    },
  };
}
