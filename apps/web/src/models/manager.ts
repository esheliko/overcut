/**
 * The model manager (M3 T1-02, docs/features/models.md): the registry entries with their state on this device, and the three actions
 * (download, cancel, delete). Nothing is fetched unless `download` is called, and only the Models section calls it, from a click.
 * Also the `ModelStore` features use to ask for a ready model (`modelStore`), and `openModels` to show the section from anywhere.
 */
import { recordNetworkEvent } from "../privacy/networkLog";
import { getDesktop } from "../media/sources";
import { desktopBackend, webBackend, type ModelBackend, type StoredStatus } from "./backend";
import { ModelError, type ModelErrorCode } from "./download";
import { modelRegistry } from "./registry";
import { modelBytes as entryBytes, setModelStore, type ModelEntry, type ModelStore } from "@app/engine-client";

export type ModelStatus = StoredStatus | "checking" | "downloading" | "failed";

export interface ModelView {
  entry: ModelEntry;
  status: ModelStatus;
  /** Bytes of this model on the device (every version). */
  stored: number;
  done: number;
  total: number;
  /** Why the last download stopped (`failed`). `partial` alone means a cancelled or interrupted download, resumable. */
  error?: ModelErrorCode;
}

export function createModelManager(backend: () => ModelBackend, registry: () => readonly ModelEntry[], record: (url: string, bytes: number) => void) {
  let views: readonly ModelView[] = [];
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((l) => l());
  const set = (id: string, patch: Partial<ModelView>) => {
    views = views.map((v) => (v.entry.id === id ? { ...v, ...patch } : v));
    emit();
  };
  const find = (id: string) => views.find((v) => v.entry.id === id);
  const entryOf = (id: string) => find(id)?.entry ?? registry().find((e) => e.id === id);

  async function refresh(): Promise<void> {
    const list = registry();
    views = list.map((entry) => find(entry.id)?.status === "downloading" ? find(entry.id)! : { entry, status: "checking", stored: 0, done: 0, total: entryBytes(entry) });
    emit();
    await Promise.all(list.map(async (entry) => {
      if (find(entry.id)?.status === "downloading") return;
      try {
        const s = await backend().state(entry);
        set(entry.id, { status: s.status, stored: s.bytes, done: s.status === "ready" ? entryBytes(entry) : 0 });
      } catch {
        set(entry.id, { status: "missing", stored: 0 });
      }
    }));
  }

  async function download(id: string): Promise<void> {
    const entry = entryOf(id);
    if (!entry || find(id)?.status === "downloading") return;
    set(id, { status: "downloading", error: undefined, done: find(id)?.done ?? 0, total: entryBytes(entry) });
    try {
      await backend().download(entry, {
        progress: (done, total) => set(id, { done, total }),
        request: (url, bytes) => record(url, bytes),
      });
      const s = await backend().state(entry);
      set(id, { status: s.status, stored: s.bytes, done: entryBytes(entry) });
    } catch (e) {
      const code: ModelErrorCode = e instanceof ModelError ? e.code : "io";
      const s = await backend().state(entry).catch(() => ({ status: "missing" as const, bytes: 0 }));
      set(id, { status: code === "cancelled" ? s.status : "failed", stored: s.bytes, error: code === "cancelled" ? undefined : code });
    }
  }

  async function remove(id: string): Promise<number> {
    const before = find(id)?.stored ?? 0;
    backend().cancel(id);
    await backend().remove(id);
    set(id, { status: "missing", stored: 0, done: 0, error: undefined });
    return before;
  }

  const store: ModelStore = {
    async status(id) {
      const entry = entryOf(id);
      if (!entry) return "missing";
      return (await backend().state(entry)).status;
    },
    async files(id) {
      const entry = entryOf(id);
      if (!entry || (await backend().state(entry)).status !== "ready") throw new Error(`model ${id} is not downloaded`);
      return backend().files(entry);
    },
  };

  return {
    list: () => views,
    subscribe(l: () => void) { listeners.add(l); return () => void listeners.delete(l); },
    refresh,
    download,
    cancel: (id: string) => backend().cancel(id),
    remove,
    store,
  };
}

let chosen: ModelBackend | null = null;
const backend = (): ModelBackend => {
  if (chosen) return chosen;
  const d = getDesktop();
  chosen = d?.models ? desktopBackend(d.models, d) : webBackend();
  return chosen;
};

const absolute = (url: string) => { try { return new URL(url, location.href).href; } catch { return url; } };

export const modelManager = createModelManager(backend, modelRegistry, (url, bytes) => recordNetworkEvent({ url: absolute(url), bytes, initiator: "user-download" }));

/** The `ModelStore` features use (auto captions): is a model on this device, and its files once it is. */
export const modelStore: ModelStore = modelManager.store;
setModelStore(modelStore); // features ask `modelStore()` in engine-client (auto captions); a test hook may replace it later

export const OPEN_MODELS_EVENT = "overcut:open-models";

/** Shows the Models section, e.g. from "Auto captions" when its model is missing; `id` is the model to point at. */
export function openModels(id?: string): void {
  window.dispatchEvent(new CustomEvent(OPEN_MODELS_EVENT, { detail: id ?? null }));
}
