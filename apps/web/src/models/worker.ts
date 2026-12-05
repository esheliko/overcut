/// <reference lib="webworker" />
/**
 * Model downloads on the web, off the UI thread (hashing hundreds of MB is real work). One message starts a download, another cancels it.
 * No `reportWorkerNetwork` here: the page records each request as "Your download" in the network log from the `request` messages, once each.
 */
import { ModelError, downloadModel } from "./download";
import { opfsDisk } from "./opfs";
import type { ModelEntry } from "@app/engine-client";

export type ToWorker = { type: "download"; entry: ModelEntry } | { type: "cancel"; id: string };
export type FromWorker =
  | { type: "progress"; id: string; done: number; total: number }
  | { type: "request"; id: string; url: string; bytes: number }
  | { type: "done"; id: string }
  | { type: "error"; id: string; code: string; message: string };

const post = (m: FromWorker) => (self as unknown as Worker).postMessage(m);
const running = new Map<string, AbortController>();

async function free(): Promise<number | null> {
  try {
    const { quota, usage } = await navigator.storage.estimate();
    return quota === undefined || usage === undefined ? null : quota - usage;
  } catch {
    return null;
  }
}

self.onmessage = (ev: MessageEvent<ToWorker>) => {
  const m = ev.data;
  if (m.type === "cancel") {
    running.get(m.id)?.abort();
    return;
  }
  const { entry } = m;
  if (running.has(entry.id)) return;
  const ac = new AbortController();
  running.set(entry.id, ac);
  let last = 0;
  downloadModel(entry, {
    fetch: (u, i) => fetch(u, i),
    disk: opfsDisk,
    signal: ac.signal,
    origin: self.location.origin,
    free,
    onProgress: (p) => {
      const now = Date.now();
      if (now - last < 100 && p.done < p.total) return; // ~10 updates a second is plenty for a progress bar
      last = now;
      post({ type: "progress", id: entry.id, done: p.done, total: p.total });
    },
    onRequest: (r) => post({ type: "request", id: entry.id, url: r.url, bytes: r.bytes }),
  }).then(
    () => post({ type: "done", id: entry.id }),
    (e: unknown) => post({ type: "error", id: entry.id, code: e instanceof ModelError ? e.code : "io", message: e instanceof Error ? e.message : String(e) }),
  ).finally(() => running.delete(entry.id));
};
