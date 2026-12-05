/**
 * On-device models (ADR 0008, `docs/features/captions.md`): what the app knows about each model (the registry) and where its files come
 * from (a `ModelStore`). The model manager (download on click, checksum, OPFS, desktop app data) implements `ModelStore`; tests use the
 * directory store (`dir-store.ts`) or the URL store (`url-store.ts`). Nothing here downloads.
 */

/** Where a model's files are: none, some (an interrupted download), or all of them verified. */
export type ModelStatus = "missing" | "partial" | "ready";

export interface ModelStore {
  status(id: string): Promise<ModelStatus>;
  /** Every file of a ready model by its registry name (`onnx/encoder_model.onnx`, `vocab.json`, ...). */
  files(id: string): Promise<Map<string, Uint8Array | Blob>>;
}

/** One file of a model: its name inside the model, where it is published, its size and SHA-256 (hex). */
export interface ModelFile {
  name: string;
  url: string;
  bytes: number;
  sha256: string;
}

export type ModelTask = "stt";
/** Quality tier: `tiny` is the default on the web and phones, `base` on desktop (ADR 0008 Results). */
export type ModelTier = "tiny" | "base" | "small";

export interface ModelEntry {
  id: string;
  task: ModelTask;
  tier: ModelTier;
  /** The pinned upstream revision; part of the on-device path, so a new revision is a new download. */
  version: string;
  format: "onnx";
  /** Shown before download. */
  name: string;
  licence: string;
  files: ModelFile[];
  /** Runtime payload on top of the files (ONNX Runtime Web), bytes. */
  runtime_bytes: number;
  /** Measured peak memory while running (S6), bytes. */
  peak_ram_bytes: number;
  /** 99 languages (multilingual Whisper). */
  languages: "multilingual";
  word_timestamps: boolean;
  /** The platforms whose default this is. */
  default_on: readonly ("web" | "desktop")[];
}

/** Where a model's files are published: Hugging Face at a pinned revision (S6). The owner is choosing the web host; this is the one line to change. */
export const modelUrl = (repo: string, revision: string, file: string): string => `https://huggingface.co/onnx-community/${repo}/resolve/${revision}/${file}`;

const TINY_REV = "517244293732ee2d58139af5814231b7e6830a0d";
const BASE_REV = "608c49e61301901684bc36cac8f74b95ff6b5a8e";

/**
 * The small JSON files every Whisper model needs (pinned by the same revision; sizes are tiny's, checked by the manager on download).
 * Their SHA-256 is filled when the files are mirrored (ADR 0008 "Files to mirror"); until then the manager verifies the two ONNX files.
 */
const JSON_FILES = ["config.json", "generation_config.json", "preprocessor_config.json", "tokenizer.json", "tokenizer_config.json", "vocab.json"] as const;

function whisper(repo: string, rev: string, tier: ModelTier, encoder: [number, string], decoder: [number, string], peak: number, defaults: ModelEntry["default_on"]): ModelEntry {
  return {
    id: repo,
    task: "stt",
    tier,
    version: rev,
    format: "onnx",
    name: `Whisper ${tier}`,
    licence: "MIT",
    files: [
      { name: "onnx/encoder_model.onnx", url: modelUrl(repo, rev, "onnx/encoder_model.onnx"), bytes: encoder[0], sha256: encoder[1] },
      { name: "onnx/decoder_model_merged.onnx", url: modelUrl(repo, rev, "onnx/decoder_model_merged.onnx"), bytes: decoder[0], sha256: decoder[1] },
      ...JSON_FILES.map((name) => ({ name, url: modelUrl(repo, rev, name), bytes: 0, sha256: "" })),
    ],
    runtime_bytes: 14_848_852,
    peak_ram_bytes: peak,
    languages: "multilingual",
    word_timestamps: true,
    default_on: defaults,
  };
}

/** The speech-to-text models (ADR 0008 "Files to mirror"): tiny on the web, base on desktop. */
export const MODEL_REGISTRY: readonly ModelEntry[] = [
  whisper("whisper-tiny_timestamped", TINY_REV, "tiny", [32_894_434, "8944ec04111e040305cdb07ac97f50363024255bf0bdc67ab93ecb76645f31ae"], [118_664_208, "af18473ff5c662308f6b25b6cbe371c8b5160da3d08f3b5c25124851451c56d2"], 1_363_000_000, ["web"]),
  whisper("whisper-base_timestamped", BASE_REV, "base", [82_451_730, "7fcea817bb2be4d86729b521e5a7fcbec28fa743edfed67e882b33ff15852540"], [208_686_733, "cec3e1ce94220497665b629710fb24f049025d4f88673563f38e475af6b8a06d"], 1_560_000_000, ["desktop"]),
];

export function modelById(id: string): ModelEntry | undefined {
  return MODEL_REGISTRY.find((m) => m.id === id);
}

/** The default speech model for a platform. */
export function defaultSpeechModel(platform: "web" | "desktop"): ModelEntry {
  return MODEL_REGISTRY.find((m) => m.task === "stt" && m.default_on.includes(platform)) ?? MODEL_REGISTRY[0]!;
}

/** Download size of a model (what the manager shows before the download). */
export function modelBytes(m: ModelEntry): number {
  return m.files.reduce((n, f) => n + f.bytes, 0);
}

/** Until the model manager installs models, no model is installed. */
const NOTHING_INSTALLED: ModelStore = {
  status: async () => "missing",
  files: async (id) => {
    throw new Error(`the model ${id} is not installed`);
  },
};
let active: ModelStore = NOTHING_INSTALLED;

/** The app's model store (the model manager sets it at startup; tests set a directory or URL store). */
export function modelStore(): ModelStore {
  return active;
}
export function setModelStore(store: ModelStore | null): void {
  active = store ?? NOTHING_INSTALLED;
}
