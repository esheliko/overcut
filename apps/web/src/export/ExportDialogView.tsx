/** The export dialog itself (settings, progress, done, failed). Loaded on first use so it stays out of the first-load JavaScript. */
import { probeInWorker } from "./probeRemote";
import { LivePicture } from "./LivePicture";
import { rememberFocus } from "../a11y/restoreFocus";
import { mobileDoors, h264Percent, parseH264Failure, probeExportFormats, probeTransparentExport, type DesktopCodecs, type ExportFormatOption, type ExportFormats, type H264FailureCode, type H264Progress } from "@app/engine-client";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { announce } from "../a11y/announcer";
import { useI18n } from "../i18n";
import { useBackClose } from "../layout/backStack";
import { Icon, type IconName } from "../icons";
import { useReturnFocus } from "../a11y/returnFocus";
import { saveFile, shareFile } from "./deliver";
import { dragOut } from "./dragout";
import { copyFile, detectDone } from "./share";
import { canNotify, notifyOn, setNotify } from "./notify";
import { captureFirstFrame } from "../posterSource";
import { getDesktop } from "../media/sources";
import { OPENH264_HOST_URL, recordNetworkEvent } from "../privacy/networkLog";
import { buildCrashReport } from "../errorScreen/crash";
import { ReportActions } from "../errorScreen/ReportActions";
import { setTransparentPreview, transparentPreviewOn } from "../preview/transparentPreview";
import { QUALITIES, PRESET_IDS, mergePresets, presetKey, presetOrder, buildSettings, canOfferH264Download, desktopFormats, describeFailure, errorKey, formatLabelKey, formatNote, estimateLabel, fitsCap, presetEnlarges, noWhatsappSound, nextPass, smallerSize, formatBytes, formatGapSeconds, newEta, stepEta, ETA_MIN_FRACTION, formatClock, fpsSteps, formatFps, inOutRange, firstPreset, hasRemembered, loadRemembered, loadLoudness, loudnessSettings, saveLoudness, LOUDNESS_CHOICES, outputFps, pickFormat, needsBars, presetChoice, presetHint, presetWarnings, resolutionName, resolutionSteps, videoBitrate, saveName, saveRemembered, usableCustom, withoutCap, type Pass, type Choice, type LoudnessChoice, type PresetId, type Source, type StartSettings } from "./model";
import type { ExportState } from "./useExport";
import { QueuePanel, type QueueRow } from "./QueuePanel";
import { ImageSetup, KindTabs, type DialogKind } from "./ImageSetup";
import { AudioSetup } from "./AudioSetup";
import { WaveGlyph } from "./WaveGlyph";
import { Chips } from "./Chips";
import { SidecarActions } from "../subtitles/Sidecar";
import { ChapterActions } from "./ChapterActions";
import type { Sidecar } from "../subtitles/subtitleModel";

const KIND_KEY = "overcut.export.kind";
import "./export.css";

/** The glyph of each preset tile: its shape (landscape, tall, square) or what it is for. */
const PRESET_ICON: Record<PresetId, IconName> = { original: "film", youtube: "ratioLandscape", vertical: "ratioPortrait", x: "video", facebook: "ratioSquare", whatsapp: "share", discord: "upload", small: "smallFile" };

const probes = new Map<string, Promise<ExportFormats>>();
/** The browser's answer for one size and rate, asked once per page (an answer cannot change while the tab lives). */
function probeOnce(width: number, height: number, fps: number): Promise<ExportFormats> {
  const key = `${width}x${height}@${fps.toFixed(3)}`;
  let p = probes.get(key);
  if (!p) probes.set(key, (p = probeInWorker("formats", { width, height, fps }, () => probeExportFormats({ width, height, fps }))));
  return p;
}

const fmtKey = (w: number, h: number, fps: number) => `${w}x${h}@${fps.toFixed(3)}`;

const alphaProbes = new Map<string, Promise<boolean>>();
/** Whether a transparent export works at this size and rate, asked once per page like `probeOnce` (M5P-55: it was asked again on every render of the dialog,
 *  and each answer is a round of `isConfigSupported` calls that can hold the page for tens of milliseconds on a phone). */
function alphaOnce(width: number, height: number, fps: number): Promise<boolean> {
  const key = fmtKey(width, height, fps);
  let p = alphaProbes.get(key);
  if (!p) alphaProbes.set(key, (p = probeInWorker("alpha", { width, height, fps }, () => probeTransparentExport({ width, height, fps }))));
  return p;
}

/** Every size and rate the dialog will ask about for this clip (each preset, and the current choice). */
function probeKeys(src: Source, extra?: Choice): Map<string, [number, number, number]> {
  const m = new Map<string, [number, number, number]>();
  for (const id of PRESET_IDS) { const c = presetChoice(id, src); const f = outputFps(c, src); m.set(fmtKey(c.width, c.height, f), [c.width, c.height, f]); }
  if (extra) { const f = outputFps(extra, src); m.set(fmtKey(extra.width, extra.height, f), [extra.width, extra.height, f]); }
  return m;
}

/** Asks the browser which formats it can encode, ahead of the dialog opening (hover, focus, touch, or idle after the first clip), so the answer is usually there when the dialog appears. Desktop asks its native encoder instead. */
export function prefetchExportProbe(src: Source): void {
  if (getDesktop()) return;
  for (const [, [w, h, f]] of probeKeys(src)) void probeOnce(w, h, f);
  const first = presetChoice(firstPreset(src), src); // the size the dialog most often opens at: its transparency answer is ready too
  void alphaOnce(first.width, first.height, outputFps(first, src));
}


/** A small still of the project as the preview shows it now (the picture on the playhead), or null when the preview has nothing to copy. One copy per dialog: the dialog is on top of it and it cannot change meanwhile. */
function snapshotPreview(): string | null {
  try {
    const c = document.querySelector<HTMLCanvasElement>('[data-testid="preview-canvas"]');
    if (!c || !c.width || !c.height) return null;
    const out = document.createElement("canvas");
    const w = Math.min(480, c.width);
    out.width = w;
    out.height = Math.max(1, Math.round((w * c.height) / c.width));
    const g = out.getContext("2d");
    if (!g) return null;
    g.drawImage(c, 0, 0, out.width, out.height);
    const px = g.getImageData(0, 0, Math.min(8, out.width), Math.min(8, out.height)).data;
    if (!px.some((v, i) => i % 4 !== 3 && v !== 0) && !g.getImageData(out.width >> 1, out.height >> 1, 1, 1).data.some((v, i) => i % 4 !== 3 && v !== 0)) return null; // all black: nothing worth showing
    return out.toDataURL("image/jpeg", 0.72);
  } catch {
    return null;
  }
}

/** The output frame at its real shape (a 9:16 preset is tall), with the project's picture placed inside it as the export will place it (bars where the shape differs). */
function PreviewFrame({ shot, width, height, badge, children, audio, alpha }: { shot: string | null; width: number; height: number; badge?: ReactNode; children?: ReactNode; audio?: boolean; alpha?: boolean }) {
  // A sound-only export (T2-07) has no picture: a waveform stands in for it.
  if (audio) return <div className="ex-frame ex-audio-frame" data-testid="export-frame"><WaveGlyph />{badge}</div>;
  return (
    <div className="ex-frame" data-testid="export-frame" data-alpha={alpha ? "true" : undefined} style={{ aspectRatio: `${width} / ${height}`, "--ar": width / height } as CSSProperties}>
      {shot ? <img src={shot} alt="" draggable={false} /> : <Icon name="film" size={28} />}
      {badge}
      {children}
    </div>
  );
}

