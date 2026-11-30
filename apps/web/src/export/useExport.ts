import { createExportQueue, type Engine, type ExportProgress, type ExportResult, type ExportSettings, type QueueItem, type ResumableExport } from "@app/engine-client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isCancel } from "./model";

export type ExportState =
  | { phase: "idle" }
  | { phase: "running"; progress: ExportProgress | null }
  | { phase: "done"; result: ExportResult; file: File }
  | { phase: "failed"; error: unknown };

/**
 * Export jobs of this window: a queue that runs one at a time (EX-03; the queue panel is T1-06), the outcome of the last finished one, and the jobs a
 * reload or a closed tab interrupted (ADR 0018), offered as "Resume export". The dialog shows `state`: the finished job until it is dismissed, else the
 * running one. While anything runs, leaving the page asks first (`beforeunload`).
 */
export function useExport(engine: Engine | null, sources: (sequence: string) => Promise<Record<string, Blob>>, sourcesOf: (media: string[]) => Promise<Record<string, Blob>>, onPhase?: (s: ExportState) => void) {
  const queue = useMemo(() => createExportQueue(), []);
  const [items, setItems] = useState<readonly QueueItem[]>([]);
  const [outcome, setOutcome] = useState<ExportState | null>(null);
  const [resumable, setResumable] = useState<ResumableExport[]>([]);
  const kept = useRef<ExportResult | null>(null);
  const seen = useRef(new Set<number>());
  const alive = useRef(true);
  const cb = useRef(onPhase);
  cb.current = onPhase;

  const discard = useCallback(() => {
    const k = kept.current;
    kept.current = null;
    void k?.remove().catch(() => undefined);
  }, []);

  useEffect(() => queue.subscribe(async (list) => {
    if (!alive.current) return;
    setItems(list);
    for (const it of list) {
      if (seen.current.has(it.id) || (it.state !== "done" && it.state !== "failed" && it.state !== "cancelled")) continue;
      seen.current.add(it.id);
      if (it.state === "done" && it.result) {
        const result = it.result;
        // The desktop's file stays on disk until the person saves it (native Save dialog copies it): do not read gigabytes into the webview.
        const file = engine?.desktop ? new File([], result.fileName, { type: result.mime }) : await result.file().catch(() => new File([], result.fileName, { type: result.mime }));
        if (!alive.current) return;
        discard();
        kept.current = result;
        const s: ExportState = { phase: "done", result, file };
        setOutcome(s);
        cb.current?.(s);
      } else if (it.state === "failed" && !isCancel(it.error)) {
        const s: ExportState = { phase: "failed", error: it.error };
        setOutcome(s);
        cb.current?.(s);
      }
      queue.clear(it.id);
    }
  }), [queue, engine, discard]);

  const running = items.find((i) => i.state === "running") ?? null;
  const queued = items.filter((i) => i.state === "queued").length;
  const active = running !== null || queued > 0;
  const state: ExportState = outcome ?? (running ? { phase: "running", progress: running.progress } : { phase: "idle" });

  // The project is read-only while an export runs (unchanged rule), and the page asks before it is left: closing it would stop the export.
  const wasActive = useRef(false);
  useEffect(() => {
    if (active !== wasActive.current) {
      wasActive.current = active;
      if (active) cb.current?.({ phase: "running", progress: null });
      else if (!outcome) cb.current?.({ phase: "idle" });
    }
    if (!active) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [active, outcome]);

  const refreshResumable = useCallback(async () => {
    if (!engine) return;
    const list = await engine.export.resumable().catch(() => []);
    if (alive.current) setResumable(list);
  }, [engine]);
  useEffect(() => { void refreshResumable(); }, [refreshResumable]);

  /** Adds an export; returns its place in the queue (1 = it starts now). */
  const start = useCallback((sequence: string, settings: Omit<ExportSettings, "sequence" | "sources">, label?: string): number => {
    if (!engine) return 0;
    if (!active) { discard(); setOutcome(null); }
    return queue.add(async () => engine.export.start({ ...settings, sequence, sources: await sources(sequence) }, { label }), label).place;
  }, [engine, sources, queue, active, discard]);

  /** Continues an interrupted export from its last safe segment (or opens its finished file). */
  const resume = useCallback((r: ResumableExport): number => {
    if (!engine) return 0;
    setResumable((list) => list.filter((x) => x.id !== r.id));
    if (!active) { discard(); setOutcome(null); }
    return queue.add(async () => engine.export.resume(r.id, await sourcesOf(r.media)), r.label).place;
  }, [engine, sourcesOf, queue, active, discard]);

  const drop = useCallback((r: ResumableExport) => {
    setResumable((list) => list.filter((x) => x.id !== r.id));
    void engine?.export.discard(r.id).catch(() => undefined);
  }, [engine]);

  const cancel = useCallback(() => { const r = queue.running(); if (r) queue.cancel(r.id); }, [queue]);
  const reset = useCallback(() => { discard(); setOutcome(null); if (!active) cb.current?.({ phase: "idle" }); }, [discard, active]);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; const r = queue.running(); if (r) queue.cancel(r.id); discard(); };
  }, [discard, queue]);

  return { state, start, cancel, reset, queued, active, running: running ? { progress: running.progress } : null, resumable, resume, drop };
}
