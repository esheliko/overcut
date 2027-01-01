import { recordRenderer } from "./preview/rendererInfo";
import { sequenceHasPicture, type Engine, type Project } from "@app/engine-client";
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent as RMouseEvent, type PointerEvent as RPointerEvent } from "react";
import { announce } from "./a11y/announcer";
import { useI18n } from "./i18n";
import { Icon } from "./icons";
import { clipCount, formatDuration, timelineEnd } from "./media/plan";
import { useImportPicker } from "./media/MediaBin";
import { runSampleEdit, sampleClipFile } from "./onboarding/Guide";
import type { Source } from "./media/sources";
import { setPosterSource, setFirstFrameSource } from "./posterSource";
import type { ScopeFrame } from "./scopes/scopeMath";
import { setScopeSource } from "./scopes/scopeSource";
import { useScopeCommands } from "./scopes/useScopeCommands";
import { canvasSummary, ratioLabel } from "./canvas";
import { canvasBackingSize } from "./preview/layout";
import { COMMAND_EVENT, PLAY_RANGE_EVENT, type PlayRange } from "./commands/palette";
import { currentKeymap, withKey } from "./commands/keymap";
import { resolveKey } from "./commands/registry";
import { setPlaybackBusy } from "./media/pace";
import { projectToJson } from "./preview/projectJson";
import { useCompare, withoutEffects } from "./colour/compare";
import { acquirePreviewHost, type PlayerProxy, type PreviewHost } from "./preview/host";
import { markWebgpuFailed, previewBackend } from "./preview/gpuChoice";
import { nominalFps, rateLabel, TICKS_PER_SECOND, timecodeHMS, type Rate } from "./preview/timing";
import { parseTypedTime } from "./timecode";
import { clipAt } from "./preview/clipHit";
import { TransformHandles } from "./preview/TransformHandles";
import { useTextBlock } from "./text/useTextBlock";
import { canvasMeasure, canvasVert, textBlock } from "./text/textFit";
import { requestWordsFocus } from "./text/focusWords";
import { requestDetails } from "./layout/toolStrip";
import { titleAt } from "./preview/titleHit";
import { MaskHandles } from "./masks/MaskHandles";
import { useActiveMask } from "./masks/activeMask";
import { selectedVideoClip, useTransformEdit } from "./inspector/Inspector";
import { relativeTicks } from "./inspector/keyframeModel";
import { useWorkerMedia } from "./preview/useWorkerMedia";
import { useHoldRepeat } from "./preview/holdRepeat";
import { trimPreview } from "./timeline/trimPreview";
import { useProjectStore, useStore } from "./store/projectStore";
import type { Clip } from "@app/engine-client";
import { setProxyStatus } from "./media/proxy-state";
import { ProxyCaption, ProxyHint } from "./preview/proxy/ProxyHint";
import { QualityControls } from "./preview/QualityControls";
import { AudioMeters } from "./audio/AudioMeters";
import { WaveGlyph } from "./export/WaveGlyph";
import { useIdleHide } from "./preview/fullscreen";
import { SafeAreaGuides } from "./preview/SafeAreaGuides";
import { loadSafeAreas, saveSafeAreas } from "./preview/safeAreas";
import { loopStore } from "./preview/loopStore";
import { setLutChecker, setLutForgetter, type LutCheck } from "./luts/checker";
import { cancelPick, finishPick, setPixelSampler, usePicking } from "./effects/eyedropper";
import { usagePreviewReady, usageProblem, usageWait } from "./usage/capture";

const IDLE = { rate: { num: 30, den: 1 } as Rate, size: { width: 1920, height: 1080 }, endTicks: 60 * TICKS_PER_SECOND };

/** The sequence the editor shows: the project's once it has clips, the idle sample before that. Shared by the preview and the timeline's length. */
/** A tooltip with its shortcut: "Back to start (Home)". */
const tip = (label: string, keys: string): string => `${label} (${keys})`;

export function sequenceView(project: Project | null) {
  const seq = project?.sequences[0];
  const has = !!project && !!seq && clipCount(project) > 0;
  // The canvas the user chose counts before the first clip; "match first clip" (not fixed) shows the idle sample until a clip arrives.
  const rate: Rate = has || seq?.rate_fixed ? seq!.frame_rate : IDLE.rate;
  const size = has || seq?.size_fixed ? seq!.resolution : IDLE.size;
  const endTicks = has ? timelineEnd(project) : IDLE.endTicks;
  return { has, rate, size, endTicks, endFrame: Math.ceil((endTicks * rate.num) / (TICKS_PER_SECOND * rate.den)), sequence: seq?.id ?? "" };
}

interface Props {
  engine: Engine | null;
  /** The file behind a media item (the bin owns them), so the preview can open decoders for what the project uses. */
  fileOf(id: string): Promise<File | null>;
  /** Ids (comma separated) of the media readable right now; a change makes the preview ask for files that were offline before. */
  readyIds?: string;
  /** The bin already holds media: the Media panel's "Import media" is the one import control, so this hint offers none. */
  hasMedia?: boolean;
  /** Import files (the same flow as the bin; the empty preview offers it too). */
  onImport(s: Source[]): void;
  playing: boolean;
  /** Opens the canvas settings (the project's shape, size and frame rate). */
  onCanvas(): void;
  onPlaying(p: boolean): void;
  /** Upright pixel size of a media item once probed (the transform handles need the picture's shape). */
  pictureOf?(id: string): { width: number; height: number } | undefined;
  /** Whether the transform handles may show. On a phone they only do while the Edit sheet is open (they cover the picture otherwise). Default true. */
  handlesOn?: boolean;
  /** Media whose file is not on this device (id -> file name). The frame says so, with the way out, instead of staying plain black. */
  missing?: ReadonlyMap<string, string>;
  /** Choose the file again for one missing media item. */
  onRelink?(id: string): void;
  /** The kept poster of a media item (shown on the missing-file frame so the person sees which video to pick). */
  posterOf?(id: string): string | undefined;
}