/**
 * UX r17 (M2.1-UX-17, audit A-19): Tab and Shift+Tab stay inside the dialog. A modal <dialog> lets focus leave to the page (one stop) before it wraps;
 * here the last stop goes back to the first and the first (or the heading) to the last.
 */
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';
export function trapTab(e: KeyboardEvent<HTMLElement>): void {
  if (e.key !== "Tab" || e.altKey || e.ctrlKey || e.metaKey) return;
  const stops = [...e.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.tabIndex >= 0 && el.getClientRects().length > 0);
  if (stops.length === 0) return;
  const first = stops[0]!;
  const last = stops[stops.length - 1]!;
  const at = document.activeElement;
  const inside = at instanceof Node && e.currentTarget.contains(at) && stops.includes(at as HTMLElement);
  if (e.shiftKey && (at === first || !inside)) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && (at === last || !inside)) { e.preventDefault(); first.focus(); }
}

/** What stands between the person and a good file: black gaps in the picture (a warning), clips whose file is not readable (a blocker). */
/** `music`: the black is sound running past the last picture, which "Trim to the video" removes in one tap (M2.1-UX-34 c). */
export interface DialogGaps { count: number; seconds: number; music?: boolean }
export interface DialogOffline { clips: number; reconnect(): void }

export interface DialogProps {
  src: Source;
  gaps: DialogGaps;
  offline: DialogOffline;
  onShowGap(): void;
  /** Ends the sound with the video (the timeline's "Trim to the video"); the dialog stays open and the warning goes. */
  onFitMusic?(): void;
  state: ExportState;
  locale: string;
  onStart(settings: StartSettings): void;
  /** Project frame under the playhead: where a still frame and a picture range start (M2-032). */
  playhead?: number;
  onCancel(): void;
  onBack(): void;
  onClose(): void;
  onTuck(): void;
  /** An export a reload or a closed tab interrupted (ADR 0018): offered above the settings. */
  resume?: ResumeOffer | null;
  /** The project has no picture (a podcast, a voice memo, a music edit: T2-07): only the sound options are shown. */
  soundOnly?: boolean;
  /** The export queue (T1-06), when it has more to show than the main view. */
  queue?: QueueRow[] | null;
  /** The project's subtitles, offered as a `.srt` / `.vtt` next to a finished video (M3 T2-06); absent without subtitles. */
  sidecar?: Sidecar;
}

/** M2.1-UX-34 (d): "Advanced" opened by the person scrolls into view (its chips were below the fold), smoothly unless motion is reduced. */
function revealAdvanced(el: HTMLElement): void {
  const still = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  requestAnimationFrame(() => el.scrollIntoView?.({ block: "nearest", behavior: still ? "auto" : "smooth" }));
}

/** `seconds`: video already encoded and kept (W1-2). */
export interface ResumeOffer { done: boolean; percent: number; seconds: number; label?: string; onResume(): void; onDiscard(): void }

