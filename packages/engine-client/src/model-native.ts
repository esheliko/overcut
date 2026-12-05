/**
 * Desktop: downloaded on-device AI models (M3 T1-02, docs/features/models.md), stored by the shell in `<app data>/models/<id>/<version>/`
 * (`models_*` commands, apps/desktop/src-tauri/src/models.rs). The web keeps the same models in OPFS (apps/web/src/models/opfs.ts); both sit
 * behind the same manager in apps/web/src/models. Only `download` touches the network, and only from the person's click.
 */
import type { Invoke } from "./native-media";
import type { Listen } from "./desktop";

export interface NativeModelFile { name: string; url: string; sha256: string; bytes: number }
export interface NativeModelState { status: "missing" | "partial" | "ready"; bytes: number; dir: string }
export type ModelFailureCode = "offline" | "http" | "checksum" | "quota" | "cancelled" | "io";

/** Why a model download stopped (same codes as the web downloader). */
export class ModelFailure extends Error {
  constructor(readonly code: ModelFailureCode, message: string) {
    super(message);
    this.name = "ModelError";
  }
}

const CODES: readonly string[] = ["offline", "http", "checksum", "quota", "cancelled", "io"];

/** The shell rejects with `{"code": ..., "message": ...}`; anything else becomes `io`. */
export function parseModelFailure(e: unknown): ModelFailure {
  const raw = e instanceof Error ? e.message : String(e);
  try {
    const o = JSON.parse(raw) as { code?: unknown; message?: unknown };
    if (typeof o.code === "string") return new ModelFailure((CODES.includes(o.code) ? o.code : "io") as ModelFailureCode, typeof o.message === "string" ? o.message : raw);
  } catch { /* not JSON */ }
  return new ModelFailure("io", raw);
}

export interface NativeModelStore {
  /** What is stored for this model version: status, bytes on disk (every version) and its folder. */
  state(id: string, version: string, names: string[]): Promise<NativeModelState>;
  /** Downloads the missing files, resuming partial ones and checking each SHA-256. Rejects with a `ModelFailure`. */
  download(id: string, version: string, files: NativeModelFile[], on?: { progress?(done: number, total: number): void; request?(url: string, bytes: number): void }): Promise<void>;
  /** Stops a running download (it rejects with `cancelled`; what was fetched stays for a resume). */
  cancel(id: string): Promise<void>;
  /** Deletes every stored version of the model. */
  remove(id: string): Promise<void>;
}

export function createNativeModelStore(invoke: Invoke, listen: Listen): NativeModelStore {
  return {
    state: async (id, version, names) => JSON.parse(await invoke<string>("models_state", { id, version, names })) as NativeModelState,
    async download(id, version, files, on) {
      const offs = await Promise.all([
        listen<[string, number, number]>("overcut://model-progress", (e) => { if (e.payload[0] === id) on?.progress?.(e.payload[1], e.payload[2]); }),
        listen<[string, string, number]>("overcut://model-request", (e) => { if (e.payload[0] === id) on?.request?.(e.payload[1], e.payload[2]); }),
      ]);
      try {
        await invoke<void>("models_download", { id, version, names: files.map((f) => f.name), urls: files.map((f) => f.url), sha256: files.map((f) => f.sha256), bytes: files.map((f) => f.bytes) });
      } catch (e) {
        throw parseModelFailure(e);
      } finally {
        offs.forEach((off) => off());
      }
    },
    cancel: (id) => invoke<void>("models_cancel", { id }),
    remove: async (id) => {
      try { await invoke<void>("models_remove", { id }); } catch (e) { throw parseModelFailure(e); }
    },
  };
}
