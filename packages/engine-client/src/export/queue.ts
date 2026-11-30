import type { ExportJob, ExportProgress, ExportResult } from "./types";

export type QueueItemState = "queued" | "running" | "done" | "failed" | "cancelled";

export interface QueueItem {
  /** Order of arrival, from 1. */
  id: number;
  label?: string;
  state: QueueItemState;
  progress: ExportProgress | null;
  result?: ExportResult;
  error?: unknown;
}

/** Several exports, run one at a time in arrival order (EX-03, ADR 0018). The queue panel (T1-06) reads `items`; the dialog follows the running one. */
export interface ExportQueue {
  /** Adds a job; `begin` is called when its turn comes (`engine.export.start(...)` or `engine.export.resume(...)`). Returns the item and its place (1 = runs now). */
  add(begin: () => Promise<ExportJob>, label?: string): { item: QueueItem; place: number };
  /** Cancels a running job (its file is deleted) or drops a waiting one. */
  cancel(id: number): void;
  /** Forgets finished items (done, failed, cancelled). */
  clear(id?: number): void;
  items(): readonly QueueItem[];
  /** The running item, if any. */
  running(): QueueItem | null;
  /** Called after every change (state or progress). Returns the unsubscribe function. */
  subscribe(listener: (items: readonly QueueItem[]) => void): () => void;
}

export function createExportQueue(): ExportQueue {
  let next = 1;
  const items: QueueItem[] = [];
  const begins = new Map<number, () => Promise<ExportJob>>();
  const jobs = new Map<number, ExportJob>();
  const listeners = new Set<(items: readonly QueueItem[]) => void>();
  let busy = false;
  const changed = (): void => { for (const l of listeners) l([...items]); };
  const set = (it: QueueItem, patch: Partial<QueueItem>): void => {
    Object.assign(it, patch);
    changed();
  };

  const pump = async (): Promise<void> => {
    if (busy) return;
    const it = items.find((i) => i.state === "queued");
    if (!it) return;
    busy = true;
    set(it, { state: "running", progress: null });
    try {
      const job = await begins.get(it.id)!();
      jobs.set(it.id, job);
      if ((it.state as QueueItemState) === "cancelled") job.cancel(); // cancelled while it was starting
      job.onProgress((progress) => { if (it.state === "running") set(it, { progress }); });
      const result = await job.result;
      set(it, { state: "done", result });
    } catch (error) {
      const cancelled = (error as { code?: string } | null)?.code === "cancelled" || (it.state as QueueItemState) === "cancelled";
      set(it, cancelled ? { state: "cancelled" } : { state: "failed", error });
    } finally {
      begins.delete(it.id);
      jobs.delete(it.id);
      busy = false;
      void pump();
    }
  };

  return {
    add(begin, label) {
      const item: QueueItem = { id: next++, label, state: "queued", progress: null };
      items.push(item);
      begins.set(item.id, begin);
      const place = items.filter((i) => i.state === "queued" || i.state === "running").length;
      changed();
      void pump();
      return { item, place };
    },
    cancel(id) {
      const it = items.find((i) => i.id === id);
      if (!it) return;
      if (it.state === "queued") {
        begins.delete(id);
        set(it, { state: "cancelled" });
      } else if (it.state === "running") {
        const job = jobs.get(id);
        if (job) job.cancel();
        else it.state = "cancelled"; // still starting: cancelled as soon as the job exists
      }
    },
    clear(id) {
      for (let i = items.length - 1; i >= 0; i--) {
        const it = items[i]!;
        if ((id === undefined || it.id === id) && (it.state === "done" || it.state === "failed" || it.state === "cancelled")) items.splice(i, 1);
      }
      changed();
    },
    items: () => [...items],
    running: () => items.find((i) => i.state === "running") ?? null,
    subscribe(l) {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
  };
}