export function Dialog({ src, gaps, offline, onShowGap, onFitMusic, state, locale, onStart, playhead = 0, onCancel, onBack, onClose, onTuck, resume, queue, sidecar, soundOnly = false }: DialogProps) {
  const { t } = useI18n();
  const ref = useRef<HTMLDialogElement>(null);
  const head = useRef<HTMLHeadingElement>(null);
  const running = state.phase === "running";
  const [shot] = useState<string | null>(snapshotPreview);
  // M5A-28: the sheet's picture for a video is the video's first frame, not wherever the playhead happens to be (stills keep the playhead frame: they export it).
  // At the start there is nothing to fetch; elsewhere the film icon stands in for a moment, never a wrong frame, and the playhead frame is the fallback.
  const [first, setFirst] = useState<string | null | undefined>(playhead > 0 ? undefined : shot);
  useEffect(() => { if (playhead > 0) void captureFirstFrame().then((f) => setFirst(f ?? shot)); }, [playhead, shot]);
  const videoShot = first === undefined ? null : first;
  const lastSettings = useRef<StartSettings | null>(null);
  // While one export runs, "Export another" shows the settings again; pressing Export there queues the new one.
  const [another, setAnother] = useState(false);
  useEffect(() => { if (!running) setAnother(false); }, [running]);
  // Video or pictures (M2-032); remembered like the preset.
  // Sound only (T2-07): a project with no picture exports sound only, so the video and picture choices are not shown at all.
  const [chosenKind, setKindState] = useState<DialogKind>(() => { try { const k = localStorage.getItem(KIND_KEY); return k === "image" || k === "audio" ? k : "video"; } catch { return "video"; } });
  const kind: DialogKind = soundOnly ? "audio" : chosenKind;
  const setKind = (k: DialogKind) => { setKindState(k); try { localStorage.setItem(KIND_KEY, k); } catch { /* not remembered */ } };
  useReturnFocus();

  useEffect(() => {
    const d = ref.current;
    const back = rememberFocus();
    if (d && !d.open) d.showModal();
    return () => { d?.close(); back(); };
  }, []);
  // M3 B-04 (BD-7): the dialog opens on its first control (the dialog's name is read from its heading anyway), not on the heading.
  // A new view after that (progress, done, error, back to settings) starts at its heading, so a screen reader reads where it is.
  const opened = useRef(false);
  useEffect(() => {
    if (!opened.current) {
      opened.current = true;
      const first = [...(ref.current?.querySelector(".export-body")?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].find((el) => el.tabIndex >= 0 && el.getClientRects().length > 0);
      if (first) { first.focus({ preventScroll: true }); return; }
    }
    head.current?.focus({ preventScroll: true });
  }, [state.phase, another]);

  // Esc and the close button: while exporting they tuck the dialog away (the export goes on); otherwise they close it.
  const dismiss = () => (running ? onTuck() : onClose());
  useBackClose(true, dismiss); // Back / swipe-back is the phone's close: a running export goes to the background, as with the X
  const start = (s: StartSettings) => { lastSettings.current = s; setAnother(false); onStart(s); };

  const setup = <>
    {soundOnly ? null : <KindTabs kind={kind} onKind={setKind} />}
    {kind === "image" ? <ImageSetup src={src} playhead={playhead} locale={locale} blocked={offline.clips > 0} shot={shot} onStart={start} />
      : kind === "audio" ? <AudioSetup src={src} locale={locale} blocked={offline.clips > 0} onStart={start} />
      : <Setup src={src} shot={videoShot} locale={locale} gaps={gaps} offline={offline} onShowGap={onShowGap} onFitMusic={onFitMusic} subtitles={Boolean(sidecar)} onStart={start} />}
  </>;
  // M5F-1: the choice's cap, and what "Make it smaller" starts: the next size down at the bitrate the measured file says is needed (a quarter less on top).
  const overCap = (bytes: number, pass?: Pass) => {
    const last = lastSettings.current;
    if (!last?.capBytes || fitsCap(bytes, last.capBytes) || last.audioOnly) return undefined;
    const from: Pass | null = pass ?? (last.videoBitrate ? { videoBps: last.videoBitrate, width: last.width, height: last.height } : null);
    // The next try is sized from the bitrate and size the shown file was really made at (the last try, not the first), one size down, and under the file shown.
    const next = from && from.width && from.height && smallerSize(from.width, from.height) ? nextPass(from, bytes, last.capBytes, last.audioBitrate ?? 192_000, src.seconds, { resize: true, ceilingBytes: bytes }) : null;
    return { cap: last.capBytes, onSmaller: next ? () => start({ ...last, width: next.width, height: next.height, videoBitrate: next.videoBps, ceilingBytes: bytes }) : null };
  };
  const audioJob = Boolean(lastSettings.current?.audioOnly) || (soundOnly && !lastSettings.current);
  let body: ReactNode;
  let title = t(kind === "image" ? "export.image.title" : kind === "audio" ? "export.audio.title" : "export.title");
  if (state.phase === "running" && another) body = <>{setup}</>;
  else if (state.phase === "running") { title = t("export.running.title"); body = <Progress state={state} src={src} shot={videoShot} audio={audioJob} onCancel={onCancel} onTuck={onTuck} onAnother={() => setAnother(true)} />; }
  else if (state.phase === "done") { title = t(state.result.mime.startsWith("audio/") ? "export.audio.doneTitle" : "export.done.title"); body = <Done state={state} src={src} shot={videoShot} locale={locale} onClose={onClose} onAgain={onBack} sidecar={sidecar} over={overCap(state.result.fileBytes, state.pass)} />; }
  else if (state.phase === "failed") { title = t("export.failed.title"); body = <Failed error={state.error} onRetry={() => lastSettings.current && start(lastSettings.current)} onBack={onBack} />; }
  else body = <>{resume && <ResumeCard offer={resume} />}{setup}</>;

  return (
    <dialog ref={ref} className="export-dialog" aria-labelledby="export-title" data-testid="export-dialog" data-phase={state.phase} onCancel={(e) => { e.preventDefault(); dismiss(); }} onKeyDown={trapTab}>
      <div className="export-head">
        <h2 id="export-title" ref={head} tabIndex={-1}>{title}</h2>
        <button className="icon-btn" onClick={dismiss} aria-label={running ? t("export.minimize") : t("export.close")} data-testid="export-close"><Icon name={running ? "minus" : "close"} size={20} /></button>
      </div>
      <div className="export-body">{queue && queue.length > 0 ? <QueuePanel rows={queue} /> : null}{body}</div>
    </dialog>
  );
}

/** "Your last export stopped at 37%": continue it from where it was saved, or throw it away (ADR 0018). */
function ResumeCard({ offer }: { offer: ResumeOffer }) {
  const { t } = useI18n();
  return (
    <div className="ex-alert ex-resume" role="status" data-testid="export-resume">
      <p><strong>{t(offer.done ? "export.resume.doneTitle" : "export.resume.title", { percent: offer.percent })}</strong></p>
      {offer.label ? <p className="ex-resume-name">{offer.label}</p> : null}
      <p className="export-fine">{offer.done ? t("export.resume.doneText") : t("export.resume.text", { seconds: offer.seconds })}</p>
      <div className="ex-resume-actions">
        <button className="primary" onClick={offer.onResume} data-testid="export-resume-go">{t(offer.done ? "export.resume.open" : "export.resume.go")}</button>
        <button className="export-secondary" onClick={offer.onDiscard} data-testid="export-resume-discard">{t("export.resume.discard")}</button>
      </div>
    </div>
  );
}

// ---- 1. settings ----
function Setup({ src: srcAll, shot, locale, gaps, offline, onShowGap, onFitMusic, subtitles, onStart }: { src: Source; shot: string | null; locale: string; gaps: DialogGaps; offline: DialogOffline; onShowGap(): void; onFitMusic?(): void; subtitles: boolean; onStart(s: StartSettings): void }) {
  const { t } = useI18n();
  // M5P-19: "Only In to Out" (off by default: the whole project, as before). On, every figure below is for the marked part: the length, the estimate, the cap.
  const [inOut, setInOut] = useState(false);
  const hasRange = Boolean(srcAll.range && srcAll.range.end > srcAll.range.start);
  const inOutOn = inOut && hasRange;
  const src = useMemo<Source>(() => (inOutOn ? { ...srcAll, seconds: srcAll.range!.end - srcAll.range!.start } : srcAll), [srcAll, inOutOn]);
  // Audit 3 (O25): nothing chosen yet on this device and a tall project: start on TikTok / Shorts (Full HD), what a phone video is made for,
  // not "Original" (a 720p file nobody picked). A remembered choice still wins.
  const remembered = useMemo(() => (!hasRemembered() && firstPreset(src) !== "original" ? { preset: firstPreset(src) } : loadRemembered()) as ReturnType<typeof loadRemembered>, []); // once, when the dialog opens
  const [preset, setPreset] = useState<PresetId | "custom">(() => (remembered.preset === "custom" && !usableCustom(remembered.custom, src) ? "original" : remembered.preset));
  const [custom, setCustom] = useState<Choice>(() => usableCustom(remembered.custom, src) ?? presetChoice("original", src));
  // One object per preset and size, not one per render: the probes below are keyed on it (M5P-55: a fresh object each render re-asked the browser every time).
  const choice = useMemo(() => (preset === "custom" ? custom : presetChoice(preset, src)), [preset, custom, src]);

  // What this device can encode at each preset's size, and at the current choice. Offer only what passes.
  const keys = useMemo(() => [...probeKeys(src, choice).entries()], [src, choice]);
  const [formats, setFormats] = useState<Record<string, ExportFormats>>({});
  // Desktop app: the native encoder decides (not the webview's WebCodecs); asked again after the person enables MP4.
  const desktop = getDesktop();
  const [codecs, setCodecs] = useState<DesktopCodecs | null>(null);
  const [codecRev, setCodecRev] = useState(0);
  useEffect(() => {
    let alive = true;
    if (desktop) {
      void desktop.codecs().then((c) => { if (alive) { setCodecs(c); setFormats(Object.fromEntries(keys.map(([k]) => [k, desktopFormats(c)]))); } })
        .catch(() => { if (alive) { const none: DesktopCodecs = { h264: "none", webm: false, canEnableH264: false }; setCodecs(none); setFormats(Object.fromEntries(keys.map(([k]) => [k, desktopFormats(none)]))); } });
      return () => { alive = false; };
    }
    for (const [k, [w, h, f]] of keys) void probeOnce(w, h, f).then((r) => alive && setFormats((cur) => (cur[k] ? cur : { ...cur, [k]: r })));
    return () => { alive = false; };
  }, [keys, desktop, codecRev]);
  const formatsOf = (c: Choice) => formats[fmtKey(c.width, c.height, outputFps(c, src))];
  const ready = keys.every(([k]) => formats[k]);
  const offeredAll = presetOrder(src).filter((id) => (formatsOf(presetChoice(id, src))?.options.length ?? 0) > 0);
  // Presets that write the same file for this project are one tile; the others are named on it. A remembered merged preset selects its tile.
  const offeredKey = offeredAll.join(",");
  const groups = useMemo(() => mergePresets(offeredKey ? (offeredKey.split(",") as PresetId[]) : [], src), [offeredKey, src]);
  const offered = groups.map((g) => g.id);
  const tileOf = (id: PresetId | "custom"): PresetId | "custom" => (id === "custom" ? id : groups.find((g) => g.id === id || g.same.includes(id))?.id ?? id);

  // A remembered preset this device cannot do any more: fall back to the first it can.
  const firstOffered = offered[0];
  const stillOffered = preset === "custom" || offeredAll.includes(preset);
  useEffect(() => {
    if (ready && !stillOffered && firstOffered) setPreset(firstOffered);
  }, [ready, stillOffered, firstOffered]);

  const fmts = formatsOf(choice);
  const format = fmts ? pickFormat(choice, fmts.options, fmts.auto) : null;
  const edit = (patch: Partial<Choice>) => { setCustom({ ...withoutCap(choice), ...patch }); setPreset("custom"); setShapeOnly(false); }; // any manual change drops a platform's size cap
  // Audit 2 (L2): the tile picked last stays lit when the size or frame rate is changed above it, and its line then says what will be written.
  const [base, setBase] = useState<PresetId>(() => (preset === "custom" ? "original" : preset));
  const [shapeOnly, setShapeOnly] = useState(false); // the custom choice differs from `base` only in size or frame rate (an Advanced change unlights the tile, as before)
  const pickPreset = (id: PresetId) => { setPreset(id); setBase(id); setShapeOnly(false); setCustom(presetChoice(id, src)); };
  /** A size or frame rate chip: when the result is exactly what a tile writes, that tile is picked (1080p on a 720p phone project is the TikTok tile). */
  const editShape = (patch: Partial<Choice>) => {
    const next = { ...withoutCap(choice), ...patch };
    const hit = offeredAll.find((id) => presetKey(presetChoice(id, src)) === presetKey(next));
    if (hit) pickPreset(hit); else { edit(patch); setShapeOnly(preset !== "custom" || shapeOnly); }
  };
  const shape = (c: Choice) => `${c.width}×${c.height}`;
  const letterbox = preset !== "custom" && needsBars(preset, src);
  const advAsked = useRef(false); // the person opened "Advanced" (not a remembered custom preset opening it with the dialog)
  const [loud, setLoud] = useState<LoudnessChoice>(loadLoudness); // T1-09: not part of the preset (changing it keeps the preset and its size cap)
  const [burn, setBurn] = useState(true); // W2A-3: on by default (the cues in the picture, as before); off = a clean video plus the .srt / .vtt on the done card

  // M4 T2-06: "Transparent background" keeps the picture's alpha (WebM VP9). Offered only where this browser's encoder can; the preview shows a checkerboard while it is on.
  const [alphaOk, setAlphaOk] = useState<boolean | null>(desktop ? false : null);
  const [transparent, setTransparent] = useState(() => transparentPreviewOn()); // FD5-3/FP5-7: the choice survives closing the dialog, and the editor preview keeps its checkerboard until it is switched off
  useEffect(() => {
    if (desktop) return;
    let alive = true;
    void alphaOnce(choice.width, choice.height, outputFps(choice, src)).then((ok) => alive && setAlphaOk(ok));
    return () => { alive = false; };
  }, [desktop, choice, src]);
  const alpha = transparent && alphaOk === true;
  useEffect(() => { if (alphaOk === null) return; setTransparentPreview(alpha); }, [alpha, alphaOk]);

  const go = () => {
    if (!format) return;
    saveRemembered(preset === "custom" ? { preset, custom } : { preset });
    saveLoudness(loud);
    const base = buildSettings(choice, src, format);
    const settings = alpha ? { ...base, container: "webm" as const, videoCodec: "vp9" as const, audioCodec: "opus" as const, videoBitrate: videoBitrate(choice, src, "vp9", "opus"), audioBitrate: 128_000, transparent: true } : base;
    const part = inOutOn ? inOutRange(choice, srcAll) : null;
    onStart({ ...settings, ...(part ? { range: part.range } : null), ...loudnessSettings(loud), ...(subtitles ? { burnSubtitles: burn } : {}), ...(choice.capBytes !== undefined && !alpha ? { capBytes: choice.capBytes } : {}) });
  };

  const ofps = outputFps(choice, src);
  const outFps = formatFps(ofps);
  const fmtName = (o: ExportFormatOption) => t(formatLabelKey(o, Boolean(desktop)));
  /** M5P-19: the chip says the container and codec in few words ("WebM (VP9)"); the longer description is its tooltip. */
  const fmtChip = (o: ExportFormatOption) => t(`export.fmtchip.${o.container === "mp4" ? "mp4" : o.id === "webm-av1" ? "webm-av1" : "webm-vp9"}`);
  const fps = formatFps(src.fps);

  // Not answered yet: the final layout's skeleton (same tiles, same footer), so nothing jumps when the answer arrives.
  if (!ready) return (
    <div className="export-skel" role="status" aria-busy="true" data-testid="export-checking">
      <span className="sr-only">{t("export.checking")}</span>
      <div className="export-skel-line" />
      <div className="export-presets" aria-hidden="true">{PRESET_IDS.map((id) => <div key={id} className="export-skel-tile" />)}</div>
      <div className="export-skel-line short" />
      <div className="export-skel-go" />
    </div>
  );
  const notice = desktop && codecs ? <H264Notice codecs={codecs} onEnabled={() => setCodecRev((n) => n + 1)} /> : null;
  if (offered.length === 0) return <>{notice}<p className="export-error" role="alert" data-testid="export-nodevice">{t(desktop ? "export.desktop.noneAtAll" : "export.err.noEncoder")}</p></>;
  return (
    <>
      {notice}
      {offline.clips > 0 && (
        <div className="ex-alert ex-alert-block" role="alert" data-testid="export-offline">
          <p><strong>{t("export.offline.title", { count: offline.clips })}</strong><span>{t("export.offline.text")}</span></p>
          <button type="button" className="export-secondary ex-alert-btn" onClick={offline.reconnect} data-testid="export-reconnect">{t("export.offline.action")}</button>
        </div>
      )}
      {gaps.count > 0 && (
        <div className="ex-alert" role="status" data-testid="export-warning">
          {/* Audit 2 L5: the only black is the music running on after the last picture: say that, not "a gap", which read as something the person broke. */}
          <p><strong>{gaps.count === 1 && gaps.music ? t("export.gap.tail", { seconds: formatGapSeconds(gaps.seconds) }) : t("export.gap.title", { count: gaps.count, seconds: formatGapSeconds(gaps.seconds) })}</strong></p>
          <div className="ex-alert-acts">
            {gaps.music && onFitMusic && <button type="button" className="export-secondary ex-alert-btn" onClick={onFitMusic} data-testid="export-fit-music">{t("export.gap.fitMusic")}</button>}
            <button type="button" className="export-secondary ex-alert-btn" onClick={onShowGap} data-testid="export-show-gap">{t(gaps.count === 1 && gaps.music ? "export.gap.showTail" : "export.gap.show")}</button>
          </div>
        </div>
      )}
      <div className="ex-hero">
        <PreviewFrame shot={shot} width={choice.width} height={choice.height} alpha={alpha} />
        <div className="ex-hero-tx">
          {format && (
            <p className="export-estimate" data-testid="export-estimate" title={t("export.estimate", { size: estimateLabel(choice, src, format, locale), format: fmtName(format) })}>
              <strong>{t("export.estimate.size", { size: estimateLabel(choice, src, format, locale) })}</strong>
              <span className="ex-est-fmt">{fmtName(format)}</span>
            </p>
          )}
          <p className="export-summary" data-testid="export-summary"><strong>{formatClock(src.seconds)}</strong><span title={`${shape(choice)}`}>{resolutionName(Math.min(choice.width, choice.height))} · {t("export.fps.value", { fps: outFps })}</span></p>
          <p className="ex-source">{t("export.summary", { size: `${src.width}×${src.height}`, fps, length: formatClock(src.seconds) })}</p>
        </div>
      </div>
      {/* Lane L (A19, N5, D19): "Where is it going?" comes first, so WhatsApp is on the first screen of a phone; size and frame rate follow. */}
      <fieldset className="export-presets">
        <legend>{t("export.presets")}</legend>
        {groups.map(({ id, same }) => {
          const lit = preset === "custom" ? shapeOnly && tileOf(base) === id : tileOf(preset) === id;
          const hint = lit && preset === "custom" ? { key: "export.preset.yours", values: { size: resolutionName(Math.min(choice.width, choice.height)), fps: outFps } } : presetHint(id, src, locale, format ?? undefined);
          // M5P-22: a tall project's TikTok file is also the YouTube one, but nobody uploads a 9:16 video there as "YouTube 1080p": the line leaves YouTube out.
          const names = same.filter((o) => !(o === "youtube" && src.height > src.width));
          const alias = names.length ? t("export.preset.same", { names: names.map((o) => t(o === "youtube" && Math.min(src.width, src.height) < 1080 && !presetEnlarges(src, 1080) ? "export.preset.youtube.plain" : `export.preset.${o}`)).join(", ") }) : "";
          return (
            <label key={id} className="export-chip-choice" data-checked={lit} title={`${t(`export.preset.${id}`)}: ${t(hint.key, hint.values)}${alias ? `. ${alias}` : ""}`}>
              <input type="radio" name="export-preset" value={id} checked={lit} onChange={() => pickPreset(id)} onClick={() => { if (preset === "custom") pickPreset(id); }} data-testid={`export-preset-${id}`} />
              <span className="ex-ic" aria-hidden="true"><Icon name={PRESET_ICON[id]} size={20} /></span>
              <span className="ex-tx"><strong>{t(`export.preset.${id}`)}</strong><span>{t(hint.key, hint.values)}</span>{alias && <span className="ex-same" data-testid={`export-same-${id}`}>{alias}</span>}</span>
              <span className="ex-check" aria-hidden="true"><Icon name="check" size={12} /></span>
            </label>
          );
        })}
      </fieldset>
      {/* EP-19 (editing polish round 3): size and frame rate are on the first screen; they were under Advanced, at the bottom of a scrolling sheet that
          already looked finished, so people never saw 1080p or 60 fps. Format, quality and loudness stay under Advanced. */}
      <div className="export-fields ex-adv-chips ex-first-chips">
        <Chips label={t("export.field.resolution")} testid="export-resolution" value={`${choice.width}x${choice.height}`} onChange={(v) => { const [w, h] = v.split("x").map(Number); editShape({ width: w!, height: h! }); }}
          options={[
            ...resolutionSteps(src).filter((r) => (formatsOf({ ...choice, width: r.width, height: r.height })?.options.length ?? 1) > 0 || (r.width === choice.width && r.height === choice.height))
              .map((r) => ({ value: `${r.width}x${r.height}`, label: r.project ? t("export.res.same", { name: r.name }) : r.name, title: r.up ? t("export.res.up", { size: shape({ ...choice, ...r }) }) : shape({ ...choice, ...r }) })),
            ...(resolutionSteps(src).some((r) => r.width === choice.width && r.height === choice.height) ? [] : [{ value: `${choice.width}x${choice.height}`, label: shape(choice) }]),
          ]} />
        <Chips label={t("export.field.fps")} testid="export-fps" value={choice.fps === null ? "same" : String(choice.fps)} onChange={(v) => editShape({ fps: v === "same" ? null : Number(v) })}
          options={[
            ...fpsSteps(src.fps).map((f) => (f === null
              ? { value: "same", label: t("export.fps.same", { fps }), title: t("export.fps.value", { fps }) }
              : { value: String(f), label: formatFps(f), title: t("export.fps.value", { fps: formatFps(f) }) })),
            ...(choice.fps !== null && !fpsSteps(src.fps).includes(choice.fps) ? [{ value: String(choice.fps), label: formatFps(choice.fps), title: t("export.fps.value", { fps: formatFps(choice.fps) }) }] : []),
          ]} />
      </div>
      {hasRange && (
        <label className="ex-toggle" data-testid="export-inout-row">
          <input type="checkbox" role="switch" checked={inOutOn} onChange={(e) => setInOut(e.currentTarget.checked)} data-testid="export-inout" aria-describedby="export-inout-hint" />
          <span className="ex-tx"><strong>{t("export.inout")}</strong><span id="export-inout-hint">{inOutOn ? t("export.inout.on", { from: formatClock(srcAll.range!.start), to: formatClock(srcAll.range!.end), length: formatClock(src.seconds) }) : t("export.inout.off", { length: formatClock(srcAll.seconds) })}</span></span>
        </label>
      )}
      {letterbox && <p className="export-note">{t("export.verticalNote")}</p>}
      {subtitles && (
        <label className="ex-toggle" data-testid="export-burn-row">
          <input type="checkbox" role="switch" checked={burn} onChange={(e) => setBurn(e.currentTarget.checked)} data-testid="export-burn" aria-describedby="export-burn-hint" />
          <span className="ex-tx"><strong>{t("export.burn")}</strong><span id="export-burn-hint">{t(burn ? "export.burn.on" : "export.burn.off")}</span></span>
        </label>
      )}

      <details className="export-adv" open={preset === "custom" || undefined} data-testid="export-adv" onToggle={(e) => { if (e.currentTarget.open && advAsked.current) revealAdvanced(e.currentTarget); advAsked.current = false; }}>
        <summary onClick={() => { advAsked.current = true; }}>{t("export.advanced")}</summary>
        {/* UX r17 (M2.1-UX-16): chip rows, never native selects (design system "Pickers"). Sizes by their plain names up to the project's own (marked),
            frame rates 24 to 60 with the project's own marked; the exact pixels are in each size chip's tooltip and in the summary above. */}
        <div className="export-fields ex-adv-chips">
          {!alpha && <Chips label={t("export.field.format")} testid="export-format" value={format?.id ?? ""} onChange={(v) => edit({ format: v as Choice["format"] })}
            options={(fmts?.options ?? []).map((o) => ({ value: o.id, label: fmtChip(o), title: fmtName(o) }))} />}
          <Chips label={t("export.field.quality")} testid="export-quality" value={choice.quality} onChange={(v) => edit({ quality: v })}
            options={QUALITIES.map((q) => ({ value: q, label: t(`export.quality.${q}`) }))} />
          <Chips label={t("export.field.loudness")} testid="export-loudness" value={loud} onChange={(v) => setLoud(v as LoudnessChoice)}
            options={LOUDNESS_CHOICES.map((c) => ({ value: c, label: t(`export.loudness.${c}`), title: t(`export.loudness.${c}.title`) }))} />
        </div>
        <label className="ex-toggle" data-testid="export-transparent-row" data-disabled={alphaOk === true ? undefined : "true"}>
          <input type="checkbox" role="switch" checked={alpha} disabled={alphaOk !== true} onChange={(e) => setTransparent(e.currentTarget.checked)} data-testid="export-transparent" aria-describedby="export-transparent-hint" />
          <span className="ex-tx"><strong>{t("export.transparent")}</strong><span id="export-transparent-hint" data-testid="export-transparent-hint">{t(alphaOk === false ? (desktop ? "export.transparent.desktop" : "export.transparent.no") : alpha ? "export.transparent.on" : "export.transparent.off")}</span></span>
        </label>
      </details>

      {format && noWhatsappSound(preset === "custom" ? "custom" : tileOf(preset), format) && <p className="export-note" role="status" data-testid="export-whatsapp-noaac">{t("export.whatsapp.noAac")}</p>}
      {format && choice.capBytes !== undefined && <p className="export-note" data-testid="export-cap-note">{t("export.cap.aims", { cap: formatBytes(choice.capBytes, locale) })}</p>}
      {format && presetWarnings(preset, choice, src, format, locale).map((w) => <p key={w.key} className="export-note" role="status" data-testid={w.key === "export.warn.cap" ? "export-cap-warning" : "export-duration-warning"}>{t(w.key, w.values)}</p>)}
      {/* UX r17 (M2.1-UX-17): the "may play without sound in older apps" caveat is said after the export (export-done-...), not before it. */}
      {format && formatNote(format, fmts?.options ?? []) && <p className="export-note" data-testid="export-format-note">{t(formatNote(format, fmts?.options ?? [])!)}</p>}
      <div className="export-footer">
        {offline.clips > 0 && <p className="ex-why" id="export-why" data-testid="export-why">{t("export.offline.why", { count: offline.clips })}</p>}
        <button className="primary export-go" onClick={go} disabled={!format || offline.clips > 0} aria-describedby={offline.clips > 0 ? "export-why" : undefined} data-testid="export-go"><Icon name="export" size={20} /><span>{gaps.count > 0 && !(gaps.count === 1 && gaps.music) ? t("export.go.anyway") : t("export.go")}</span></button>
      </div>
    </>
  );
}

/** While an export runs: ask for a screen Wake Lock (a dimmed or locked phone throttles the page) and say when the page was in the background, where the export may have slowed or paused. Returns true after such a stretch. */
function useKeepAwake(): boolean {
  const [away, setAway] = useState(false);
  useEffect(() => {
    let lock: { release(): Promise<void> } | null = null;
    let alive = true;
    // FU-12: in the Android app the window flag (through the shell's bridge) keeps the screen on; the web Wake Lock stays as well where it exists.
    const doors = mobileDoors();
    doors?.keepAwake(true);
    const ask = () => {
      const nav = navigator as Navigator & { wakeLock?: { request(type: "screen"): Promise<{ release(): Promise<void> }> } };
      if (!nav.wakeLock || document.visibilityState !== "visible") return;
      void nav.wakeLock.request("screen").then((l) => { if (alive) lock = l; else void l.release().catch(() => undefined); }).catch(() => undefined);
    };
    const onVis = () => { if (document.visibilityState === "hidden") setAway(true); else ask(); };
    ask();
    document.addEventListener("visibilitychange", onVis);
    return () => { alive = false; doors?.keepAwake(false); document.removeEventListener("visibilitychange", onVis); void lock?.release().catch(() => undefined); };
  }, []);
  return away;
}

/** M5 MB-06: "Tell me when it's done", offered while an export runs (a tap is the user action the permission prompt needs; never asked on load). Gone once on or refused. */
function NotifyAsk() {
  const { t } = useI18n();
  const [on, setOn] = useState(notifyOn);
  const [refused, setRefused] = useState(false);
  const [asked, setAsked] = useState(false);
  if (!canNotify()) return null;
  // M5 lane AK sweep: the button used to vanish without a word after a tap, so the person could not tell "on" from "blocked". Say which, once they have tapped.
  if (asked && (on || refused)) return <p className="export-note export-notify-state" role="status" data-testid="export-notify-state">{t(on ? "export.notify.on" : "export.notify.blocked")}</p>;
  if (on || refused) return null;
  return <button className="export-secondary export-notify-ask" onClick={() => void setNotify(true).then((ok) => { setAsked(true); setOn(ok); setRefused(!ok); })} data-testid="export-notify-ask">{t("export.notify.ask")}</button>;
}

// ---- 2. progress ----
function Progress({ state, src, shot, audio, onCancel, onTuck, onAnother }: { state: Extract<ExportState, { phase: "running" }>; src: Source; shot: string | null; audio?: boolean; onCancel(): void; onTuck(): void; onAnother(): void }) {
  const { t, locale } = useI18n();
  const p = state.progress;
  const fraction = p?.fraction ?? 0;
  const percent = Math.floor(fraction * 100);
  const finishing = p?.phase === "finalizing";
  const measuring = p?.phase === "measuring"; // T1-09: the mix is measured before the first frame
  // Time left: the rate over the last 10 s folded into a moving average, and the figure can only count down (model.ts `stepEta`).
  const eta = useRef(newEta());
  const secs = p && !finishing ? stepEta(eta.current, performance.now(), fraction) : null;
  // UX r17 (M2.1-UX-17): no figure before 5% (the early figures were several times too high); the estimate still learns meanwhile.
  const left = secs === null || fraction < ETA_MIN_FRACTION ? t("export.eta.estimating") : secs >= 60 ? t("export.eta.minutes", { minutes: Math.round(secs / 60) }) : t("export.eta.seconds", { seconds: secs });
  const away = useKeepAwake();
  return (
    <>
      <div className="ex-stage"><PreviewFrame shot={shot} width={src.width} height={src.height} audio={audio}><LivePicture className="ex-live" /><span className="ex-frame-dim ex-live-dim" aria-hidden="true" /></PreviewFrame></div>
      <div className="export-percent" data-testid="export-percent" aria-hidden="true">{finishing ? t("export.finishing") : new Intl.NumberFormat(locale, { style: "percent" }).format(Math.min(0.99, fraction) || 0)}</div>
      <div className="export-bar" role="progressbar" aria-label={t("export.running.title")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-valuetext={finishing ? t("export.finishing") : t("export.valuetext", { percent })} data-testid="export-progress">
        <span style={{ inlineSize: `${percent}%` }} />
      </div>
      {p?.resumedFrom ? <p className="export-note" data-testid="export-resumed">{t("export.resumed", { percent: Math.floor((p.resumedFrom / p.totalFrames) * 100), seconds: Math.floor((p.resumedFrom / src.fps) * 10) / 10 })}</p> : null}
      <p className="export-meta">
        <span data-testid={measuring ? "export-measuring" : undefined}>{measuring ? t("export.measuring", { percent: Math.floor((p?.measured ?? 0) * 100) }) : p ? t("export.frames", { done: p.framesDone, total: p.totalFrames }) : t("export.starting")}</span>
        <span>{finishing ? "" : left}</span>
      </p>
      {state.refit ? <p className="export-note" role="status" data-testid="export-refit">{t("export.refit", { size: formatBytes(state.refit.size, locale), cap: formatBytes(state.refit.cap, locale) })}</p> : null}
      <p className="export-note ex-awake" data-testid="export-awake" role={away ? "alert" : undefined}>{t(away ? "export.awake.paused" : "export.awake")}</p>
      {/* M5A-8: inside the sticky action row, so no footer can cover it at 360 x 640. */}
      <div className="export-actions">
        <NotifyAsk />
        <button className="export-secondary" onClick={onTuck} data-testid="export-minimize">{t("export.keepEditing")}</button>
        <button className="export-secondary" onClick={onAnother} data-testid="export-another">{t("export.another")}</button>
        <button className="export-secondary export-danger" onClick={onCancel} data-testid="export-cancel">{t("export.cancel")}</button>
      </div>
    </>
  );
}

/**
 * Desktop, no H.264 encoder: say so, and offer the opt-in download (issue #57). Nothing is fetched until the button is pressed; while it runs there is a
 * progress bar and a Cancel button; every failure says what happened and that WebM still works.
 */
function H264Notice({ codecs, onEnabled }: { codecs: DesktopCodecs; onEnabled(): void }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<H264Progress | null>(null);
  const [failure, setFailure] = useState<H264FailureCode | null>(null);
  if (codecs.h264 !== "none") return null;
  const enable = async () => {
    setBusy(true);
    setFailure(null);
    setProgress(null);
    let last: H264Progress | null = null;
    try {
      await getDesktop()?.enableH264((p) => { last = p; setProgress(p); });
      onEnabled();
    } catch (e) {
      setFailure(parseH264Failure(e).code);
    } finally {
      // The native downloader is invisible to the browser, so it is listed in the Network activity log by hand (XT-06).
      recordNetworkEvent({ url: OPENH264_HOST_URL, bytes: (last as H264Progress | null)?.done ?? null, initiator: "user-download" });
      setBusy(false);
    }
  };
  const percent = progress ? h264Percent(progress) : null;
  return (
    <div className="export-note" data-testid="export-h264-notice">
      <p>{t("export.desktop.noH264")}</p>
      {canOfferH264Download(codecs) && (
        <>
          {!busy && <button className="export-secondary" onClick={() => void enable()} data-testid="export-enable-h264">{t("export.desktop.enable")}</button>}
          {busy && (
            <div className="diag-progress" data-testid="export-h264-progress">
              <progress max={100} value={percent ?? undefined} aria-label={t("export.desktop.enabling")} />
              <span>{percent === null ? t("export.desktop.enabling") : t("export.desktop.progress", { percent })}</span>
              <button className="export-secondary export-danger" onClick={() => void getDesktop()?.cancelH264()} data-testid="export-h264-cancel">{t("export.desktop.cancelDownload")}</button>
            </div>
          )}
          <p className="export-fine" data-testid="export-h264-licence">{t("export.desktop.licence")}</p>
        </>
      )}
      {failure && <p className="export-error" role="alert" data-testid="export-enable-failed">{t(`export.desktop.failed.${failure}`)}</p>}
    </div>
  );
}

/** How bright a canvas looks (0 to 255), from a small sample: a black frame has nothing to show on the done card. */
function brightness(c: HTMLCanvasElement): number {
  const g = c.getContext("2d");
  if (!g) return 255;
  const px = g.getImageData(0, 0, c.width, c.height).data;
  let sum = 0;
  for (let i = 0; i < px.length; i += 4) sum += (px[i]! + px[i + 1]! + px[i + 2]!) / 3;
  return sum / (px.length / 4);
}

/** A frame of the finished file itself, from the middle of the project (not the playhead, which is often on black), so the done card shows what was made. Tries a few moments and takes the first one that is not black; falls back to `fallback`. */
/** An exported picture shown as itself (it plays, for an animation); null for a video or a ZIP. */
function useImageUrl(mime: string, file: Blob): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!mime.startsWith("image/")) return;
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [mime, file]);
  return url;
}

