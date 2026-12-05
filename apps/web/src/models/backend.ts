/**
 * Where downloaded models live: OPFS through a Worker on the web, `<app data>/models/` through the shell on the desktop. Same shape for both,
 * so the manager (`manager.ts`) does not care. Every request a download makes is reported to `onRequest`, for the network log.
 */
import { ModelFailure, parseModelFailure, type DesktopApi, type NativeModelStore } from "@app/engine-client";
import { ModelError, modelDir, type ModelErrorCode } from "./download";
import { modelFiles, readState, removeStored, storedBytes } from "./opfs";
import type { FromWorker, ToWorker } from "./worker";
import type { ModelEntry } from "@app/engine-client";

export type StoredStatus = "missing" | "partial" | "ready";

export interface DownloadEvents {
  progress(done: number, total: number): void;
  request(url: string, bytes: number): void;
}

export interface ModelBackend {
  state(e: ModelEntry): Promise<{ status: StoredStatus; bytes: number }>;
  /** Rejects with a `ModelError`. */
  download(e: ModelEntry, on: DownloadEvents): Promise<void>;
  cancel(id: string): void;
  remove(id: string): Promise<void>;
  files(e: ModelEntry): Promise<Map<string, Uint8Array | Blob>>;
}

export function webBackend(): ModelBackend {
  let worker: Worker | null = null;
  const pending = new Map<string, { on: DownloadEvents; resolve(): void; reject(e: ModelError): void }>();
  const w = (): Worker => {
    if (worker) return worker;
    worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: "model-download" });
    worker.onmessage = (ev: MessageEvent<FromWorker>) => {
      const m = ev.data;
      const p = pending.get(m.id);
      if (!p) return;
      if (m.type === "progress") p.on.progress(m.done, m.total);
      else if (m.type === "request") p.on.request(m.url, m.bytes);
      else {
        pending.delete(m.id);
        if (m.type === "done") p.resolve();
        else p.reject(new ModelError(m.code as ModelErrorCode, m.message));
      }
    };
    return worker;
  };
  const send = (m: ToWorker) => w().postMessage(m);
  return {
    async state(e) {
      const [s, bytes] = await Promise.all([readState(modelDir(e)), storedBytes(e.id).catch(() => 0)]);
      return { status: s?.ready && s.version === e.version ? "ready" : bytes > 0 ? "partial" : "missing", bytes };
    },
    download: (e, on) => new Promise<void>((resolve, reject) => {
      pending.set(e.id, { on, resolve, reject });
      send({ type: "download", entry: e });
    }),
    cancel: (id) => send({ type: "cancel", id }),
    remove: (id) => removeStored(id),
    files: (e) => modelFiles(modelDir(e), e.files.map((f) => f.name)),
  };
}

/** The shell's file name for a registry name (`safe` in apps/desktop/src-tauri/src/model_store.rs): folders and odd characters become `_`. */
export const nativeName = (n: string): string => n.replace(/[^A-Za-z0-9._-]/g, "_").replace(/^\.+/, "");

export function desktopBackend(models: NativeModelStore, desktop: DesktopApi): ModelBackend {
  const names = (e: ModelEntry) => e.files.map((f) => f.name);
  return {
    async state(e) {
      const s = await models.state(e.id, e.version, names(e));
      return { status: s.status, bytes: s.bytes };
    },
    async download(e, on) {
      try {
        await models.download(e.id, e.version, e.files, { progress: on.progress, request: on.request });
      } catch (err) {
        const f = err instanceof ModelFailure ? err : parseModelFailure(err);
        throw new ModelError(f.code, f.message);
      }
    },
    cancel: (id) => void models.cancel(id),
    remove: (id) => models.remove(id),
    async files(e) {
      const { dir } = await models.state(e.id, e.version, names(e));
      const sep = dir.includes("\\") ? "\\" : "/";
      const out = new Map<string, Blob>();
      for (const n of names(e)) {
        const f = await desktop.fileAt(`${dir}${sep}${nativeName(n)}`);
        if (!f) throw new Error(`model file missing: ${n}`);
        out.set(n, f);
      }
      return out;
    },
  };
}
