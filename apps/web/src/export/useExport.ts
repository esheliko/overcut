import { createExportQueue, type Engine, type ExportJob, type ExportProgress, type ExportResult, type QueueItem, type ResumableExport } from "@app/engine-client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { audioBitrate, fitsCap, isCancel, learnOvershoot, nextPass, overshootNow, probeOvershoot, probeWindows, setLearnedOvershoot, MAX_PASSES, OVERSHOOT_KEY, PROBE_FLOOR_BPS, PROBE_SECONDS, type Pass, type StartSettings } from "./model";
import { finishedNotice } from "./notify";
import { setLivePicture } from "./LivePicture";
import { withoutSubtitles } from "../subtitles/subtitleModel";
import { usageWait } from "../usage/capture";

export type ExportState =
  | { phase: "idle" }
  | { phase: "running"; progress: ExportProgress | null; /** M5F-1: the first file came out over the platform's cap and is being made again, smaller. */ refit?: { cap: number; size: number } }
  | { phase: "done"; result: ExportResult; file: File; /** M5P-10: the try that made the file (a capped choice), so "Make it smaller" is sized from it. */ pass?: Pass }
  | { phase: "failed"; error: unknown };

/**
 * Export jobs of this window: a queue that runs one at a time (EX-03; the queue panel is T1-06), the outcome of the last finished one, and the jobs a
 * reload or a closed tab interrupted (ADR 0018), offered as "Resume export". The dialog shows `state`: the finished job until it is dismissed, else the
 * running one. While anything runs, leaving the page asks first (`beforeunload`).
 */
/** Pointer, wheel and key input that means the person is using the app: the running export leaves room for the UI for this long (R-04). */
const INTERACTIVE_MS = 800;

/**
 * M5F-1: a job whose finished file must fit `capBytes`. The software encoder overshoots the bitrate it is asked for (up to +45 %), so the file is measured
 * when it is done: over the cap, it is thrown away and made once more at the bitrate scaled by cap / size (`refitVideoBps`), said in plain words while it
 * runs (`onRefit`). The result of the second try is handed over whatever its size; the dialog then offers "Make it smaller" when it still does not fit.
 */
function capJob(first: ExportJob, capBytes: number, again: (pass: Pass) => Promise<ExportJob>, base: { videoBitrate?: number; audioBitrate?: number; width?: number; height?: number }, seconds: number, onRefit: (r: { cap: number; size: number }) => void, note: (r: ExportResult, p: Pass) => void, ceilingBytes?: number): ExportJob {
  let cur = first;
  let stopped = false;
  const progress = new Set<(p: ExportProgress) => void>();
  const picture = new Set<(b: ImageBitmap) => void>();
  let offs: Array<() => void> = [];
  const attach = (j: ExportJob) => {
    for (const o of offs) o();
    offs = [j.onProgress((p) => { for (const l of progress) l(p); })];
    if (j.onPicture) offs.push(j.onPicture((b) => { const a = picture.values().next().value; if (a) a(b); else b.close(); }));
  };
  attach(first);
  const result = (async () => {
    const r0 = await first.result;
    let best = { r: r0, pass: { videoBps: base.videoBitrate ?? 0, width: base.width, height: base.height } as Pass };
    if (stopped || !base.videoBitrate) return r0;
    note(r0, best.pass);
    // M5 lane AI: remember how far this device's encoder overshot, so the next capped choice aims under the cap on its first try.
    try {
      const next = learnOvershoot(overshootNow(), r0.fileBytes, base.videoBitrate, base.audioBitrate ?? audioBitrate("aac"), seconds);
      setLearnedOvershoot(next);
      localStorage.setItem(OVERSHOOT_KEY, String(next));
    } catch { /* storage unavailable: the allowance just lives until reload */ }
    try {
      // M5P-10: up to MAX_PASSES tries in all. Each is sized from the file before it and the bitrate that file was made with; the smallest file is kept, so the
      // outcome is never bigger than an earlier try. The third try also lowers the picture size.
      let last = best;
      for (let n = 2; n <= MAX_PASSES && !stopped && !fitsCap(best.r.fileBytes, capBytes); n++) {
        onRefit({ cap: capBytes, size: best.r.fileBytes });
        const pass = nextPass(last.pass, last.r.fileBytes, capBytes, base.audioBitrate ?? audioBitrate("aac"), seconds, { resize: n === MAX_PASSES, ceilingBytes });
        const next = await again(pass);
        if (stopped) { next.cancel(); }
        cur = next;
        attach(next);
        const nr = await next.result;
        last = { r: nr, pass };
        if (nr.fileBytes < best.r.fileBytes) { await best.r.remove().catch(() => undefined); best = last; } else await nr.remove().catch(() => undefined);
      }
    } catch (e) { await best.r.remove().catch(() => undefined); throw e; }
    note(best.r, best.pass);
    return best.r;
  })();
  return {
    id: first.id,
    onProgress: (l) => { progress.add(l); return () => { progress.delete(l); }; },
    cancel: () => { stopped = true; cur.cancel(); },
    pause: first.pause ? () => cur.pause?.() : undefined,
    yieldTo: (ms) => cur.yieldTo?.(ms),
    onPicture: (l) => { picture.add(l); return () => { picture.delete(l); }; },
    result,
  };
}