/** The format's short name in the result facts. */
function kindName(mime: string): string {
  if (mime.startsWith("video/")) return mime.startsWith("video/webm") ? "WebM" : "MP4";
  if (mime.startsWith("audio/")) return mime.startsWith("audio/mp4") ? "M4A (AAC)" : mime.startsWith("audio/ogg") ? "Opus" : mime === "audio/flac" ? "FLAC" : mime === "audio/wav" ? "WAV" : mime;
  return ({ "image/gif": "GIF", "image/webp": "WebP", "image/apng": "APNG", "image/png": "PNG", "image/jpeg": "JPEG", "application/zip": "ZIP" } as Record<string, string>)[mime] ?? mime;
}

function useOutputFrame(file: Blob, fallback: string | null, skip = false): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (skip) return;
    let dead = false;
    const src = URL.createObjectURL(file);
    const v = document.createElement("video");
    v.muted = true;
    v.preload = "auto";
    v.playsInline = true;
    const cleanup = () => { v.removeAttribute("src"); v.load(); URL.revokeObjectURL(src); };
    const spots = [0.5, 0.33, 0.66, 0.2, 0.8]; // fractions of the length, most representative first
    let at = 0;
    let best: { shot: string; bright: number } | null = null;
    const seek = () => { v.currentTime = Number.isFinite(v.duration) ? v.duration * spots[at]! : 0; };
    v.onloadedmetadata = seek;
    v.onseeked = () => {
      try {
        const c = document.createElement("canvas");
        const w = Math.min(480, v.videoWidth);
        c.width = w;
        c.height = Math.max(1, Math.round((w * v.videoHeight) / v.videoWidth));
        c.getContext("2d")?.drawImage(v, 0, 0, c.width, c.height);
        const bright = brightness(c);
        if (!best || bright > best.bright) best = { shot: c.toDataURL("image/jpeg", 0.72), bright };
        if (bright < 12 && ++at < spots.length) return seek(); // black here: look at another moment
      } catch { /* keep the fallback */ }
      if (!dead && best) setUrl(best.shot);
      cleanup();
    };
    v.onerror = cleanup;
    v.src = src;
    return () => { dead = true; };
  }, [file, skip]);
  return url ?? fallback;
}

