/**
 * TEMPORARY: the `ModelStore` interface and registry shape the captions lane defines in packages/engine-client/src/models/ (branch
 * m3-w4-captions, not merged when this was written). Same names and shapes; once that lands, import from there and delete this file.
 */

/** What a feature (auto captions) asks before it runs: is the model on this device, and its files. */
export interface ModelStore {
  status(id: string): Promise<"missing" | "partial" | "ready">;
  files(id: string): Promise<Map<string, Uint8Array | Blob>>;
}

/** One file of a model: where to get it, its size and its SHA-256 (lowercase hex). */
export interface ModelFile {
  name: string;
  url: string;
  sha256: string;
  bytes: number;
}

/** A registry entry (ADR 0008, "Model-manager shape"). URLs live only here: the manager fetches whatever the registry gives. */
export interface ModelEntry {
  id: string;
  task: string;
  tier?: string;
  version: string;
  format?: string;
  files: ModelFile[];
  licence: string;
  languages: string[] | number;
  runtime_bytes?: number;
  peak_ram_bytes?: number;
  word_timestamps?: boolean;
}

/** Total download size of an entry. */
export const entryBytes = (e: Pick<ModelEntry, "files">): number => e.files.reduce((n, f) => n + f.bytes, 0);