/**
 * M5 lane AK (FU-33): on a device that has not measured its encoder yet (nothing stored under `OVERSHOOT_KEY`), a capped export first encodes two short windows
 * of the project at the real bitrate and size and measures what the encoder made of them (`probeOvershoot`). The worst of the two sets the allowance
 * and the bitrate of the real first try. Any failure or a project too short to be worth it returns the settings as they were.
 * Every backend that exports through `engine.export.start` gets it (browser WebCodecs and the native shells alike); a backend that reports bytes while
 * encoding could check the real file mid-way, but none does yet.
 */
async function probedBitrate(run: (s: StartSettings) => Promise<ExportJob>, settings: StartSettings, seconds: number, fps: number): Promise<number | null> {
  try { if (typeof localStorage === "undefined" || localStorage.getItem(OVERSHOOT_KEY) !== null) return null; } catch { return null; }
  const bps = settings.videoBitrate;
  if (!bps || bps <= PROBE_FLOOR_BPS) return null;
  const from = settings.range?.startFrame ?? 0;
  let worst = 1;
  for (const w of probeWindows(seconds, fps)) {
    const job = await run({ ...settings, range: { startFrame: from + w.startFrame, endFrame: from + w.endFrame } });
    const r = await job.result;
    worst = Math.max(worst, probeOvershoot(r.fileBytes, bps, settings.audioBitrate ?? audioBitrate("aac"), PROBE_SECONDS));
    await r.remove().catch(() => undefined);
  }
  if (worst <= 1) return null;
  setLearnedOvershoot(worst);
  try { localStorage.setItem(OVERSHOOT_KEY, String(worst)); } catch { /* storage unavailable: the allowance just lives until reload */ }
  return Math.max(100_000, Math.round(bps / worst));
}