// ---- 3. done ----
function Done({ state, src, shot, locale, onClose, onAgain, sidecar, over }: { state: Extract<ExportState, { phase: "done" }>; src: Source; shot: string | null; locale: string; onClose(): void; onAgain(): void; sidecar?: Sidecar; over?: { cap: number; onSmaller: (() => void) | null } }) {
  const { t } = useI18n();
  const { result } = state;
  const file = useMemo(() => new File([state.file], saveName(result.fileName, src.name), { type: state.file.type }), [state.file, result.fileName, src.name]);
  const [note, setNote] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const kind = kindName(result.mime);
  const desktop = getDesktop();
  const [savedAt, setSavedAt] = useState<string | null>(null);
  // T3-06 (EX-08): which of Save / Show in folder / Share / Copy this device can do (share.ts); one it cannot do is not shown.
  const caps = useMemo(() => detectDone(file, Boolean(desktop), Boolean(savedAt)), [file, desktop, savedAt]);
    const picture = useImageUrl(result.mime, state.file);
  const sound = result.mime.startsWith("audio/");
  const frameShot = useOutputFrame(state.file, picture ?? shot, Boolean(picture) || result.mime === "application/zip" || sound);
  const still = picture ?? frameShot;
  const run = async (what: "save" | "share" | "copy") => {
    setFailed(false);
    try {
      if (what === "copy") {
        try { await copyFile(file, { ClipboardItem: (window as unknown as { ClipboardItem?: never }).ClipboardItem, clipboard: navigator.clipboard as never }); setNote(t("export.copied")); }
        catch { setNote(t("export.copyFailed")); }
      } else if (what === "save" && caps.save === "sheet") {
        // iOS: Photos is only reachable through the share sheet ("Save Video" / "Save Image", next to "Save to Files"), so Save opens it and says which to pick.
        const pick = result.mime.startsWith("video/") ? "video" : result.mime.startsWith("image/") ? "image" : "other";
        setNote(t(`export.saveSheet.${pick}`));
        await shareFile(file, file.name);
      } else if (what === "save" && desktop) {
        // Native Save dialog; the finished file is copied straight to the chosen place (never through the webview).
        const path = await desktop.saveExport(result.fileName, file.name);
        if (path) { setSavedAt(path); setNote(t("export.savedTo", { path })); }
      } else if (what === "save") {
        const r = await saveFile(file);
        if (r !== "dismissed") setNote(t(r === "saved" ? "export.saved" : r === "gallery" ? "export.savedGallery" : caps.platform === "android" ? "export.downloaded.android" : caps.platform === "ios" ? "export.downloaded.ios" : "export.downloaded", { name: file.name }));
      } else if ((await shareFile(file, file.name)) === "shared") setNote(t("export.shared"));
    } catch {
      setFailed(true);
    }
  };
  useEffect(() => { if (note) announce(note); }, [note]);
  return (
    <>
      {/* W2A-1 / B-11: the picture and the short facts side by side, the file name on its own line under them, so the notes and the subtitle
          buttons below fit above the sticky footer on a 360 x 640 phone without a scroll. */}
      <div className="ex-done-head" data-testid="export-done">
        <div className="ex-stage" draggable={file.size > 0 || undefined} onDragStart={(e) => { dragOut(e.dataTransfer, file); e.dataTransfer.effectAllowed = "copy"; }} data-testid="export-dragout"><PreviewFrame shot={still} width={src.width} height={src.height} audio={sound} badge={<span className="export-ok" aria-hidden="true"><Icon name="check" size={24} /></span>} /></div>
        <dl className="export-facts ex-done-facts">
          <div><dt>{t("export.fact.size")}</dt><dd data-testid="export-filesize">{formatBytes(result.fileBytes, locale)}</dd></div>
          <div><dt>{t("export.fact.length")}</dt><dd>{formatClock(result.stats.durationSeconds || src.seconds)}</dd></div>
          <div><dt>{t("export.fact.format")}</dt><dd>{kind}</dd></div>
        </dl>
        <dl className="export-facts ex-done-file">
          <div><dt>{t("export.fact.file")}</dt><dd data-testid="export-filename">{file.name}</dd></div>
        </dl>
      </div>
      {/* M5F-1: a file over its platform's cap is never handed over as a fit: say so and offer a smaller one. */}
      {over && !fitsCap(result.fileBytes, over.cap) && (
        <div className="ex-alert" role="alert" data-testid="export-over-cap">
          <p><strong>{t("export.over.title", { size: formatBytes(result.fileBytes, locale), cap: formatBytes(over.cap, locale) })}</strong><span>{t(over.onSmaller ? "export.over.text" : "export.over.textShort")}</span></p>
          {over.onSmaller && <button type="button" className="export-secondary ex-alert-btn" onClick={over.onSmaller} data-testid="export-make-smaller">{t("export.over.smaller")}</button>}
        </div>
      )}
      {/* Only what is true of this file: Opus sound inside an MP4 (no AAC encoder here), compatibility settings after an encoder failure, a resume that had to start over. */}
      {result.mime.startsWith("video/mp4") && /opus/i.test(`${result.stats.codecs} ${result.mime}`) && <p className="export-note" data-testid="export-done-limited">{t("export.warn.limited")}</p>}
      {(result.stats.safeLevel ?? 0) > 0 && <p className="export-note">{t("export.warn.compat")}</p>}
      {result.warnings.some((w) => w.startsWith("The saved export could not be continued")) && <p className="export-note">{t("export.warn.restarted")}</p>}
      {failed && <p className="export-error" role="alert" data-testid="export-save-error">{t("export.err.save")}</p>}
      {note ? <p className="export-note" role="status" data-testid="export-note">{note}</p> : <p className="export-note ex-save-where" data-testid="export-save-where">{t(`export.saveWhere.${caps.platform}`)}</p>}
      {sidecar && result.mime.startsWith("video/") && <SidecarActions sidecar={sidecar} videoName={file.name} />}
      {result.mime.startsWith("video/") && (result.chapters?.length ?? 0) > 0 && <ChapterActions chapters={result.chapters!} videoName={file.name} />}
      <div className="export-footer export-done-footer">
      <div className="export-actions">
        {caps.actions.map((a, i) => {
          const cls = i === 0 ? "primary export-go" : "export-secondary";
          if (a === "save") return <button key={a} className={cls} onClick={() => void run("save")} data-testid="export-save"><Icon name="download" size={20} /><span>{t("export.save")}</span></button>;
          if (a === "reveal") return desktop && savedAt ? <button key={a} className={cls} onClick={() => void desktop.reveal(savedAt).catch(() => setFailed(true))} data-testid="export-reveal"><Icon name="media" size={20} /><span>{t("export.showFolder")}</span></button> : null;
          if (a === "share") return <button key={a} className={cls} onClick={() => void run("share")} data-testid="export-share"><Icon name="share" size={20} /><span>{t("export.share")}</span></button>;
          return <button key={a} className={cls} onClick={() => void run("copy")} data-testid="export-copy" aria-label={t("export.copy.label")} title={t("export.copy.label")}><Icon name="copy" size={20} /><span>{t("export.copy")}</span></button>;
        })}
      </div>
      <div className="export-actions">
        <button className="export-secondary" onClick={onAgain} data-testid="export-again">{t("export.again")}</button>
        <button className="export-secondary" onClick={onClose} data-testid="export-done-close">{t("export.close")}</button>
      </div>
      </div>
    </>
  );
}

// ---- 4. failed ----
function Failed({ error, onRetry, onBack }: { error: unknown; onRetry(): void; onBack(): void }) {
  const { t } = useI18n();
  const detail = describeFailure(error);
  return (
    <>
      <p className="export-error" role="alert" data-testid="export-error">{t(errorKey(error))}</p>
      <details className="export-adv"><summary>{t("export.details")}</summary><p className="export-note" data-testid="export-error-detail" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", userSelect: "text" }}>{detail}</p>
        {/* R-08: the same crash report as the crash screen (Send / Copy); sent only when the person taps Send report. */}
        <ReportActions build={(names, caps) => buildCrashReport({ source: "export", error, detail }, caps, { includeFileNames: names })} testId="export-error" names={false} canSave={false} /></details>
      <div className="export-actions">
        <button className="primary export-go" onClick={onRetry} data-testid="export-retry"><span>{t("export.retry")}</span></button>
        <button className="export-secondary" onClick={onBack} data-testid="export-back">{t("export.back")}</button>
      </div>
    </>
  );
}
