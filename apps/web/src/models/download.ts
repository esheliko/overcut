/**
 * The model download state machine (T1-02, docs/features/models.md). Pure: storage, `fetch` and the free-space probe come in as `deps`, so the
 * unit tests drive it with a fake fetch and an in-memory disk; the web runs it in a Worker over OPFS (`opfs.ts`, `worker.ts`).
 *
 * Per file: resume from the bytes already on disk (re-hashed first), ask for the rest with `Range`, hash every chunk as it arrives, then
 * compare the SHA-256. A mismatch deletes the file. A file the registry lists with `bytes: 0` / `sha256: ""` (not pinned yet: the small JSON
 * files, docs/features/captions.md) is fetched whole each time and its size and checksum are not checked. A file counts only once it is in `state.verified`; the model is ready when all are.
 */
import { Sha256 } from "./sha256";
import type { ModelEntry, ModelFile } from "@app/engine-client";

export type ModelErrorCode = "offline" | "http" | "checksum" | "quota" | "cancelled" | "io";

export class ModelError extends Error {
  constructor(readonly code: ModelErrorCode, message: string) {
    super(message);
    this.name = "ModelError";
  }
}

/** What is stored next to the files (`state.json`): which files passed their checksum, and whether the whole model did. */
export interface DiskState {
  version: string;
  verified: string[];
  ready: boolean;
}

export interface FileWriter {
  write(chunk: Uint8Array): Promise<void>;
  close(): Promise<void>;
}

/** Storage for one model version (`dir` is `<id>/<version>`). */
export interface ModelDisk {
  size(dir: string, name: string): Promise<number>;
  read(dir: string, name: string): AsyncIterable<Uint8Array>;
  /** A writer at byte `at`; `at` 0 starts the file over. */
  writer(dir: string, name: string, at: number): Promise<FileWriter>;
  remove(dir: string, name: string): Promise<void>;
  state(dir: string): Promise<DiskState | null>;
  setState(dir: string, s: DiskState): Promise<void>;
}

export interface Progress {
  done: number;
  total: number;
}

export interface DownloadDeps {
  fetch: typeof fetch;
  disk: ModelDisk;
  signal: AbortSignal;
  onProgress?(p: Progress): void;
  /** Every request, once it ends (finished, failed or cancelled): for the network log (XT-06). */
  onRequest?(r: { url: string; bytes: number }): void;
  /** Bytes the app may still store, or null when the browser does not say. */
  free?(): Promise<number | null>;
  /** The page's origin: a same-origin request always carries `Range` (the service worker then leaves it alone, sw.js). */
  origin?: string;
}

export const modelDir = (e: Pick<ModelEntry, "id" | "version">): string => `${e.id}/${e.version}`;

const isQuota = (e: unknown): boolean => e instanceof Error && (e.name === "QuotaExceededError" || /quota/i.test(e.message));
const aborted = (signal: AbortSignal, e?: unknown): boolean => signal.aborted || (e instanceof Error && e.name === "AbortError");

/** Downloads every missing file of `entry`, resuming partial ones. Resolves when the model is ready; rejects with a `ModelError`. */
export async function downloadModel(entry: ModelEntry, deps: DownloadDeps): Promise<void> {
  const { disk, signal } = deps;
  const dir = modelDir(entry);
  const prev = await disk.state(dir);
  const state: DiskState = { version: entry.version, verified: prev && prev.version === entry.version ? prev.verified.filter((n) => entry.files.some((f) => f.name === n)) : [], ready: false };
  const total = entry.files.reduce((n, f) => n + f.bytes, 0);
  let base = 0;
  const sizes = await Promise.all(entry.files.map((f) => disk.size(dir, f.name)));
  const have = entry.files.reduce((n, f, i) => n + (state.verified.includes(f.name) ? f.bytes : Math.min(sizes[i] ?? 0, f.bytes)), 0);
  const free = deps.free ? await deps.free() : null;
  if (free !== null && free < total - have) throw new ModelError("quota", "not enough storage space");
  for (const f of entry.files) {
    if (signal.aborted) throw new ModelError("cancelled", "cancelled");
    const size = await disk.size(dir, f.name);
    if (state.verified.includes(f.name) && (f.bytes > 0 ? size === f.bytes : size > 0)) {
      base += f.bytes;
      deps.onProgress?.({ done: base, total });
      continue;
    }
    state.verified = state.verified.filter((n) => n !== f.name);
    await downloadFile(dir, f, deps, (n) => deps.onProgress?.({ done: base + n, total }));
    state.verified.push(f.name);
    await disk.setState(dir, state);
    base += f.bytes;
  }
  state.ready = true;
  await disk.setState(dir, state);
}