/** The playhead time. Not a React subscription: a tick writes the text node directly (P-3: playback was ~29 React commits/s for this one string). It re-renders only when the rate or the length change.
 *  EP-8: it is a button; click or tap swaps it, in place and at the same size, for a time field with its text selected. Enter jumps the playhead, Escape or leaving the field cancels. */
function Timecode({ rate, endFrame, label, fieldLabel, onSeek }: { rate: Rate; endFrame: number; label: string; fieldLabel: string; onSeek(frame: number): void }) {
  const store = useStore();
  const { t } = useI18n();
  const now = useRef<HTMLSpanElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const rateRef = useRef(rate);
  rateRef.current = rate;
  const [edit, setEdit] = useState<null | { w: number; h: number }>(null);
  const [bad, setBad] = useState(false);
  const hintId = useId(), nowId = useId(), goId = useId(), totalId = useId();
  useEffect(() => {
    let shown = Number.NaN;
    const show = () => {
      const f = store.getState().playhead;
      if (f === shown && rateRef.current === rate) return;
      shown = f;
      if (now.current) now.current.textContent = timecodeHMS(f, rateRef.current);
    };
    show();
    return store.subscribe(show);
  }, [store, rate, edit]);
  const finish = (go: boolean, text: string) => {
    if (go) {
      const f = parseTypedTime(text, nominalFps(rate));
      if (f === null) { setBad(true); return; }
      onSeek(Math.min(endFrame, f));
    }
    setBad(false);
    setEdit(null);
    if (go) requestAnimationFrame(() => btn.current?.focus({ preventScroll: true }));
  };
  if (edit) {
    return (
      <div className="tc" data-testid="timecode">
        <input className="tc-field" autoFocus type="text" inputMode="numeric" enterKeyHint="go" autoComplete="off" autoCorrect="off" spellCheck={false} dir="ltr"
          aria-label={fieldLabel} aria-describedby={hintId} aria-invalid={bad || undefined} title={t("player.goToHint")} data-testid="timecode-field" style={{ inlineSize: edit.w, blockSize: edit.h }}
          defaultValue={timecodeHMS(store.getState().playhead, rate)} onFocus={(e) => e.currentTarget.select()} onBlur={() => finish(false, "")}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") { e.preventDefault(); finish(true, e.currentTarget.value); } else if (e.key === "Escape") { e.preventDefault(); finish(false, ""); requestAnimationFrame(() => btn.current?.focus({ preventScroll: true })); } else if (bad) setBad(false); }} />
        <span id={hintId} className="sr-only">{t("player.goToHint")}</span>
      </div>
    );
  }
  return (
    <div className="tc" data-testid="timecode">
      <button ref={btn} type="button" className="tc-btn" aria-labelledby={`${goId} ${nowId} ${totalId}`} aria-describedby={hintId} title={t("player.goToHint")} data-testid="timecode-button"
        onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setEdit({ w: Math.ceil(r.width), h: Math.ceil(r.height) }); }}>
        <span id={nowId} ref={now}>{timecodeHMS(store.getState().playhead, rate)}</span><span id={totalId} className="tc-total"> / {timecodeHMS(endFrame, rate)}</span>
      </button>
      <span id={goId} className="sr-only">{label}</span>
      <span id={hintId} className="sr-only">{t("player.goToHint")}</span>
    </div>
  );
}

/** The media under the playhead whose file is not on this device, or "". A string selector: the panel re-renders when the answer changes, not on every playhead tick. */
function useMissingAt(missing: ReadonlyMap<string, string> | undefined, rate: Rate): string {
  return useProjectStore((s) => {
    if (!missing || missing.size === 0 || !s.project) return "";
    const now = (s.playhead * TICKS_PER_SECOND * rate.den) / rate.num;
    for (const tr of s.project.sequences[0]?.tracks ?? []) for (const c of tr.clips) if (missing.has(c.media) && now >= c.start && now < c.start + c.duration) return c.media;
    return "";
  });
}

/**
 * Words on the picture when the clip under the playhead has no file on this device: which file it is (poster, name, length), why it is not here, and
 * the one action that brings it back. Android audit 2026-12-31: "Media missing" + "Choose file" read as "import a video", so a different video was
 * picked; it now says this is the project's own file and that the same one has to be picked, and the selected clip's frame no longer covers it.
 */
function MissingFrame({ id, missing, poster, onRelink }: { id: string; missing: ReadonlyMap<string, string>; poster?: string; onRelink(id: string): void }) {
  const { t } = useI18n();
  const ref = useProjectStore((s) => s.project?.media.find((m) => m.id === id));
  const name = missing.get(id) ?? ref?.name ?? "";
  const kind = ref?.kind ?? "video";
  const why = ref?.uri.startsWith("file:") ? "reopen" : ref?.uri.startsWith("kept:") ? "kept" : "moved";
  const length = ref?.duration ? formatDuration(ref.duration) : "";
  return (
    <div className="media-missing" data-testid="media-missing" data-why={why}>
      {poster ? <img className="media-missing-poster" src={poster} alt="" /> : <Icon name={kind === "audio" ? "audio" : kind === "image" ? "media" : "film"} size={28} />}
      <strong>{t("preview.missing", { kind })}</strong>
      <span className="media-missing-name" dir="auto">{length ? t("preview.missing.name", { name, length }) : name}</span>
      <span className="media-missing-why">{why === "reopen" ? t("preview.reopen") : why === "kept" ? t("preview.missing.why.kept") : t("preview.missing.why.moved")}</span>
      <button className="chip-btn" onClick={() => onRelink(id)} data-testid="media-missing-choose">{t("preview.missing.pick", { kind })}</button>
    </div>
  );
}

