/** Export (M1-035): the top-bar button and the progress chip; the dialog (full-screen sheet on a phone, modal on a desktop) loads on first use (ExportDialogView.tsx). Logic lives in model.ts, useExport.ts, deliver.ts. */
import { ExportError, sequenceHasPicture, type Engine } from "@app/engine-client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { announce } from "../a11y/announcer";
import { COMMAND_EVENT, EXPORT_EVENT } from "../commands/palette";
import type { Command } from "../commands/registry";
import { fitToVideoPlan } from "../timeline/fitMusic";
import { withKey } from "../commands/keymap";
import { useI18n } from "../i18n";
import { Icon } from "../icons";
import { TICKS } from "../media/plan";
import { sequenceView } from "../PreviewPanel";
import { useProjectStore, useStore } from "../store/projectStore";
import { gapSelection, pictureGaps } from "../timeline/gaps";
import { buildScene } from "../timeline/scene";
import { jobLabel, warnGaps, type Source } from "./model";
import { adoptedNotice } from "../canvas";
import { postNotice } from "../layout/notices";
import { CANVAS_EVENT } from "../inspector/Inspector";
import { setNotifyTexts } from "./notify";
import type { QueueRow } from "./QueuePanel";
import { useExport, type ExportState } from "./useExport";
import { makeSidecar, projectCues } from "../subtitles/subtitleModel";

const importView = () => import("./ExportDialogView");
type View = Awaited<ReturnType<typeof importView>>;
/** The dialog module once it has loaded. Kept here, not behind React.lazy: a lazy component suspends for a tick even when its chunk is already in, and React holds a suspended reveal back for 300 ms (the "export opens late" of UX r11). */
let loadedView: View | null = null;
const loadView = (): Promise<View> => importView().then((m) => (loadedView = m));
const warmed = new Set<string>();
/** Projects whose canvas toast was shown this session (M2.1-UX-15: once). */
const canvasSaid = new Set<string>();


/** Media the project uses whose file this device cannot read right now (missing, or the browser is waiting for permission), by id, and the app's one-click way to get them back ("Allow access" / "Locate files"). */
export interface OfflineMedia { ids: ReadonlyMap<string, string>; reconnect(): void }

