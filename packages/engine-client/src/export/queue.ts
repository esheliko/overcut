import type { ExportJob, ExportProgress, ExportResult } from "./types";

/** `pausing`: asked to pause, finishing its segment; `paused`: stopped and stored, `resume` queues it again (T1-06). */
export type QueueItemState = "queued" | "running" | "pausing" | "paused" | "done" | "failed" | "cancelled";

export interface QueueItem {
  /** Order of arrival, from 1. */
  id: number;
  label?: string;
  state: QueueItemState;
  /** The export job's id once it started (the stored job a paused item resumes, or the one to discard). */
  jobId?: string;
  /** True when the running job can pause (stored jobs; not the desktop encoder). */
  canPause?: boolean;
  progress: ExportProgress | null;
  result?: ExportResult;
  error?: unknown;
}

/** Several exports, run one at a time in arrival order (EX-03, ADR 0018). The queue panel (T1-06) reads `items`; the dialog follows the running one. */
export interface ExportQueue {
  /** Adds a job; `begin` is called when its turn comes (`engine.export.start(...)` or `engine.export.resume(...)`). Returns the item and its place (1 = runs now). */
  add(begin: () => Promise<ExportJob>, label?: string, initial?: ExportProgress): { item: QueueItem; place: number };
  /** Cancels a running job (its file is deleted) or drops a waiting one. A paused item becomes `cancelled` (the caller discards its stored job). */
  cancel(id: number): void;
  /** Asks the running job to stop at its next segment end and stay stored; the next waiting job then starts. */
  pause(id: number): void;
  /** Queues a paused item again; `begin` continues it (`engine.export.resume(jobId, sources)`). */
  resume(id: number, begin: () => Promise<ExportJob>): void;
  /** Takes an item that is not running off the list (whatever its state). */
  remove(id: number): void;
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
    set(it, { state: "running", error: undefined });
    try {
      const job = await begins.get(it.id)!();
      jobs.set(it.id, job);
      set(it, { jobId: job.id, canPause: !!job.pause });
      if ((it.state as QueueItemState) === "cancelled") job.cancel(); // cancelled while it was starting
      else if ((it.state as QueueItemState) === "pausing") job.pause?.();
      job.onProgress((progress) => { if (it.state === "running" || it.state === "pausing") set(it, { progress }); });
      const result = await job.result;
      set(it, { state: "done", result });
    } catch (error) {
      const code = (error as { code?: string } | null)?.code;
      const cancelled = code === "cancelled" || (it.state as QueueItemState) === "cancelled";
      set(it, cancelled ? { state: "cancelled" } : code === "paused" ? { state: "paused" } : { state: "failed", error });
    } finally {
      begins.delete(it.id);
      jobs.delete(it.id);
      busy = false;
      void pump();
    }
  };

  return {
    add(begin, label, initial) {
      // `initial`: a resumed job starts at its saved point, so it is never shown at 0% (W1-2).
      const item: QueueItem = { id: next++, label, state: "queued", progress: initial ?? null };
      items.push(item);
      begins.set(item.id, begin);
      const place = items.filter((i) => i.state === "queued" || i.state === "running" || i.state === "pausing").length;
      changed();
      void pump();
      return { item, place };
    },
    cancel(id) {
      const it = items.find((i) => i.id === id);
      if (!it) return;
      if (it.state === "queued" || it.state === "paused") {
        begins.delete(id);
        set(it, { state: "cancelled" });
      } else if (it.state === "running" || it.state === "pausing") {
        const job = jobs.get(id);
        if (job) job.cancel();
        else it.state = "cancelled"; // still starting: cancelled as soon as the job exists
      }
    },
    pause(id) {
      const it = items.find((i) => i.id === id);
      if (it?.state !== "running") return;
      const job = jobs.get(id);
      if (job && !job.pause) return;
      set(it, { state: "pausing" });
      job?.pause?.(); // still starting: paused as soon as the job exists
    },
    resume(id, begin) {
      const it = items.find((i) => i.id === id);
      if (it?.state !== "paused" && it?.state !== "failed") return;
      begins.set(id, begin);
      set(it, { state: "queued" });
      void pump();
    },
    remove(id) {
      const at = items.findIndex((i) => i.id === id);
      const it = items[at];
      if (!it || it.state === "running" || it.state === "pausing") return;
      begins.delete(id);
      items.splice(at, 1);
      changed();
    },
    clear(id) {
      for (let i = items.length - 1; i >= 0; i--) {
        const it = items[i]!;
        if ((id === undefined || it.id === id) && (it.state === "done" || it.state === "failed" || it.state === "cancelled")) items.splice(i, 1);
      }
      changed();
    },
    items: () => [...items],
    running: () => items.find((i) => i.state === "running" || i.state === "pausing") ?? null,
    subscribe(l) {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
  };
}