/** The drag handles of the selected clip. Hidden while playing and for a moment after the playhead moved (scrubbing), so they never cover the picture being watched. */
function HandlesLayer({ clip, rate, size, boxRef, picture, hidden, onEdit }: { clip: Clip; rate: Rate; size: { width: number; height: number }; boxRef: { current: HTMLElement | null }; picture?: { width: number; height: number }; hidden: boolean; onEdit(next: Parameters<ReturnType<typeof useTransformEdit>>[1], key: number, what: "position" | "scale" | "rotation" | "crop"): void }) {
  const frame = useProjectStore((s) => s.playhead);
  const [moving, setMoving] = useState(false);
  const last = useRef(frame);
  useEffect(() => {
    if (frame === last.current) return;
    last.current = frame;
    setMoving(true);
    const id = window.setTimeout(() => setMoving(false), 220);
    return () => window.clearTimeout(id);
  }, [frame]);
  const mask = useActiveMask();
  const block = useTextBlock(clip.text, size);
  if (hidden || moving) return null;
  // While the Masks section edits a mask of this clip (or an outline is being drawn), its handles replace the transform handles.
  if (mask?.clip === clip.id && (mask.drawing || (mask.mask && clip.masks?.some((m) => m.id === mask.mask)))) return <MaskHandles clip={clip} canvas={size} rel={relativeTicks(clip, frame, rate)} picture={picture} boxRef={boxRef} active={mask} />;
  return <TransformHandles clip={clip} canvas={size} rel={relativeTicks(clip, frame, rate)} picture={picture} block={block} boxRef={boxRef} onEdit={onEdit} />;
}

/** Whether the playhead is on `clip` (a boolean selector: the panel re-renders when it flips, not on every tick). */
const onClipAt = (clip: Clip | null, frame: number, rate: Rate): boolean => {
  if (!clip) return false;
  const now = (frame * TICKS_PER_SECOND * rate.den) / rate.num;
  return now >= clip.start && now < clip.start + clip.duration;
};

/**
 * The preview: canvas, transport, timecode, keyboard. It plays the shared project (`store/projectStore.ts`): it never opens a project of its
 * own, and when the project changes (edit, undo, import) the same `Player` is reconfigured, so the new length and clips show without a restart.
 * The player, the GPU compositor and the decoders live in the preview Worker (`preview/worker.ts`); this component sends it the project, the files and
 * the transport commands, and shows the playhead it reports.
 */