export function useExport(engine: Engine | null, sources: (sequence: string) => Promise<Record<string, Blob>>, sourcesOf: (media: string[]) => Promise<Record<string, Blob>>, onPhase?: (s: ExportState) => void) {
  const queue = useMemo(() => createExportQueue(), []);
  const [items, setItems] = useState<readonly QueueItem[]>([]);
  const [outcome, setOutcome] = useState<ExportState | null>(null);
  /** Queue items being made again because the first file was over its cap (M5F-1). */
  const [refits, setRefits] = useState<Record<number, { cap: number; size: number }>>({});
  const [resumable, setResumable] = useState<ResumableExport[]>([]);
  const kept = useRef<ExportResult | null>(null);
  /** The bitrate and size each capped file was made at (M5P-10). */
  const passes = useRef(new WeakMap<ExportResult, Pass>());
  /** Finished files waiting in the queue panel (a second export finished while the first was still shown), by queue item id. */
  const waiting = useRef(new Map<number, ExportResult>());
  const seen = useRef(new Set<number>());
  /** When each job was first seen (the usage log's export wait runs from there to done, failed or cancelled). */
  const firstSeen = useRef(new Map<number, number>());
  const jobs = useRef(new Map<number, ExportJob>());
  const alive = useRef(true);
  const cb = useRef(onPhase);
  cb.current = onPhase;

  const discard = useCallback(() => {
    const k = kept.current;
    kept.current = null;
    void k?.remove().catch(() => undefined);
  }, []);

  const showing = useRef(false);
  showing.current = outcome !== null;
  /** Shows a finished job in the dialog (the done view), freeing the file shown before. */
  const showDone = useCallback(async (result: ExportResult) => {
    // The desktop's file stays on disk until the person saves it (native Save dialog copies it): do not read gigabytes into the webview.
    const file = engine?.desktop ? new File([], result.fileName, { type: result.mime }) : await result.file().catch(() => new File([], result.fileName, { type: result.mime }));
    if (!alive.current) return;
    discard();
    kept.current = result;
    const s: ExportState = { phase: "done", result, file, pass: passes.current.get(result) };
    setOutcome(s);
    cb.current?.(s);
  }, [engine, discard]);

  const refreshResumable = useCallback(async () => {
    if (!engine) return;
    const list = await engine.export.resumable().catch(() => []);
    if (alive.current) setResumable(list);
  }, [engine]);

  useEffect(() => queue.subscribe(async (list) => {
    if (!alive.current) return;
    setItems(list);
    for (const it of list) {
      if (!firstSeen.current.has(it.id)) firstSeen.current.set(it.id, performance.now());
      if (seen.current.has(it.id) || (it.state !== "done" && it.state !== "failed" && it.state !== "cancelled" && it.state !== "paused")) continue;
      seen.current.add(it.id);
      const began = firstSeen.current.get(it.id)!;
      firstSeen.current.delete(it.id);
      if (it.state !== "paused") usageWait(it.state === "done" ? "export" : it.state === "cancelled" || isCancel(it.error) ? "export-cancelled" : "export-failed", performance.now() - began);
      jobs.current.delete(it.id);
      if (it.state === "paused") {
        // A paused job is a stored job like one a reload interrupted: it moves to the "Resume" list (ADR 0018), which survives a reload too.
        queue.remove(it.id);
        void refreshResumable();
        continue;
      }
      if (it.state === "done" && it.result) {
        finishedNotice(it.label, true);
        if (showing.current) { waiting.current.set(it.id, it.result); continue; } // stays in the panel until the person opens it
        queue.remove(it.id);
        await showDone(it.result);
        continue;
      }
      if (it.state === "failed" && !isCancel(it.error)) {
        if (hiddenRun.current || document.visibilityState === "hidden") { void refreshResumable(); queue.remove(it.id); continue; } // died in the background: resumed on return (MB-06)
        finishedNotice(it.label, false);
        if (showing.current) continue; // listed as failed in the panel
        const s: ExportState = { phase: "failed", error: it.error };
        setOutcome(s);
        cb.current?.(s);
      }
      queue.remove(it.id);
    }
  }), [queue, showDone, refreshResumable]);

  // M5 MB-06: a phone may freeze or kill the page while it is in the background (Android Chrome, iOS Safari). The export keeps going where the browser lets
  // it run; where it did not survive, the stored job (segment checkpoints, ADR 0018) is continued from its last finished segment when the person is back:
  // never restarted from 0, never lost. `hiddenRun` marks "an export was running when the page went away"; a failure in that window is not shown as a
  // failure (the job is stored), it is resumed.
  const hiddenRun = useRef(false);
  const itemsRef = useRef<readonly QueueItem[]>([]);
  itemsRef.current = items;
  const resumeRef = useRef<(r: ResumableExport) => number>(() => 0);
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === "hidden") {
        hiddenRun.current = itemsRef.current.some((i) => i.state === "running" || i.state === "queued" || i.state === "pausing");
        return;
      }
      if (!hiddenRun.current) return;
      hiddenRun.current = false;
      // Back in front: after the browser had a moment to settle, a job still running is left alone; one that stopped is continued.
      window.setTimeout(() => {
        if (!alive.current || itemsRef.current.some((i) => i.state === "running" || i.state === "queued" || i.state === "pausing")) return;
        void engine?.export.resumable().then((list) => {
          const r = list.find((x) => !x.done);
          if (r && alive.current && !itemsRef.current.some((i) => i.state === "running" || i.state === "queued")) { setOutcome(null); resumeRef.current(r); }
        }).catch(() => undefined);
      }, 600);
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [engine]);

  // R-04: while the person scrubs, taps or types, the running export steps aside (a short gap after each frame) so the UI stays smooth.
  useEffect(() => {
    const on = () => { for (const j of jobs.current.values()) j.yieldTo?.(INTERACTIVE_MS); };
    const opts = { passive: true, capture: true } as const;
    const move = (e: PointerEvent) => { if (e.buttons) on(); };
    window.addEventListener("pointerdown", on, opts);
    window.addEventListener("pointermove", move, opts);
    window.addEventListener("wheel", on, opts);
    window.addEventListener("keydown", on, opts);
    return () => {
      window.removeEventListener("pointerdown", on, opts);
      window.removeEventListener("pointermove", move, opts);
      window.removeEventListener("wheel", on, opts);
      window.removeEventListener("keydown", on, opts);
    };
  }, []);

  const running = items.find((i) => i.state === "running" || i.state === "pausing") ?? null;
  const queued = items.filter((i) => i.state === "queued").length;
  const active = running !== null || queued > 0;
  const state: ExportState = outcome ?? (running ? { phase: "running", progress: running.progress, ...(refits[running.id] ? { refit: refits[running.id] } : null) } : { phase: "idle" });

  // The page asks before it is left: closing it would stop the export. (Editing stays open: each job exports its own snapshot, FD-3.)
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

  useEffect(() => { void refreshResumable(); }, [refreshResumable]);
  const track = useCallback((id: () => number, job: ExportJob): ExportJob => {
    jobs.current.set(id(), job);
    // T2-06: the frame it is on, about once a second; cleared when it ends (whatever the outcome).
    const off = job.onPicture?.((b) => setLivePicture(b));
    void job.result.catch(() => undefined).finally(() => { off?.(); setLivePicture(null); });
    return job;
  }, []);

  /** Adds an export; returns its place in the queue (1 = it starts now). */
  const start = useCallback((sequence: string, { burnSubtitles, capBytes, ceilingBytes, ...settings }: StartSettings, label?: string, seconds = 0): number => {
    if (!engine) return 0;
    if (!active) { discard(); setOutcome(null); }
    let id = 0;
    // The project and its files as they are now (FD-3): editing goes on while exports run or wait, and a queued export still makes what was on screen when Export was pressed.
    // W2A-3: "Burn in subtitles" off exports the snapshot with its subtitle tracks hidden (an export option, never written to the project).
    const project = burnSubtitles === false ? engine.editing.project().then(withoutSubtitles) : engine.editing.project();
    const files = sources(sequence);
    project.catch(() => undefined); files.catch(() => undefined); // read when the job starts; a job cancelled before then never awaits them
    const run = async (s: typeof settings) => engine.export.start({ ...s, sequence, sources: await files }, { label, project: await project });
    const r = queue.add(async () => {
      let first = settings;
      if (capBytes && !settings.audioOnly) {
        const rate = settings.frameRate ?? (await project).sequences.find((q) => q.id === sequence)?.frame_rate ?? (await project).sequences[0]?.frame_rate;
        const bps = await probedBitrate(run, settings, seconds, rate ? rate.num / rate.den : 0).catch(() => null);
        if (bps) first = { ...settings, videoBitrate: bps };
      }
      const job = await run(first);
      // M5F-1: a capped choice (WhatsApp, Discord) is checked when it is made and made again once, smaller, if it came out over its cap.
      return track(() => id, capBytes && !settings.audioOnly ? capJob(job, capBytes, (p) => run({ ...settings, videoBitrate: p.videoBps, ...(p.width && p.height ? { width: p.width, height: p.height } : null) }), settings, seconds, (info) => setRefits((m) => ({ ...m, [id]: info })), (r, p) => passes.current.set(r, p), ceilingBytes) : job);
    }, label);
    id = r.item.id;
    return r.place;
  }, [engine, sources, queue, active, discard, track]);

  /** Continues an interrupted export from its last safe segment (or opens its finished file). */
  const resume = useCallback((r: ResumableExport): number => {
    if (!engine) return 0;
    setResumable((list) => list.filter((x) => x.id !== r.id));
    if (!active) { discard(); setOutcome(null); }
    let id = 0;
    const at: ExportProgress = { framesDone: r.safeFrames, totalFrames: r.totalFrames, fraction: r.safeFrames / Math.max(1, r.totalFrames), elapsedMs: 0, etaMs: null, fps: 0, phase: "encoding", resumedFrom: r.safeFrames };
    const added = queue.add(async () => track(() => id, await engine.export.resume(r.id, await sourcesOf(r.media))), r.label, r.done ? undefined : at);
    id = added.item.id;
    return added.place;
  }, [engine, sourcesOf, queue, active, discard, track]);

  resumeRef.current = resume;
  const drop = useCallback((r: ResumableExport) => {
    setResumable((list) => list.filter((x) => x.id !== r.id));
    void engine?.export.discard(r.id).catch(() => undefined);
  }, [engine]);

  const cancel = useCallback(() => { const r = queue.running(); if (r) queue.cancel(r.id); }, [queue]);
  /** The queue panel's buttons (T1-06). */
  const pause = useCallback((id: number) => queue.pause(id), [queue]);
  const cancelItem = useCallback((id: number) => queue.cancel(id), [queue]);
  const remove = useCallback((id: number) => {
    const done = waiting.current.get(id);
    waiting.current.delete(id);
    void done?.remove().catch(() => undefined);
    queue.remove(id);
  }, [queue]);
  const open = useCallback((id: number) => {
    const done = waiting.current.get(id);
    waiting.current.delete(id);
    queue.remove(id);
    if (done) void showDone(done);
  }, [queue, showDone]);
  const reset = useCallback(() => { discard(); setOutcome(null); if (!active) cb.current?.({ phase: "idle" }); }, [discard, active]);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; const r = queue.running(); if (r) queue.cancel(r.id); discard(); for (const d of waiting.current.values()) void d.remove().catch(() => undefined); };
  }, [discard, queue]);

  return { state, start, cancel, reset, queued, active, running: running ? { progress: running.progress } : null, resumable, resume, drop, items, pause, cancelItem, remove, open };
}