export function ExportControl({ engine, fileOf, projectName, offline }: { engine: Engine | null; fileOf(id: string): Promise<File | null>; projectName?: string | null; offline?: OfflineMedia }) {
  const { t, locale } = useI18n();
  const store = useStore();
  const project = useProjectStore((s) => s.main ?? s.project); // the main sequence even while a nested clip is open (M4 T2-03)
  const playhead = useProjectStore((s) => s.playhead);
  const view = sequenceView(project);
  const sidecar = useMemo(() => makeSidecar(engine, projectCues(project)), [engine, project]);
  const inOut = project?.sequences[0]?.range ?? null;
  const rangeStart = inOut ? Math.max(0, inOut.start) / TICKS : null;
  const rangeEnd = inOut ? Math.min(view.endTicks, inOut.end) / TICKS : null;
  const src: Source | null = useMemo(
    () => (view.has ? {
      width: view.size.width, height: view.size.height, fps: view.rate.num / view.rate.den, seconds: view.endTicks / TICKS,
      ...(projectName ? { name: projectName } : null),
      ...(rangeStart !== null && rangeEnd !== null && rangeEnd > rangeStart ? { range: { start: rangeStart, end: rangeEnd } } : null), // W3-5: picture exports default to it
    } : null),
    [projectName, view.has, view.size.width, view.size.height, view.rate.num, view.rate.den, view.endTicks, rangeStart, rangeEnd],
  );
  const [open, setOpen] = useState(false);
  const [, loaded] = useState(0);
  // What the dialog warns about (worked out only while it is open): black gaps in the picture, and clips whose file cannot be read (an encode would fail at the end).
  // UX r17 (M2.1-UX-17): a black tail under 0.25 s (sound a little longer than the picture) is not worth a warning.
  // M2.1-UX-34 (c): a warned gap at the very end that is sound running past the pictures is fixed right here by "Trim to the video".
  // T2-07: a project with no picture (a podcast, a voice memo) exports sound only; its "black gaps" are not worth a warning.
  const soundOnly = useMemo(() => { const seq = project?.sequences[0]; return !!project && !!seq && view.has && !sequenceHasPicture(project, seq); }, [project, view.has]);
  const { gaps, music } = useMemo(() => {
    if (!open || soundOnly) return { gaps: [], music: false };
    const scene = buildScene(project), gaps = warnGaps(pictureGaps(scene), scene.endSec);
    return { gaps, music: gaps.some((g) => g.end >= scene.endSec - 1e-6) && fitToVideoPlan(scene, null).ops.length > 0 };
  }, [open, project, soundOnly]);
  const fitMusic = useCallback(() => {
    window.dispatchEvent(new CustomEvent<Command>(COMMAND_EVENT, { detail: { c: "fitToVideo", all: true } })); // the timeline's command: one edit, one undo step, its note
    announce(t("export.gap.fitted"));
  }, [t]);
  const needFile = useMemo(() => {
    if (!open || !offline || offline.ids.size === 0) return 0;
    let n = 0;
    for (const tr of project?.sequences[0]?.tracks ?? []) for (const c of tr.clips) if (offline.ids.has(c.media)) n += 1;
    return n;
  }, [open, offline, project]);
  const showGap = useCallback(() => {
    const first = gaps[0];
    setOpen(false);
    if (!first || !src) return;
    store.setPlayhead(Math.max(0, Math.round(first.start * src.fps)));
    gapSelection.set(first); // T2-06: the gap is selected, so Delete closes it
    announce(t("export.gap.shown"));
  }, [gaps, store, src, t]);
  // Opened before the chunk was here (a cold first click): fetch it, then draw the dialog.
  useEffect(() => { if (open && !loadedView) void loadView().then(() => loaded((n) => n + 1)); }, [open]);
  /** Loads the dialog chunk and asks the browser which formats it can encode (once per size and rate), so the dialog opens ready. */
  const warm = useCallback(() => {
    if (!src) return;
    const key = `${src.width}x${src.height}@${src.fps}`;
    if (warmed.has(key)) return;
    warmed.add(key);
    void loadView().then((m) => m.prefetchExportProbe(src)).catch(() => warmed.delete(key));
  }, [src]);
  // The dialog's code is fetched once the engine is up and the browser is idle (before any clip exists), so the first Export click has nothing left to download.
  useEffect(() => {
    if (!engine) return;
    const w = window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (h: number) => void };
    const go = () => void loadView().catch(() => undefined);
    if (w.requestIdleCallback) { const h = w.requestIdleCallback(go, { timeout: 3000 }); return () => w.cancelIdleCallback?.(h); }
    const h = window.setTimeout(go, 2000);
    return () => window.clearTimeout(h);
  }, [engine]);
  // Idle after the first clip lands: by the time the button is pressed the chunk and the answers are already here.
  useEffect(() => {
    if (!src || !engine) return;
    const w = window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (h: number) => void };
    if (w.requestIdleCallback) { const h = w.requestIdleCallback(warm, { timeout: 800 }); return () => w.cancelIdleCallback?.(h); }
    const h = window.setTimeout(warm, 600);
    return () => window.clearTimeout(h);
  }, [src, engine, warm]);
  const openRef = useRef(false);
  openRef.current = open;
  // The `app.export` command (Ctrl/Cmd+E, the palette): the same as pressing the button; with nothing to export it says so.
  useEffect(() => {
    const on = () => { if (!engine || !src) announce(t("export.needClip")); else setOpen(true); };
    window.addEventListener(EXPORT_EVENT, on);
    return () => window.removeEventListener(EXPORT_EVENT, on);
  }, [engine, src, t]);

  const sources = useCallback(async (sequence: string): Promise<Record<string, Blob>> => {
    const p = store.getState().project;
    const seq = p?.sequences.find((s) => s.id === sequence);
    const out: Record<string, Blob> = {};
    // Titles and subtitles (text clips) have no file to read (M3: before this, any title made the dialog's export fail with media_unavailable).
    for (const id of new Set(seq?.tracks.flatMap((tr) => tr.clips.filter((c) => !c.text).map((c) => c.media)))) {
      const f = await fileOf(id);
      if (!f) throw new ExportError("media_unavailable", "A clip's file is not available.");
      out[id] = f;
    }
    return out;
  }, [store, fileOf]);

  const sourcesOf = useCallback(async (media: string[]): Promise<Record<string, Blob>> => {
    const out: Record<string, Blob> = {};
    for (const id of media) {
      const f = await fileOf(id);
      if (!f) throw new ExportError("media_unavailable", "A clip's file is not available.");
      out[id] = f;
    }
    return out;
  }, [fileOf]);

  const onPhase = useCallback((s: ExportState) => {
    if (s.phase === "done" || s.phase === "failed") {
      if (!openRef.current) setOpen(true); // finished while the dialog was tucked away: bring it back, the file needs saving
      announce(s.phase === "done" ? t("export.announce.done") : t("export.announce.failed"), s.phase === "failed" ? "assertive" : "polite");
    }
  }, [store, t]);
  const ex = useExport(engine, sources, sourcesOf, onPhase);
  const running = ex.running;
  const percent = running?.progress ? Math.floor(running.progress.fraction * 100) : 0;
  // Editing stays open while exports run or wait (FD-3, docs/features/export.md "Editing while exporting"): each job exports the project snapshot taken when Export was pressed.
  // "Added to the export queue (2nd)": the dialog tucks away so the note and the progress chip are both in view.
  // UX r17 (M2.1-UX-15): the first picture sets the canvas; say so once, with a way to change it (the Canvas dialog). Not on later imports, not when
  // the shape did not change, not for an opened project, and once per project per session (an undo and redo of the import does not say it again).
  const before = useRef(project);
  useEffect(() => {
    const said = adoptedNotice(before.current, project);
    before.current = project;
    if (!said || !project || canvasSaid.has(project.id)) return;
    canvasSaid.add(project.id);
    const m = t("export.canvasSet", said);
    announce(m);
    // One notice at a time (M2.1-UX-30): the app's queue shows it, its 5 s counted from when it shows.
    postNotice({ key: "canvas", text: m, ms: 4000, testid: "canvas-toast", action: { label: t("export.canvasSet.change"), testid: "canvas-toast-change", run: () => window.dispatchEvent(new Event(CANVAS_EVENT)) } });
  }, [project, t]);
  const queued = (place: number) => {
    if (place <= 1) return;
    setOpen(false);
    const msg = t("export.queued", { place });
    postNotice({ key: "export-queue", text: msg, ms: 4000, testid: "export-toast" });
    announce(msg);
  };
  const resumeFirst = ex.resumable[0] ?? null;

  // Say the progress every quarter, not every update (a screen reader would never finish a sentence).
  const spoken = useRef(0);
  useEffect(() => {
    if (!running) { spoken.current = 0; return; }
    const q = Math.floor(percent / 25) * 25;
    if (q > spoken.current) { spoken.current = q; announce(t("export.announce.progress", { percent: q })); }
  }, [running, percent, t]);

  const close = () => { setOpen(false); if (ex.state.phase !== "running") ex.reset(); };
  const resumePercent = resumeFirst ? Math.floor((resumeFirst.safeFrames / Math.max(1, resumeFirst.totalFrames)) * 100) : 0;
  const fps = src?.fps ?? 30;
  const keptSeconds = (frames: number) => Math.floor((frames / fps) * 10) / 10;
  useEffect(() => { setNotifyTexts({ done: t("export.notify.done"), failed: t("export.notify.failed") }); }, [t]);

  // The queue panel (T1-06): this window's exports in order, then the stored ones (paused, or interrupted by a reload) that can be resumed.
  const rows: QueueRow[] = [];
  let place = 1;
  for (const it of ex.items) {
    const percent = it.progress ? Math.floor(it.progress.fraction * 100) : 0;
    if (it.state === "running" || it.state === "pausing") {
      const p = it.progress;
      rows.push({ key: `q${it.id}`, label: it.label, state: it.state, percent, live: true, left: p && p.phase === "encoding" && p.etaMs !== null ? Math.max(1, Math.round(p.etaMs / 1000)) : null, onPause: it.state === "running" && it.canPause ? () => ex.pause(it.id) : undefined, onCancel: () => ex.cancelItem(it.id) });
    } else if (it.state === "queued") rows.push({ key: `q${it.id}`, label: it.label, state: "queued", percent: 0, place: ++place, onCancel: () => ex.cancelItem(it.id) });
    else if (it.state === "done") rows.push({ key: `q${it.id}`, label: it.label, state: "done", percent: 100, onOpen: () => { ex.open(it.id); setOpen(true); }, onRemove: () => ex.remove(it.id) });
    else if (it.state === "failed") rows.push({ key: `q${it.id}`, label: it.label, state: "failed", percent, onRemove: () => ex.remove(it.id) });
  }
  for (const r of ex.resumable) {
    const percent = Math.floor((r.safeFrames / Math.max(1, r.totalFrames)) * 100);
    rows.push(r.done
      ? { key: `r${r.id}`, label: r.label, state: "done", percent: 100, onOpen: () => queued(ex.resume(r)), onRemove: () => ex.drop(r) }
      : { key: `r${r.id}`, label: r.label, state: "paused", percent, onResume: () => queued(ex.resume(r)), onRemove: () => ex.drop(r) });
  }
  // Shown when it says more than the dialog's main view: a second job, or anything besides the one running or the resume card.
  const shown = ex.state.phase === "running" ? rows.filter((r) => r.state === "running" || r.state === "pausing").length : ex.state.phase === "idle" && resumeFirst ? 1 : 0;
  const queuePanel = rows.length > shown ? rows : null;

  return (
    <>
      {running ? (
        <button className="primary export-chip" data-testid="export-chip" onClick={() => setOpen(true)} aria-label={t("export.chip.label", { percent })}>
          <span className="export-chip-bar" style={{ inlineSize: `${percent}%` }} aria-hidden="true" />
          <span className="export-chip-text">{ex.queued > 0 ? t("export.chip.queue", { percent, waiting: ex.queued }) : t("export.chip.text", { percent })}</span>
        </button>
      ) : resumeFirst && ex.state.phase === "idle" ? (
        <button className="primary export-chip" data-testid="export-resume-chip" onClick={() => setOpen(true)} aria-label={t("export.resume.chip.label", { percent: resumePercent })}>
          <Icon name="export" size={18} /><span className="export-chip-text">{t(resumeFirst.done ? "export.resume.chip.done" : "export.resume.chip", { percent: resumePercent })}</span>
        </button>
      ) : (
        <button className="primary" data-testid="export-open" data-guide="export" onPointerEnter={warm} onFocus={warm} onTouchStart={warm} disabled={!engine || !src} title={!src ? t("export.needClip") : withKey(t("export.go"), "app.export")} onClick={() => setOpen(true)}>
          <Icon name="export" size={18} /><span>{t("export.label")}</span>
        </button>
      )}
      {open && src && project && loadedView && (
        <loadedView.Dialog
          src={src}
          soundOnly={soundOnly}
          gaps={{ count: gaps.length, seconds: gaps.reduce((a, g) => a + (g.end - g.start), 0), music }}
          offline={{ clips: needFile, reconnect: offline?.reconnect ?? (() => undefined) }}
          onShowGap={showGap}
          onFitMusic={fitMusic}
          state={ex.state}
          locale={locale}
          onStart={(s) => queued(ex.start(project.sequences[0]!.id, s, jobLabel(s, projectName || t("export.queue.unnamed")), s.range ? (s.range.endFrame - s.range.startFrame) / (s.frameRate ? s.frameRate.num / s.frameRate.den : src.fps) : src.seconds))}
          playhead={playhead}
          resume={resumeFirst && ex.state.phase === "idle" ? { done: resumeFirst.done, percent: resumePercent, seconds: keptSeconds(resumeFirst.safeFrames), label: resumeFirst.label, onResume: () => queued(ex.resume(resumeFirst)), onDiscard: () => ex.drop(resumeFirst) } : null}
          queue={queuePanel}
          sidecar={sidecar}
          onCancel={ex.cancel}
          onBack={ex.reset}
          onClose={close}
          onTuck={() => setOpen(false)}
        />
      )}
    </>
  );
}