async function downloadFile(dir: string, f: ModelFile, deps: DownloadDeps, report: (n: number) => void): Promise<void> {
  const { disk, signal } = deps;
  const known = f.bytes > 0;
  const progress = known ? report : () => undefined; // an unsized file counts for nothing in the total, so it moves no bar
  let have = await disk.size(dir, f.name);
  if (have > f.bytes) {
    await disk.remove(dir, f.name);
    have = 0;
  }
  const hasher = new Sha256();
  if (have > 0) {
    let n = 0;
    for await (const chunk of disk.read(dir, f.name)) {
      if (signal.aborted) throw new ModelError("cancelled", "cancelled");
      const part = chunk.subarray(0, Math.max(0, have - n));
      hasher.update(part);
      n += part.length;
      if (n >= have) break;
    }
    have = n;
    progress(have);
  }
  if (have < f.bytes || !known) have = await fetchRest(dir, f, have, hasher, deps, progress);
  if (known && have !== f.bytes) throw new ModelError("offline", `the download of ${f.name} stopped early`);
  if (f.sha256 !== "" && hasher.hex() !== f.sha256.toLowerCase()) {
    await disk.remove(dir, f.name);
    throw new ModelError("checksum", `${f.name} did not match its checksum`);
  }
}

/** Fetches bytes `have..` of `f`, appending to the file and the hasher. Returns the bytes on disk afterwards. */
async function fetchRest(dir: string, f: ModelFile, have: number, hasher: Sha256, deps: DownloadDeps, progress: (n: number) => void): Promise<number> {
  const { disk, signal } = deps;
  const sameOrigin = deps.origin !== undefined && new URL(f.url, deps.origin).origin === deps.origin;
  let received = 0;
  let res: Response;
  try {
    // Cross-origin, `Range` makes the request non-simple (a CORS preflight), so it is sent only when there is something to resume.
    res = await deps.fetch(f.url, { signal, cache: "no-store", headers: have > 0 || sameOrigin ? { Range: `bytes=${have}-` } : {} });
  } catch (e) {
    deps.onRequest?.({ url: f.url, bytes: 0 });
    if (aborted(signal, e)) throw new ModelError("cancelled", "cancelled");
    throw new ModelError("offline", "no connection");
  }
  let at = have;
  if (res.status === 206) {
    const start = Number(/bytes (\d+)-/.exec(res.headers.get("content-range") ?? "")?.[1] ?? NaN);
    if (start !== have) {
      deps.onRequest?.({ url: f.url, bytes: 0 });
      void res.body?.cancel();
      await disk.remove(dir, f.name);
      throw new ModelError("http", "the server sent the wrong part of the file");
    }
  } else if (res.status === 200) {
    at = 0; // the server ignored Range: start the file over
  } else if (res.status === 416) {
    deps.onRequest?.({ url: f.url, bytes: 0 });
    await disk.remove(dir, f.name); // what is on disk does not fit this file: the next try starts over
    throw new ModelError("http", "the server refused the range (HTTP 416)");
  } else {
    deps.onRequest?.({ url: f.url, bytes: 0 });
    void res.body?.cancel();
    throw new ModelError("http", `HTTP ${res.status}`);
  }
  if (at === 0 && have > 0) {
    hasher.reset();
    progress(0);
  }
  if (!res.body) {
    deps.onRequest?.({ url: f.url, bytes: 0 });
    throw new ModelError("http", "empty response");
  }
  let w: FileWriter;
  try {
    w = await disk.writer(dir, f.name, at);
  } catch (e) {
    void res.body.cancel();
    deps.onRequest?.({ url: f.url, bytes: 0 });
    throw isQuota(e) ? new ModelError("quota", "not enough storage space") : new ModelError("io", String(e));
  }
  const reader = res.body.getReader();
  try {
    for (;;) {
      let r: ReadableStreamReadResult<Uint8Array>;
      try {
        r = await reader.read();
      } catch (e) {
        if (aborted(signal, e)) throw new ModelError("cancelled", "cancelled");
        throw new ModelError("offline", "the connection was lost");
      }
      if (r.done) break;
      const chunk = r.value;
      received += chunk.length;
      if (f.bytes > 0 && at + chunk.length > f.bytes) {
        await w.close().catch(() => undefined);
        await disk.remove(dir, f.name);
        throw new ModelError("checksum", `${f.name} is larger than expected`);
      }
      try {
        await w.write(chunk);
      } catch (e) {
        throw isQuota(e) ? new ModelError("quota", "not enough storage space") : new ModelError("io", String(e));
      }
      hasher.update(chunk);
      at += chunk.length;
      progress(at);
      if (signal.aborted) throw new ModelError("cancelled", "cancelled");
    }
  } finally {
    void reader.cancel().catch(() => undefined);
    await w.close().catch(() => undefined);
    deps.onRequest?.({ url: f.url, bytes: received });
  }
  return at;
}