export function PreviewPanel({ engine, fileOf, readyIds, hasMedia, onImport, playing, onCanvas, onPlaying, pictureOf, handlesOn = true, missing, onRelink, posterOf }: Props) {
  const { t } = useI18n();
  useScopeCommands();
  const store = useStore();
  const project = useProjectStore((s) => s.project);
  const comparing = useCompare(); // EP-16: Compare held, the preview shows that clip without its effects
  const shown = useMemo(() => (comparing && project ? withoutEffects(project, comparing) : project), [project, comparing]);
  const selection = useProjectStore((s) => s.selection);
  const tap = useRef<{ x: number; y: number } | null>(null); // where a touch began, to tell a tap from a drag
  const readOnly = useProjectStore((s) => s.readOnly);
  const editTransform = useTransformEdit();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<PreviewHost | null>(null);
  const playerRef = useRef<PlayerProxy | null>(null);
  const [hostVersion, setHostVersion] = useState(0);
  // A renderer that died mid-session (render.md "Recovering from a GPU failure"): a new canvas element (an OffscreenCanvas goes to one Worker only) and a
  // new preview Worker on WebGL2. `restartedHost`: the host that must be put back on the playhead once its project is sent.
  const [canvasGen, setCanvasGen] = useState(0);
  const restarts = useRef(0);
  const restartedHost = useRef<PreviewHost | null>(null);
  const [speed, setSpeed] = useState(1);
  const [problem, setProblem] = useState<string | null>(null);
  // The renderer is up (its Worker loaded the engine's drawing part and opened the GPU). On a first visit over a slow connection that download takes
  // 10-25 s after the rest of the app, and until then the picture is black: the stage says so instead of looking broken (impatient-persona pass, 2027-01-01).
  const [drawing, setDrawing] = useState(false);
  const [prep, setPrep] = useState<number | null>(null);
  // "Preparing smooth scrubbing" is a quiet ring in the player bar: it appears only after a moment and once there is progress, never on the picture (UX r15 FIRST-8, PHONE-11, DESK-21).
  const [prepShown, setPrepShown] = useState(false);
  const prepOn = prep !== null && prep > 0;
  useEffect(() => {
    if (!prepOn) { setPrepShown(false); return; }
    const id = window.setTimeout(() => setPrepShown(true), 900);
    return () => window.clearTimeout(id);
  }, [prepOn]);
  const stageRef = useRef<HTMLElement>(null);
  const [fs, setFs] = useState<"off" | "native" | "overlay">("off");
  const loop = useSyncExternalStore(loopStore.subscribe, loopStore.get, loopStore.get);
  const [safe, setSafe] = useState(loadSafeAreas); // M3 T3-05: the safe-area guides, a per-device switch
  const loopRef = useRef(false);
  loopRef.current = loop;
  const { open, field } = useImportPicker(onImport, "preview-input");
  // BL-8 (B0-21): a first-time user sees "Try a sample" on the empty editor, not only in Projects. Fails soft: the note says to import a clip instead.
  const [sampleBusy, setSampleBusy] = useState(false);
  const [sampleFailed, setSampleFailed] = useState(false);
  const trySample = useCallback(async () => {
    setSampleBusy(true); setSampleFailed(false);
    const t0 = performance.now();
    try { await runSampleEdit(store, onImport, t); } catch { // M5P-49: the finished little edit; the plain clip when the shots cannot be painted
      try { await onImport([{ file: await sampleClipFile(t("guide.sample.clipName")) }]); } catch { setSampleFailed(true); }
    } finally { setSampleBusy(false); usageWait("sample", performance.now() - t0); }
  }, [onImport, t, store]);
  const noGpu = useRef(t("preview.noGpu"));
  // The red note under the picture is an error for the usage log too: which kind, never the words.
  useEffect(() => { if (problem) usageProblem(problem === noGpu.current ? "preview-no-gpu" : "preview-error"); }, [problem]);
  noGpu.current = t("preview.noGpu");
  const cb = useRef({ onPlaying });
  cb.current = { onPlaying };
  // Frames the player itself published: the matching prop change is an echo, not a request to seek (state lags the player by a render).
  const echoes = useRef(new Set<number>());
  // Playing the in/out range (M2-046): the timeline asks with PLAY_RANGE_EVENT; the player runs from the range's start and stops at its end (or loops).
  const rangeRun = useRef<(PlayRange & { seen: boolean }) | null>(null);
  // A seek the timeline asked for that the player has not answered yet: frames it published before that (it was still on the old position, or just re-configured) are stale and must not move the playhead back.
  const pendingSeek = useRef<{ frame: number; until: number } | null>(null);
  // While an edge is dragged on the timeline the picture shows the frame under that edge (r16 DESK-15): the frames the player publishes then are not the playhead and must not move it.
  const trimHold = useRef(false);
  const emit = useCallback((f: number) => {
    if (trimHold.current) return;
    const ps = pendingSeek.current;
    if (ps) {
      if (f === ps.frame || performance.now() > ps.until) pendingSeek.current = null;
      else return;
    }
    echoes.current.add(f);
    store.setPlayhead(f);
    const r = rangeRun.current, p = playerRef.current;
    if (r && p && f >= r.end) { if (r.loop) p.seek(r.start); else { rangeRun.current = null; p.pause(); p.seek(r.end); } }
  }, [store]);
  useEffect(() => {
    const on = (e: Event) => {
      const p = playerRef.current, d = (e as CustomEvent<PlayRange>).detail;
      if (!p || !d) return;
      rangeRun.current = { ...d, seen: false };
      p.seek(d.start);
      if (!p.isPlaying) p.toggle();
    };
    window.addEventListener(PLAY_RANGE_EVENT, on);
    return () => window.removeEventListener(PLAY_RANGE_EVENT, on);
  }, []);

  const view = sequenceView(project);
  const { rate, size, endTicks, endFrame } = view;
  const cfg = useRef(view);
  cfg.current = view;

  // One preview Worker per canvas (a canvas can be handed over once): the Rust GPU compositor (WebGPU, else WebGL2), the player loop and the decoders
  // run there; this thread only sends commands and receives the playhead.
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const restarted = canvasGen > 0;
    const { host, release } = acquirePreviewHost(c, { onFrame: emit, onState: (pl, r) => {
      cb.current.onPlaying(pl); setSpeed(r || 1); setPlaybackBusy(pl);
      const rr = rangeRun.current; if (rr) { if (pl) rr.seen = true; else if (rr.seen) rangeRun.current = null; }
      // Loop playback: the player stopped at the end, so start over.
      const pp = playerRef.current;
      if (!pl && !rangeRun.current && loopRef.current && pp && pp.endFrame > 0 && pp.frame >= pp.endFrame) { pp.seek(0); pp.toggle(); }
    }, onError: (m) => setProblem(m), onStrip: (p) => setPrep(p === null ? null : Math.min(99, Math.floor(p * 100))),
    onGpuLost: (m, backend) => {
      console.warn(`preview: the ${backend ?? "GPU"} renderer failed (${m}); restarting on WebGL2`);
      usageProblem(backend === "webgl2" ? "preview-webgl-lost" : "preview-gpu-lost");
      if (backend !== "webgl2") markWebgpuFailed(m);
      // WebGL2 failing again and again is not a GPU switch away from working: after three restarts the error shows instead of a restart loop.
      if (++restarts.current > 3) { setProblem(noGpu.current); return; }
      setProblem(null);
      setCanvasGen((g) => g + 1);
    } }, previewBackend());
    if (restarted) restartedHost.current = host;
    hostRef.current = host;
    playerRef.current = host.player;
    setPosterSource(() => host.rpc<Blob | null>({ name: "poster" }));
    setFirstFrameSource(() => host.rpc<Blob | null>({ name: "first-frame" }));
    setScopeSource(() => host.rpc<ScopeFrame | null>({ name: "scope" }));
    setLutChecker((key, text) => host.rpc<LutCheck>({ name: "lut-check", key, text }));
    setLutForgetter((key) => void host.rpc<null>({ name: "lut-remove", key }).catch(() => undefined));
    setPixelSampler(async (u, v) => { const px = await host.rpc<number[]>({ name: "pixel", u, v }); return px.length >= 3 ? [px[0]! / 255, px[1]! / 255, px[2]! / 255] : null; });
    setHostVersion((v) => v + 1);
    setDrawing(false);
    void host.ready.then((info) => { setDrawing(true); recordRenderer(info); usagePreviewReady(info.backend); }, () => setProblem(noGpu.current));
    const hook = window as unknown as { __overcutPreview?: unknown };
    hook.__overcutPreview = {
      player: host.player,
      stats: () => host.rpc({ name: "stats" }),
      probe: (x: number, y: number) => host.rpc({ name: "probe", x, y }),
      position: () => host.rpc({ name: "position" }),
      media: () => host.rpc({ name: "frames" }),
      gpu: () => host.rpc({ name: "gpu" }),
      parity: (f: number) => host.rpc({ name: "parity", frame: f }),
      shot: () => host.rpc({ name: "shot" }),
      bench: (width: number, height: number, frames: number) => host.rpc({ name: "bench", width, height, frames }),
      strip: () => host.rpc({ name: "strip" }),
      rpc: (r: Parameters<typeof host.rpc>[0]) => host.rpc(r),
      /** Tests: show a lighter-copy status (progress, a copy in use) without making a real one (r17-shell.spec.ts). */
      proxyStatus: (st: Parameters<typeof setProxyStatus>[0]) => setProxyStatus(st),
    };
    return () => { setPosterSource(null); setFirstFrameSource(null); setScopeSource(null); setLutChecker(null); setLutForgetter(null); setPixelSampler(null); cancelPick(); release(); if (hostRef.current === host) { hostRef.current = null; playerRef.current = null; } };
  }, [emit, canvasGen]);

  // The decoders the player reads: the Worker opens its own, from the bin's files.
  useWorkerMedia(hostRef.current, project, fileOf, hostVersion, readyIds);

  // The shared project (or the sequence settings) changed: the Worker re-reads it and the same player takes the new length, rate and clips.
  // At most one message per animation frame (a drag sends many edits; only the last one is shown), and the project JSON is built from
  // cached per-clip/per-track pieces (`projectToJson`), so an edit costs what it changed, not the size of the project.
  const pending = useRef<{ host: PreviewHost; project: Project | null; has: boolean; sequence: string; rate: Rate; size: { width: number; height: number }; endTicks: number } | null>(null);
  const flushTimers = useRef<{ raf: number; timer: number }>({ raf: 0, timer: 0 });
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    pending.current = { host, project: shown, has: view.has, sequence: view.sequence, rate, size, endTicks };
    const t = flushTimers.current;
    if (t.raf || t.timer) return;
    const flush = () => {
      window.cancelAnimationFrame(t.raf); window.clearTimeout(t.timer);
      t.raf = 0; t.timer = 0;
      const c = pending.current;
      pending.current = null;
      if (c) c.host.configure({ project: c.has && c.project ? projectToJson(c.project) : "", sequence: c.sequence, rate: c.rate, size: c.size, endTicks: c.endTicks });
      if (c && restartedHost.current === c.host) {
        // A restarted preview shows the frame the old one showed (its player starts at 0 and would otherwise move the playhead there).
        restartedHost.current = null;
        const frame = store.getState().playhead;
        pendingSeek.current = { frame, until: performance.now() + 2000 };
        c.host.player.seek(frame);
      }
    };
    // After the frame that shows the edit has painted (animation frame, then a task), so stringifying and posting the project never delays that paint.
    t.raf = window.requestAnimationFrame(() => { t.timer = window.setTimeout(flush, 0); });
    t.timer = window.setTimeout(flush, 80); // a hidden tab has no animation frames
  }, [shown, hostVersion, rate.num, rate.den, size.width, size.height, endTicks, view.sequence, view.has, store]);
  useEffect(() => () => { const t = flushTimers.current; window.cancelAnimationFrame(t.raf); window.clearTimeout(t.timer); t.raf = 0; t.timer = 0; pending.current = null; }, []);

  // The timeline (or anything else) moved the playhead: show that frame. A store subscription, not a render dependency: a tick does not re-render this panel.
  useEffect(() => {
    let seen: number | null = null;
    const follow = () => {
      const frame = store.getState().playhead;
      if (frame === seen) return;
      seen = frame;
      if (trimHold.current) return;
      const echo = echoes.current;
      const p = playerRef.current;
      if (echo.has(frame)) {
        for (const f of echo) if (f <= frame) echo.delete(f);
        // A stale echo (the player published this frame earlier, while the playhead already was there) must not swallow a real request such as Home:
        // it is an echo only while the player really shows that frame, or is playing (state then lags the player).
        if (!p || p.isPlaying || p.frame === frame) return;
      }
      // Up to 2 s: a seek right after a frame-rate or canvas change waits for the player to re-configure (~0.5 s on a slow machine), and the
      // frame it re-publishes on the way must not pull the playhead back (an In point set then landed at 0, time-keys smoke on CI).
      if (p) pendingSeek.current = { frame, until: performance.now() + 2000 };
      p?.seek(frame);
    };
    follow();
    return store.subscribe(follow);
  }, [store]);

  // The frame under a dragged trim edge: at most one seek per animation frame (the player keeps only the latest request, so a fast drag is not a decode storm); on release the picture goes back to the playhead.
  useEffect(() => {
    let raf = 0;
    const flush = () => {
      raf = 0;
      const f = trimPreview.get(), p = playerRef.current;
      if (f !== null && p) p.seek(f);
    };
    const on = () => {
      const f = trimPreview.get(), p = playerRef.current;
      if (f !== null) { trimHold.current = true; if (!raf) raf = window.requestAnimationFrame(flush); return; }
      window.cancelAnimationFrame(raf); raf = 0;
      if (!trimHold.current) return;
      trimHold.current = false;
      const back = store.getState().playhead;
      if (p) { pendingSeek.current = { frame: back, until: performance.now() + 400 }; p.seek(back); }
    };
    const off = trimPreview.subscribe(on);
    return () => { off(); window.cancelAnimationFrame(raf); trimHold.current = false; };
  }, [store]);

  // Canvas backing store follows the panel at real device pixels.
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const fit = () => {
      const r = box.getBoundingClientRect();
      // The backing store always has the sequence's shape, even while the box is still animating from the old one (the first big photo of a
      // project: 16:9 -> 3:4). Sized from the box's current shape it showed the picture squeezed until the debounced resize (lane AL).
      const shape = size.width > 0 && size.height > 0 ? size.width / size.height : r.width / Math.max(1, r.height);
      const s = canvasBackingSize(Math.min(r.width, r.height * shape), Math.min(r.height, r.width / shape), window.devicePixelRatio || 1, size);
      hostRef.current?.resize(s.width, s.height);
    };
    fit();
    // The box animates when the shape changes (and while a splitter is dragged): resize the backing store once it settles, not on every frame of it.
    let timer = 0;
    const ro = new ResizeObserver(() => { window.clearTimeout(timer); timer = window.setTimeout(fit, 120); });
    ro.observe(box);
    return () => { window.clearTimeout(timer); ro.disconnect(); };
  }, [size.width, size.height, view.has, hostVersion]);

  // Transport keys. Space and the shuttle keys also work with the timeline focused; the arrows, Home and End are the timeline's (it listens on the whole editor, UX r15).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const el = e.target as HTMLElement;
      if (e.key === "Escape" && fsRef.current === "overlay") { setFs("off"); e.preventDefault(); return; }
      if (e.key === "Escape" && document.fullscreenElement && document.fullscreenElement === stageRef.current) { void document.exitFullscreen().catch(() => undefined); e.preventDefault(); return; } // the browser also does this; kept for embedded webviews that do not
      const typing = !!el.closest("input:not([type=range]), select, textarea, [contenteditable=true]");
      const onButton = !!el.closest("button");
      const p = playerRef.current;
      if (!p || typing) return;
      const k = e.key;
      const pv = resolveKey(e, "global", currentKeymap())?.command;
      if (pv?.c === "preview") { if (!e.repeat && !(onButton && e.code === "Space")) { e.preventDefault(); doPreview(pv.what); } return; }
      let handled = true;
      if (e.code === "Space") { if (onButton || e.repeat) return; p.toggle(); }
      else if (/^[jkl]$/i.test(k)) { if (e.repeat) return; p.key(k.toUpperCase() as "J" | "K" | "L"); }
      else if (k === "," && !e.defaultPrevented) p.step(-1); // `,` `.` with a clip selected nudge the clip (the timeline took the key): the playhead stays
      else if (k === "." && !e.defaultPrevented) p.step(1);
      else handled = false;
      if (handled) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const fsRef = useRef(fs);
  fsRef.current = fs;
  const toggleFullscreen = useCallback(() => {
    const el = stageRef.current;
    if (!el) return;
    if (document.fullscreenElement) { void document.exitFullscreen().catch(() => undefined); return; }
    if (fsRef.current === "overlay") { setFs("off"); return; }
    // iPhone has no element fullscreen: a fixed overlay over the whole app does the same job.
    // A touch phone also takes the overlay (UX r15 D9): Chrome on Android shows a "press and hold to exit" notice over real fullscreen that covers the controls.
    const phone = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches && Math.min(window.innerWidth, window.innerHeight) <= 500;
    if (!phone && el.requestFullscreen && document.fullscreenEnabled) el.requestFullscreen().catch(() => setFs("overlay"));
    else setFs("overlay");
  }, []);
  const toggleLoop = useCallback(() => { const next = !loopRef.current; loopStore.set(next); announce(t(next ? "preview.loop.on" : "preview.loop.off")); }, [t]);
  const doPreview = (what: "fullscreen" | "loop") => (what === "fullscreen" ? toggleFullscreen() : toggleLoop());
  const doPreviewRef = useRef(doPreview);
  doPreviewRef.current = doPreview;
  useEffect(() => {
    const sync = () => setFs(document.fullscreenElement && document.fullscreenElement === stageRef.current ? "native" : fsRef.current === "overlay" ? "overlay" : "off");
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  // The palette (and the shortcuts dialog's rows) run the same two commands.
  useEffect(() => {
    const on = (e: Event) => {
      const c = (e as CustomEvent<{ c?: string; what?: "fullscreen" | "loop" }>).detail;
      if (c?.c === "preview" && c.what) doPreviewRef.current(c.what);
      else if (c?.c === "play") playerRef.current?.toggle(); // the phone Edit sheet's mini transport
    };
    window.addEventListener(COMMAND_EVENT, on);
    return () => window.removeEventListener(COMMAND_EVENT, on);
  }, []);
  // M5 lane AM: leaving OverCut (another app, a call, the lock screen, another tab) pauses playback, as CapCut does: a phone stops drawing a page in
  // the background, so the sound would run on with no picture and the playhead would be somewhere else on return. Coming back leaves it paused.
  useEffect(() => {
    const onVis = () => {
      const p = playerRef.current;
      if (document.visibilityState !== "hidden" || !p?.isPlaying) return;
      rangeRun.current = null;
      p.pause();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  const picking = usePicking();
  const p = () => playerRef.current;
  const stepBack = useHoldRepeat((n) => playerRef.current?.step(-n)); // press and hold repeats, then speeds up (r16 PHONE-9)
  const stepForward = useHoldRepeat((n) => playerRef.current?.step(n));
  const ar = size.width / size.height;
  // Handles only while the playhead is on the selected video clip (otherwise there is no picture to grab).
  const sel = view.has ? selectedVideoClip(project, selection) : null;
  const onSel = useProjectStore((s) => onClipAt(sel, s.playhead, rate));
  const handled = sel && onSel ? sel : null;
  // Android audit 2026-12-31: the missing-file frame is the picture now, so no move/scale frame over it (its grab area covered "Choose file" and taps moved the unseen clip).
  const missingId = useMissingAt(missing, rate);
  const missingUp = !!missingId && !!onRelink && !playing;
  const showHandles = !!handled && !readOnly && handlesOn && fs === "off" && !missingUp; // a full-screen preview is for looking: no editing frame on the picture (DESK-8)
  const canvasText = canvasSummary(size, rate);
  // T2-07: a project with only sound shows a waveform and a note instead of an empty black frame (the meters beside it show the level).
  const soundOnly = useMemo(() => { const seq = project?.sequences[0]; return view.has && !!project && !!seq && !sequenceHasPicture(project, seq); }, [project, view.has]);
  const badge = rateLabel(playing ? speed : 1);
  const idle = useIdleHide(fs !== "off"); // full screen: the controls hide after 2 s without a move, tap or key
  // Sim8 M1 (P0): titles are drawn above the video, so the title under the pointer takes the click, and a double-click on it opens its words for typing
  // (focus in the Text tab's field), never the full-screen toggle and never the timeline's one-letter shortcuts.
  const titleUnder = (e: { clientX: number; clientY: number }): Clip | null => {
    const r = boxRef.current?.getBoundingClientRect();
    if (!r || !r.width || !r.height || !view.has || playing || picking || fs !== "off") return null;
    const now = (store.getState().playhead * TICKS_PER_SECOND * rate.den) / rate.num;
    return titleAt(project, now, size, ((e.clientX - r.left) / r.width) * size.width, ((e.clientY - r.top) / r.height) * size.height, (c) => {
      const font = c.text?.font ?? "sans", m = c.text ? canvasMeasure(font) : null;
      return m && c.text ? textBlock(c.text, size.width, size.height, m, canvasVert(font) ?? 1.2) : null;
    });
  };
  /** The topmost picture clip under the pointer (a tap on a frame selects its clip in the timeline); a title takes the tap first. */
  const clipUnder = (e: { clientX: number; clientY: number }): Clip | null => {
    const r = boxRef.current?.getBoundingClientRect();
    if (!r || !r.width || !r.height || !view.has || playing || picking || fs !== "off") return null;
    const now = (store.getState().playhead * TICKS_PER_SECOND * rate.den) / rate.num;
    return clipAt(project, now, size, ((e.clientX - r.left) / r.width) * size.width, ((e.clientY - r.top) / r.height) * size.height, (m) => pictureOf?.(m));
  };
  const pickTitle = (e: RPointerEvent<HTMLDivElement>) => {
    if (e.button > 0 || !e.isPrimary || missingUp) return; // a tap on the missing-file frame is for its button, not a pick of the clip behind it
    const title = titleUnder(e), hit = title ?? clipUnder(e);
    // A title already alone in the selection keeps it; a picture that is anywhere in the selection (a clip selected with its linked sound) keeps it too, so its drag and pinch still work.
    if (!hit || (title ? selection.size === 1 && selection.has(hit.id) : selection.has(hit.id))) return;
    e.stopPropagation(); // the selected video's frame under it must not start a drag
    store.setSelection(new Set([hit.id]));
  };
  const onCanvasDouble = (e: RMouseEvent<HTMLDivElement>) => {
    const hit = readOnly ? null : titleUnder(e);
    if (!hit) { if (view.has) toggleFullscreen(); return; }
    e.preventDefault();
    store.setSelection(new Set([hit.id]));
    requestWordsFocus(hit.id, true);
    requestDetails({ tab: "text" });
  };
  const toggleSafe = () => { const next = !safe; setSafe(next); saveSafeAreas(next); announce(t(next ? "preview.safe.on" : "preview.safe.off")); };

  return (
    <section className="stage" ref={stageRef} data-fs={fs === "off" ? undefined : fs} data-idle={idle || undefined} data-handles={showHandles && !playing ? "on" : undefined} aria-label={t("preview.label")} data-testid="panel-preview">
      <div className="stage-view" data-testid="preview-stage" onPointerDown={(e) => { tap.current = e.isPrimary ? { x: e.clientX, y: e.clientY } : null; }} onPointerUp={(e) => {
        // r16 PHONE-1: a tap outside the picture frame deselects the clip (touch and pen; a mouse click on the empty stage keeps its old meaning).
        const t0 = tap.current; tap.current = null; // a second finger (pinch) or a drag is not a tap
        if (!showHandles || e.pointerType === "mouse" || !e.isPrimary || !t0 || Math.hypot(e.clientX - t0.x, e.clientY - t0.y) > 10) return;
        if ((e.target as HTMLElement).closest(".th, .tc, .loop-btn, .fs-btn, button")) return;
        store.setSelection(new Set());
      }}>
        <ProxyCaption />
        <div ref={boxRef} className={showHandles && !playing ? "canvas framed" : "canvas"} style={{ ["--ar" as string]: ar, aspectRatio: String(ar) }} data-loaded={view.has} onPointerDownCapture={pickTitle} onDoubleClick={onCanvasDouble}>
          <canvas key={canvasGen} ref={canvasRef} className="preview-canvas" data-testid="preview-canvas" aria-label={t("preview.canvas")} role="img" />
          {comparing && <span className="compare-badge" data-testid="compare-badge">{t("colour.compare.before")}</span>}
          {picking && (
            <div className="pick-layer" data-testid="pick-layer" role="button" tabIndex={0} aria-label={t("effects.pick.layer")}
              onPointerDown={(e) => { const r = e.currentTarget.getBoundingClientRect(); void finishPick((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height); }}
              onKeyDown={(e) => { if (e.key === "Escape") cancelPick(); else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); void finishPick(0.5, 0.5); } }}>
              <span className="pick-hint">{t("effects.pick.hint")}</span>
            </div>
          )}
          {!view.has && (
            <div className="canvas-hint">
              <Icon name="film" size={30} />
              <span>{t("preview.hint")}</span>
              {!hasMedia && (
                <>
                  <button className="chip-btn" disabled={!engine} onClick={open} data-testid="preview-import" data-guide="import">
                    <Icon name="upload" size={20} /><span>{t("media.import")}</span>
                  </button>
                  <button className="chip-btn" disabled={!engine} aria-disabled={sampleBusy} onClick={() => { if (!sampleBusy) void trySample(); }} title={t("guide.sample.tryHint")} data-testid="preview-sample">
                    <Icon name="film" size={20} /><span>{t("guide.sample.try")}</span>
                  </button>
                </>
              )}
              {sampleFailed && <span role="alert" data-testid="preview-sample-failed">{t("guide.sample.failed")}</span>}
            </div>
          )}
          {view.has && !drawing && !soundOnly && !problem && !(missingUp && missing) && (
            <div className="canvas-hint canvas-wait" role="status" data-testid="preview-waiting">
              <span className="wait-ring" aria-hidden="true" />
              <span>{t("preview.waiting")}</span>
            </div>
          )}
          {soundOnly && (
            <div className="canvas-hint canvas-sound" data-testid="preview-sound-only">
              <WaveGlyph className="ex-wave preview-wave" />
              <strong>{t("preview.soundOnly")}</strong>
              <span>{t("preview.soundOnly.hint")}</span>
            </div>
          )}
          {missingUp && missing && onRelink && <MissingFrame id={missingId} missing={missing} poster={posterOf?.(missingId)} onRelink={onRelink} />}
          {showHandles && !playing && handled && <HandlesLayer clip={handled} rate={rate} size={size} boxRef={boxRef} picture={pictureOf?.(handled.media)} hidden={playing} onEdit={(next, key, what) => editTransform(handled.id, next, key, t(`preview.undo.${what}`))} />}
          {safe && view.has && !soundOnly && <SafeAreaGuides size={size} />}
          {badge && <span className="rate-badge" aria-live="polite">{badge}</span>}
        </div>
        <AudioMeters />
        {field}
      </div>
      {problem && <p className="preview-problem" role="alert" data-testid="preview-problem">{problem}</p>}
      <div className="player-bar">
        <Timecode rate={rate} endFrame={view.has ? endFrame : 0} label={t("player.goTo")} fieldLabel={t("player.time")} onSeek={(f) => playerRef.current?.seek(f)} />
        <div className="transport" role="toolbar" aria-label={t("player.toolbar")}>
          <button className="icon-btn" aria-label={t("player.start")} title={tip(t("player.start"), "Home")} onClick={() => p()?.seek(0)} data-testid="player-start"><Icon name="back" size={20} /></button>
          <button className="icon-btn step-hold" aria-label={t("player.stepBack")} title={tip(t("player.stepBack"), ",")} data-testid="step-back" {...stepBack}><Icon name="stepBack" size={20} /></button>
          <button className="play" data-focus-home data-testid={playing ? "player-pause" : "player-play"} aria-label={playing ? t("player.pause") : t("player.play")} title={tip(playing ? t("player.pause") : t("player.play"), "Space · J K L")} onClick={() => p()?.toggle()}><Icon name={playing ? "pause" : "play"} size={24} /></button>
          <button className="icon-btn step-hold" aria-label={t("player.stepForward")} title={tip(t("player.stepForward"), ".")} data-testid="step-forward" {...stepForward}><Icon name="stepForward" size={20} /></button>
          <button className="icon-btn" aria-label={t("player.end")} title={tip(t("player.end"), "End")} onClick={() => p()?.seek(p()!.endFrame)} data-testid="player-end"><Icon name="forward" size={20} /></button>
        </div>
        <div className="player-extras">
          <div className="pb-undo" data-testid="pb-undo" />
          <ProxyHint />
          <QualityControls playing={playing} />
          {prepShown && prep !== null && (
            <span className="prep-ring" role="status" data-testid="scrub-prep" title={t("scrub.preparing", { percent: prep })}>
              <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="9" pathLength="100" className="prep-track" /><circle cx="12" cy="12" r="9" pathLength="100" className="prep-arc" strokeDasharray={`${prep} 100`} /></svg>
              <span className="sr-only">{t("scrub.preparing", { percent: prep })}</span>
            </span>
          )}
          <button className="icon-btn loop-btn" aria-pressed={loop} aria-label={t("preview.loop")} title={`${t("preview.loop")} (R)`} onClick={toggleLoop} data-testid="loop-toggle"><Icon name="loop" size={20} /></button>
          <button className="icon-btn safe-btn" aria-pressed={safe} aria-label={t("preview.safe")} title={t("preview.safe.hint")} onClick={toggleSafe} data-testid="safe-toggle"><Icon name="safeArea" size={20} /></button>
          <button className="icon-btn fs-btn" aria-pressed={fs !== "off"} aria-label={t(fs === "off" ? "preview.fullscreen" : "preview.fullscreen.exit")} title={withKey(t("preview.fullscreen"), "view.fullscreen")} onClick={toggleFullscreen} data-testid="fullscreen-toggle"><Icon name={fs === "off" ? "fullscreen" : "fullscreenExit"} size={20} /></button>
          <button className="ratio chip-btn" onClick={onCanvas} aria-label={t("canvas.open", { summary: canvasText })} title={t("canvas.hint")} data-testid="canvas-open">
            <Icon name="canvas" size={20} /><span>{ratioLabel(size)}</span>
          </button>
        </div>
      </div>
    </section>
  );
}
