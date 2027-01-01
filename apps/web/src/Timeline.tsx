import { isTyping } from "./commands/typing";
import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { Engine, Op, Project } from "@app/engine-client";
import { importedMediaHost } from "./media/engine-host";
import { FakeMediaHost, routeMedia } from "./media/host";
import { editErrorName } from "./timeline/editError";
import { MediaLayer } from "./timeline/media-layer";
import { setFrameSource } from "./media/frameSource";
import { useImportPicker } from "./media/MediaBin";
import type { Source } from "./media/sources";
import { announce } from "./a11y/announcer";
import { useI18n } from "./i18n";
import { Icon } from "./icons";
import { FPS } from "./timecode";
import { copyClips, duplicateAt, planPlacement, selectedTrack, type Held } from "./timeline/clipboard";
import { clampN, closeStartGap, deleteOps, expandLinks, groupReps, linkedTrimOps, mirrorTrims, type Say, editable, indicesOf, moveOps, moveRoom, newClipId, snapDelta, splitFallback, splitOps, splittable, trimRange, trimTarget, linkOps, unlinkOps, groupOps, ungroupOps } from "./timeline/edit";
import { closeGapOps, mainTrack, laneStep, magneticTrimOps, newLaneKind, onMagnetic, rippleRange, rollCuts, rollRangeAll, rollOps, rippleDeleteOps, slideOps, slideRange, slipOps, slipRange, snapTo, TOOLS, type Tool } from "./timeline/ripple";
import { clipboardState } from "./commands/availability";
import { openMixer } from "./mixer/mixerModel";
import { COMMAND_EVENT, EXPORT_EVENT, PALETTE_EVENT, PLAY_RANGE_EVENT } from "./commands/palette";
import { requestRecord } from "./record/events";
import { selectionText } from "./inspector/detailsModel"; // the same words and number as the Details header
import { closeSelectedGapOps, gapSelection } from "./timeline/gaps";
import { fitSeconds, fitToVideoPlan, importFitPlan, isVoiceOverName, newOverrun, pictureEndTicks, type FitPlan, type OverrunMemory } from "./timeline/fitMusic";
import { opsLabelKey, SAY_LABELS } from "./timeline/historyLabels";
import { ACTION_TOAST_MS } from "./projectConfirm";
import "./timeline/r17.css";
import { addMarkerPlan, clearAllMarkerOps, nextMarkerName, stamp, stampSec, clearRangePlan, frameTick, loopPlan, markerAtTick, moveMarkerPlan, rangePlan } from "./timeline/markers";
import { MarkerList, MarkerMenu, type MarkerAction } from "./timeline/MarkerMenu";
import { deleteMarkerOp, newProject, setMarkerPropsOp, setRangeOp } from "@app/engine-client";
import { rangeCutOps } from "./timeline/rangeCut";
import { hopStep } from "./timeline/arrange";
import { volumeOps } from "./timeline/audioEdit";
import { attachOps, detachOps } from "./timeline/detach";
import { ToolbarMenu } from "./timeline/ToolbarMenu";
import { ToolButton } from "./layout/ToolButton";
import { requestDetails } from "./layout/toolStrip";
import { dropNotice, postNotice } from "./layout/notices";
import { loopStore } from "./preview/loopStore";
import { snapStore } from "./timeline/snapStore";
import { magneticStore } from "./timeline/magneticStore";
import { multiSelectStore } from "./timeline/multiSelectStore";
import { soloTrimStore } from "./timeline/soloTrimStore";
import type { IconName } from "./icons";
import { chordLabel } from "./commands/registry";
import { currentKeymap } from "./commands/keymap";
import { buildScene, TICKS_PER_SECOND, type Scene } from "./timeline/scene";
import { nameSynthetic } from "./nested/adjustModel";
import { NestBar, nestCommand } from "./nested/NestBar";
import { selectedNested } from "./nested/nestModel";
import { globalCommand, type Command } from "./timeline/shortcuts";
import { clampPps, fitPps, LONG_SEC, phoneOpenPps, formatTick, gut, ppsToSlider, shouldAutoFit, sliderToPps } from "./timeline/view";
import { CUE_INSET } from "./timeline/touch";
import { loadZoom, saveZoom, zoomStore } from "./timeline/zoomStore";
import { clipMenuItems } from "./timeline/clipMenu";
import { extendOps, placeOps, replaceOps, sourceOf, targetClip } from "./timeline/classicEdits";
import { binChoice, binHasAudio } from "./timeline/binChoice";
import { muteOps, mutableSounds, soundTarget } from "./inspector/audioModel";
import { beatMarkerOps, clearBeatOps, cutToBeatPlan } from "./timeline/markersBeats";
import { sceneTargetOf, silenceTargetOf } from "./timeline/smartCut";
import { beatEditTarget, type BeatEditTarget } from "./timeline/beatEdit";
import { openBeats, BeatError } from "@app/engine-client";
import { selectedVideoClip } from "./inspector/Inspector";
import { opacityKeyOps } from "./inspector/keyframeModel";
import { clipSpan, speedOps, speedTarget, toRational, SPEED_PRESETS, formatSpeed } from "./inspector/speedModel";
import { TimelineCanvas, type CanvasHandle, type PlayheadSource } from "./timeline/TimelineCanvas";
import { Overview } from "./timeline/Overview";
import { CUE_OF, emitCue } from "./timeline/commitCue";
import { haptic } from "./timeline/haptics";
import { TrackMenu, type TrackAction, type TrackMenuTarget } from "./timeline/TrackMenu";
import { addTrack, removeTrack, renameTrack, reorderTrack, toggleTrack } from "./timeline/tracks";
import { useProjectStore, useStore } from "./store/projectStore";
import { speedFollowPlan } from "./timeline/speedFollow";
/** Touch screens have nothing to drop files from: the empty-timeline hint only mentions what they can do. */
/** The phone bar (<= 480 px) drops the zoom buttons and the clip tools, so the More menu carries them there; wider bars show them, and More does not repeat them (customer r15: "too long, I don't understand a thing there"). */
/** The snapping and ripple switches leave the bar at 720 px and below (CSS); they come back as rows of the More menu. */
const landscapePhone = (): boolean => typeof matchMedia === "function" && matchMedia("(orientation: landscape) and (max-height: 500px) and (max-width: 1000px)").matches; // r16 PHONE-11: its narrow bar keeps only undo, redo, tools, More and Fit
const switchesInMenu = (): boolean => landscapePhone() || (typeof matchMedia === "function" && matchMedia("(max-width: 720px)").matches);
/** Clips a person sees: a picture and its linked sound are one (M5P-51: "Duplicated 2 clips" for the one clip clicked). */
const shownCount = (sc: { link: string[]; id: string[] }, idx: readonly number[]) => new Set(idx.map((i) => sc.link[i] || sc.id[i])).size;
const narrowBar = (): boolean => typeof matchMedia === "function" && matchMedia("(max-width: 480px)").matches;
/** EP-13: a portrait tablet's bar (720-899 px) has no room for Overlay; it moves to More there (Fit was cut off the right edge). */
const tabletBar = (): boolean => typeof matchMedia === "function" && matchMedia("(min-width: 720px) and (max-width: 899px)").matches;
import { isTouchScreen as coarsePointer } from "./touchWords";
import { jumpRegion } from "./a11y/regions";

export const TIMELINE_SECONDS = 60;
export const END_FRAME = TIMELINE_SECONDS * FPS;

type Props = {
  playing: boolean;
  /** Short visible message (toast). */
  onNotice: (what: string) => void;
  /** Benchmark/dev hook. */
  onReady?: (h: CanvasHandle) => void;
  /** Frames per second and length (frames) of the previewed sequence; defaults are the sample timeline's. */
  fps?: number;
  endFrame?: number;
  /** Engine for waveform extraction; without it the canvas draws placeholders. */
  engine?: Engine | null;
  /** The file behind an imported media id (the bin's), for real waveforms and filmstrips; without it imported clips show placeholders. */
  fileOf?: (id: string) => Promise<File | null>;
  /** Ids (comma separated) of the media whose file is readable right now: media that turns up here after being offline is requested again. */
  readyIds?: string;
  /** A media-bin card was dropped on the timeline canvas: place it at this tick. */
  onDropMedia?: (id: string, tick: number, track?: string) => void;
  /** "Add media at playhead" / "Add as overlay on a new track" (the palette, the More menu): the app picks the media (the bin's concern) and puts it at `tick`. */
  onAddMedia?: (overlay: boolean, tick: number) => void;
  /** M5 lane AG: put a blank (black, `timeline/blank.ts`) at `tick`, or exactly into `gap` (seconds; the gap menu's "Fill with blank"). The bin makes the picture. */
  onAddBlank?: (tick: number, gap?: { start: number; end: number }, ticks?: number) => void;
  /** Files picked with the timeline's own "Import media" (Ctrl/Cmd+I, the palette, the + in the track column): the app imports them like any other pick. */
  onImport?: (s: Source[]) => void;
};

const typing = isTyping;
const NO_SELECTION: ReadonlySet<string> = new Set();
/** M5P-15: labels from the same function as the cheat sheet (⌘ on Apple devices). */
const KEYS = { rippleDel: chordLabel("Shift+Delete"), closeGap: chordLabel("Mod+Delete"), undo: chordLabel("Mod+Z"), redo: chordLabel("Mod+Shift+Z"), split: "S", del: chordLabel("Delete"), dup: chordLabel("Mod+D"), copy: chordLabel("Mod+C"), cut: chordLabel("Mod+X"), paste: chordLabel("Mod+V") };
/** The history step name (lower case, "Undo <name>") for an edit, from the message that announces it. */
/** The first key of a registry command as shown to the user ("" when it has none). */
/** Where a menu opened from the keyboard or the palette sits: near the timeline's top left corner. */
const canvasAnchor = (): DOMRect => { const r = document.querySelector("[data-testid=timeline-canvas]")?.getBoundingClientRect(); return new DOMRect((r?.left ?? 0) + 80, (r?.top ?? 0) + 40, 1, 1); };
const keyHint = (id: string): string => { const k = currentKeymap().get(id)?.[0]; return k ? chordLabel(k) : ""; };
const DONE = { undo: ["timeline.say.undo", "timeline.say.nothing.undo"], redo: ["timeline.say.redo", "timeline.say.nothing.redo"] } as const;
const TOOL_ICON: Record<Tool, IconName> = { select: "toolSelect", ripple: "toolRipple", roll: "toolRoll", slip: "toolSlip", slide: "toolSlide" };
const say = (key: string, values?: Say["values"]): Say => ({ key, values });

const HistoryDialog = lazy(() => import("./timeline/EditDialogs").then((m) => ({ default: m.HistoryDialog })));
const SmartCutDialog = lazy(() => import("./timeline/SmartCutDialog").then((m) => ({ default: m.SmartCutDialog }))); // M5 lane AQ
const BeatEditDialog = lazy(() => import("./timeline/BeatEditDialog").then((m) => ({ default: m.BeatEditDialog }))); // AI-12
const TimingDialog = lazy(() => import("./timeline/EditDialogs").then((m) => ({ default: m.TimingDialog })));

const NOOP_IMPORT = (): void => undefined;
/** Set once the Mark tip has been shown (M5 lane AG). */
const MARK_TIP_KEY = "overcut.markTip";

export function Timeline({ playing, onNotice, onReady, fps = FPS, endFrame = END_FRAME, engine, fileOf, readyIds = "", onDropMedia, onAddMedia, onAddBlank, onImport }: Props) {
  const { t } = useI18n();
  // The sample project uses synthetic media; imported files are decoded by the engine from the bin's files (placeholders while extracting or offline).
  const fileOfRef = useRef(fileOf);
  fileOfRef.current = fileOf;
  const media = useMemo(() => {
    if (!engine) return undefined;
    const real = importedMediaHost(engine, async (id) => (await fileOfRef.current?.(id)) ?? null);
    return new MediaLayer(engine, routeMedia(new FakeMediaHost({ seconds: 30 }), real));
  }, [engine]);
  // FU-18: the effect and look tiles draw the frame under the playhead; they ask the filmstrip's thumbnail service for it.
  useEffect(() => {
    if (!media) return;
    setFrameSource((m, s) => media.thumbs.frameAt(m, s));
    return () => setFrameSource(null);
  }, [media]);
  // The one shared project (M1-024): read here, changed only through the store's engine ops. Without a project the sample is shown read-only.
  const store = useStore();
  // M2.1-UX-34 (h): an edit applied without a name (a clip or an overlay added from Media) is named from its operations, never a bare "Edit" in History.
  useEffect(() => { store.setUnnamedLabel((ops) => t(opsLabelKey(ops))); return () => store.setUnnamedLabel(null); }, [store, t]);
  const project = useProjectStore((s) => s.project);
  const canUndo = useProjectStore((s) => s.canUndo);
  const canRedo = useProjectStore((s) => s.canRedo);
  const selected = useProjectStore((s) => s.selection);
  const undoLabel = useProjectStore((s) => s.undoLabel);
  const redoLabel = useProjectStore((s) => s.redoLabel);
  // Media that became readable (relink, permission restored) is asked for again; media that left the project closes its decoder handle.
  const known = useRef(new Set<string>());
  const readyBefore = useRef(new Set<string>());
  useEffect(() => {
    if (!media) return;
    const inProject = new Set((project?.media ?? []).map((m) => m.id));
    for (const id of [...known.current]) if (!inProject.has(id)) { known.current.delete(id); readyBefore.current.delete(id); void media.release(id); }
    for (const id of inProject) known.current.add(id);
    const ready = new Set(readyIds ? readyIds.split(",") : []);
    for (const id of ready) if (!readyBefore.current.has(id)) { readyBefore.current.add(id); void media.refresh(id); }
    for (const id of [...readyBefore.current]) if (!ready.has(id)) readyBefore.current.delete(id);
  }, [media, project, readyIds]);
  const proj = useMemo(() => ({ ready: project !== null, project, canUndo, canRedo, apply: store.apply, undo: store.undo, redo: store.redo }), [store, project, canUndo, canRedo]);
  const fallback = useMemo(() => newProject(""), []); // while the project opens the timeline is empty, not a placeholder sample (it flashed 14 fake clips and the overview bar)
  const source: Project = project ?? fallback;
  const scene = useMemo(() => nameSynthetic(buildScene(source), source, t), [source, t]);
  // The marker list leaves beats out (M3 T3-03); one array per scene, so the list keeps its focus across renders.
  const listMarkers = useMemo(() => scene.markers.filter((m) => !m.beat), [scene.markers]);
  const setSelected = store.setSelection;
  const onFrame = store.setPlayhead;
  const speak = useCallback((s: Say) => announce(t(s.key, s.values)), [t]);

  const live = useRef({ scene, selected, proj });
  /** The selection the last split made (its right pieces), so a second split in a row can select the piece between the cuts (K1). */
  const lastSplit = useRef<ReadonlySet<string> | null>(null);
  live.current = { scene, selected, proj };
  // The playhead is read on demand and handed to the canvas as a subscription: this component does not re-render on every tick of playback (P-3).
  const playhead = useMemo<PlayheadSource>(() => ({ get: () => store.getState().playhead, subscribe: (cb) => store.subscribe(cb) }), [store]);
  const undoLabelRef = useRef(undoLabel);
  const redoLabelRef = useRef(redoLabel);
  undoLabelRef.current = undoLabel;
  redoLabelRef.current = redoLabel;
  const canvasHandle = useRef<CanvasHandle | null>(null);
  // The in-app clipboard (copies of clips, ADR 0006: pasting inserts new clips through the engine); the dialogs of the second toolbar row.
  const [held, setHeld] = useState<readonly Held[]>([]);
  const heldRef = useRef(held);
  heldRef.current = held;
  clipboardState.copied = held.length > 0;
  clipboardState.range = scene.range !== null;
  const [tool, setTool] = useState<Tool>("select");
  /** The track last clicked: where a paste lands when no clip is selected. */
  const armed = useRef<string | null>(null);
  const [menuOpen, setMenuOpen] = useState<"tool" | "more" | "speed" | null>(null);
  const [bar, setBar] = useState<DOMRect | null>(null);
  const openBar = (which: "tool" | "more" | "speed", el: HTMLElement) => { setBar(el.getBoundingClientRect()); setMenuOpen(menuOpen === which ? null : which); };
  const closeBar = useCallback(() => setMenuOpen(null), []);
  const barName = menuOpen === "tool" ? t("timeline.tools") : menuOpen === "speed" ? t("timeline.speed") : t("timeline.more");
  const [dialog, setDialog] = useState<"history" | "timing" | null>(null);
  /** M5 lane AQ: the open "Split into scenes" / "Remove silent parts" sheet and its clip. */
  const [smart, setSmart] = useState<{ kind: "scenes" | "silence"; clip: string } | null>(null);
  /** AI-12: the open "Cut to the beat" sheet and what it works on. */
  const [beatEdit, setBeatEdit] = useState<BeatEditTarget | null>(null);
  const [menu, setMenu] = useState<{ target: TrackMenuTarget; anchor: DOMRect } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const [markerMenu, setMarkerMenu] = useState<{ id: string; anchor: DOMRect } | null>(null);
  const closeMarkerMenu = useCallback(() => setMarkerMenu(null), []);
  const openMarkerMenu = useCallback((id: string, anchor: DOMRect) => setMarkerMenu({ id, anchor }), []);
  const [markerList, setMarkerList] = useState<DOMRect | null>(null);
  const [listChapters, setListChapters] = useState(false); // M3 T2-06: More > Chapter list opens the list on its Chapters view
  // A gap picked (Show first gap, or a tap on the hatching): the clip selection goes, and it is said with its length (T2-06).
  useEffect(() => gapSelection.subscribe(() => {
    const g = gapSelection.get();
    if (!g) return;
    setSelected(NO_SELECTION);
    speak(say("timeline.say.gapSelected", { seconds: Math.round((g.end - g.start) * 10) / 10, time: stampSec(live.current.scene, g.start) }));
  }), [speak]);
  const closeMarkerList = useCallback(() => setMarkerList(null), []);
  // M5 BL-4 (CapCut behaviour): music added to a project that already has video is cut at the video's end on its own, with a 2 s fade-out; the project
  // keeps the video's length and the song's tail stays on the clip (drag its end back, or Undo in the note). Clips the project opened with are only remembered.
  // m4 sim8 D5 (merged into m5): the camera's own sound never counts and a song is cut once (a split, move or undo makes new ids of the same song). Its
  // first-import quiet set (media/importBatch) is not used here: on m5 music is cut on its own, and the first import is exactly the B0-6 case.
  const fitRun = useRef<(plan: FitPlan) => void>(() => undefined);
  const seenClips = useRef<{ project: string; mem: OverrunMemory } | null>(null);
  useEffect(() => {
    if (!project) return;
    const s = seenClips.current;
    if (!s || s.project !== project.id) { const mem: OverrunMemory = { ids: new Set(), offered: new Set() }; newOverrun(scene, mem, true); seenClips.current = { project: project.id, mem }; return; }
    const mediaName = (clip: string): string | undefined => { for (const sq of project.sequences) for (const tr of sq.tracks) { const c = tr.clips.find((x) => x.id === clip); if (c) return project.media.find((m) => m.id === c.media)?.name; } return undefined; };
    const over = newOverrun(scene, s.mem).filter((i) => !isVoiceOverName(mediaName(scene.id[i]!) ?? "")); // a voice-over take stays where it was recorded
    if (over.length === 0) return;
    const find = (id: string) => { for (const sq of project.sequences) for (const tr of sq.tracks) { const c = tr.clips.find((x) => x.id === id); if (c) return c; } return undefined; };
    const plan = importFitPlan(scene, over, find);
    if (plan.ops.length > 0) fitRun.current(plan);
  }, [project, scene]);
  useEffect(() => () => dropNotice("fit"), []);
  const [clipMenu, setClipMenu] = useState<DOMRect | null>(null);
  const [gapMenu, setGapMenu] = useState<DOMRect | null>(null); // M2.1-UX-34 (i): right-click or long-press on a gap
  const closeGapMenu = useCallback(() => setGapMenu(null), []);
  const closeClipMenu = useCallback(() => setClipMenu(null), []);
  /** "Replace with…" (T2-03): the clip being replaced and where its media picker opens (where the clip menu was, else over the timeline). */
  const [replaceMenu, setReplaceMenu] = useState<{ clip: string; anchor: DOMRect } | null>(null);
  const closeReplaceMenu = useCallback(() => setReplaceMenu(null), []);
  const clipMenuAnchor = useRef<DOMRect | null>(null);
  clipMenuAnchor.current = clipMenu;
  const closeDialog = useCallback(() => setDialog(null), []); // the native dialog hands focus back to the button that opened it
  const lengthSec = Math.max(endFrame / fps, scene.endSec);
  const lengthRef = useRef(lengthSec);
  lengthRef.current = lengthSec;
  const sceneRef = useRef(scene);
  sceneRef.current = scene;
  // On a phone Fit fits the picture (O1). A first import on a phone (the centred playhead shows half a screen of it at 0:00) never goes below a comfortable
  // AUTO_MIN_PPS, the scale CapCut opens at: an 8 s clip is a thumb's width, not 66 px; Fit by hand still shows everything. A long project (over LONG_SEC)
  // opens at the Fit zoom instead: at 24 px/s three minutes were 12 phone screens to swipe through (slow-spots pass, 2027-01-01).
  const fitTo = useCallback((source: "fit" | "auto") => {
    const h = canvasHandle.current;
    if (!h) return;
    const sec = h.view.centre ? fitSeconds(sceneRef.current, lengthRef.current) : lengthRef.current; // a desktop Fit shows the whole project
    const pps = fitPps(h.view, sec);
    zoomStore.set(source === "auto" && h.view.centre ? phoneOpenPps(pps, sec) : pps, source);
  }, []);
  const fit = useCallback(() => fitTo("fit"), [fitTo]);
  /** M5A-1: the phone's Length shows the clip's two ends (the white handles) on screen. With the centred playhead the playhead goes inside the clip
   *  (its middle, unless it is already inside) and the zoom only ever goes out, just enough for both ends to sit CUE_INSET px in from the sides. */
  const lengthScene = useRef<Scene | null>(null);
  const revealClip = useCallback((sc: Scene, i: number) => {
    const h = canvasHandle.current;
    if (!h || !h.view.centre) return;
    const v = h.view, a = sc.start[i]!, b = sc.end[i]!;
    const fs = sc.frameTicks / TICKS_PER_SECOND; // one frame in seconds (the sequence's own rate, never a fixed 30)
    let p = store.getState().playhead * fs;
    if (p < a || p > b) { p = (a + b) / 2; store.setPlayhead(Math.round(p / fs)); }
    const half = Math.max(40, (v.width - gut(v)) / 2 - CUE_INSET);
    const need = half / Math.max(fs, p - a, b - p);
    if (need < v.pps) zoomStore.set(clampPps(need), "user");
    h.invalidate();
  }, [store]);
  const getHandle = useCallback(() => canvasHandle.current, []);
  const ready = useCallback((h: CanvasHandle) => { canvasHandle.current = h; onReady?.(h); }, [onReady]);
  // The first clips on an empty timeline fill the width (a 1 s clip must not be 40 px on a 30 s ruler), and an import or add that runs past the right edge
  // fits once more, unless the person set the zoom by hand (L-06). Opening a project keeps its zoom.
  const seen = useRef<{ clips: number; end: number } | null>(null);
  useEffect(() => {
    if (project === null) { seen.current = null; return; }
    const prev = seen.current;
    seen.current = { clips: scene.clipCount, end: scene.endSec };
    const h = canvasHandle.current;
    if (!prev || !h) return;
    const v = h.view;
    if (shouldAutoFit({ prevClips: prev.clips, clips: scene.clipCount, prevEndSec: prev.end, endSec: scene.endSec, visibleEndSec: (v.scrollX + v.width - gut(v)) / v.pps, userZoomed: zoomStore.userZoomed() })) fitTo("auto");
  }, [project, scene, fitTo]);

  // A project opens fitted to the width, or at the zoom the person chose in it (r16 PHONE-17): the zoom store is global and starts at 40 px/s, which is a few clips' width after a reload.
  const projectId = project?.id ?? null;
  const zoomedFor = useRef<string | null>(null);
  useEffect(() => {
    if (projectId === null) { zoomedFor.current = null; return; }
    if (zoomedFor.current === projectId) return;
    zoomedFor.current = projectId;
    const saved = loadZoom(projectId);
    if (saved !== null) { zoomStore.set(saved, "user"); return; }
    zoomStore.set(40, "fit"); // never zoomed by hand: the default zoom (the existing auto-fit still widens it when clips outgrow the view)
    // A long project reopened on a phone shows the whole video, as its first import did. The canvas may mount a frame after the project: wait for it.
    let tries = 0, raf = 0;
    const open = () => {
      const h = canvasHandle.current;
      if (!h) { if (++tries < 30) raf = requestAnimationFrame(open); return; }
      if (h.view.centre && fitSeconds(sceneRef.current, lengthRef.current) > LONG_SEC) { fitTo("fit"); h.invalidate(); }
    };
    open();
    return () => cancelAnimationFrame(raf);
  }, [projectId, fitTo]);
  useEffect(() => {
    if (projectId === null) return;
    let timer = 0;
    const off = zoomStore.subscribe(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { if (zoomedFor.current === projectId) saveZoom(projectId, zoomStore.userZoomed() ? zoomStore.get() : null); }, 400);
    });
    return () => { off(); window.clearTimeout(timer); };
  }, [projectId]);

  const commit = useCallback((ops: Op[], s: Say, after?: (out: { changed: boolean }) => void, at?: number) => {
    const p = live.current.proj;
    if (!p.ready) { onNotice(t("timeline.notReady")); return; }
    const labelKey = SAY_LABELS[s.key] ?? opsLabelKey(ops);
    const cue = CUE_OF[s.key];
    // Where the edit lands for the commit cue (seconds): the playhead unless the caller knows better (a ripple delete: where the removed clip began).
    const sec = at ?? (store.getState().playhead * live.current.scene.frameTicks) / TICKS_PER_SECOND;
    p.apply(closeStartGap(live.current.scene, ops), undefined, t(labelKey, s.values)).then((out) => { if (out?.changed) after?.(out); return out; }).then((out) => { if (out?.changed) { speak(s); if (cue) emitCue({ sec, kind: cue }); if (cue === "split") haptic(); } }).catch((e: unknown) => {
      const m = t("timeline.notPossible", { message: t(`timeline.err.${editErrorName(e)}`) });
      onNotice(m);
      announce(m);
    });
  }, [speak, onNotice, t, store]);

  /** "Trim to the video" from anywhere (the offer, the clip menu, the palette, Delete on the black tail, the Export dialog): one edit, then (M2.1-UX-34 e)
   *  a project that now fills less than half the view is zoomed to fit, and (g) one short note says where the sound ends, with Undo. */
  const [fitDone, setFitDone] = useState<string | null>(null);
  // The "sound now ends at …, Undo" note is a notice in the one queue too (M2.1-UX-30).
  useEffect(() => {
    if (!fitDone) { dropNotice("fit-done"); return; }
    postNotice({ key: "fit-done", text: t("timeline.fit.done", { time: fitDone }), ms: ACTION_TOAST_MS, testid: "tl-fit-done", onEnd: () => setFitDone(null),
      action: { label: t("timeline.fit.undo"), testid: "tl-fit-undo", run: () => undoRedo("undo") } });
  }, [fitDone, t]);
  // Lane L (M12): after a new speed change, overlays and titles that sit over the clip are offered the same scaling (one undo step; ignored on undo / redo).
  useEffect(() => {
    let prev = store.getState();
    const off = store.subscribe(() => {
      const cur = store.getState();
      const was = prev;
      prev = cur;
      if (!was.project || !cur.project || was.project.id !== cur.project.id || cur.undoSteps.length !== was.undoSteps.length + 1 || cur.redoSteps.length > 0) return;
      const plan = speedFollowPlan(was.project, cur.project, live.current.scene.frameTicks);
      if (!plan) return;
      postNotice({ key: "speed-follow", text: t("timeline.speedFollow", { count: plan.count }), ms: ACTION_TOAST_MS, testid: "tl-speed-follow",
        action: { label: t("timeline.speedFollow.go"), testid: "tl-speed-follow-go", run: () => { void store.apply(plan.ops, undefined, t("timeline.speedFollow.undoLabel")).then(() => announce(t("timeline.speedFollow.done", { count: plan.count }))).catch(() => onNotice(t("timeline.say.failed"))); } } });
    });
    return () => { off(); dropNotice("speed-follow"); };
  }, [store, t, onNotice]);
  // Eshel 12-14 ("let the user open a gap by dragging a clip"): a drag to the right (or a push on touch) that the next main-track clip held back opens a blank
  // clip of the dragged length before the clip (Magnetic keeps clips together, so a gap is a blank clip). One undo step; the notice says what happened.
  const gapHint = useCallback((id: string, ticks: number) => {
    const sc = live.current.scene, i = sc.id.indexOf(id);
    if (i < 0) return;
    onAddBlank?.(sc.tStart[i]!, undefined, ticks > 0 ? ticks : undefined);
  }, [onAddBlank]);
  useEffect(() => () => dropNotice("gap-hint"), []);
  const applyFit = useCallback((plan: FitPlan) => {
    const endSec = pictureEndTicks(live.current.scene) / TICKS_PER_SECOND;
    commit(plan.ops, say("timeline.say.fitted", { count: plan.clips.length }), (out) => {
      if (!out.changed) return;
      const h = canvasHandle.current;
      if (h) { const v = h.view; if (endSec < (v.width - gut(v)) / v.pps / 2) zoomStore.set(fitPps(v, endSec), "fit"); }
      setFitDone(formatTick(Math.round(endSec), 1));
    });
  }, [commit]);
  fitRun.current = applyFit;

  const undoRedo = useCallback((which: "undo" | "redo") => {
    const p = live.current.proj;
    if (!p.ready) return;
    setFitDone(null); // the note about the last "Trim to the video" is stale once history moves
    const what = which === "undo" ? undoLabelRef.current : redoLabelRef.current;
    (which === "undo" ? p.undo() : p.redo())
      .then((out) => {
        if (out?.changed && what) speak(say(which === "undo" ? "timeline.say.undid" : "timeline.say.redid", { what })); // announced, not toasted: the change on the timeline is the feedback and the Undo/Redo buttons name the step (customer feedback r15: an undo toast after every move is noise)
        else speak(say(DONE[which][out?.changed ? 0 : 1]));
      })
      .catch(() => onNotice(t("timeline.say.failed")));
  }, [speak, onNotice, t]);

  /** A speed preset from the clip menu: the same edit as the Speed inspector (one undo step, a linked sound follows). */
  const setSpeed = useCallback((x: number) => {
    const target = speedTarget(live.current.proj.project, live.current.selected), r = toRational(x);
    if (!target || target.still || !r) return;
    const label = t("speed.undoLabel");
    live.current.proj.apply(speedOps(target.group, r, magneticStore.get()), undefined, label)
      .then(() => { const span = clipSpan(store.getState().project, target.clip.id); if (span) announce(t("speed.announce", { speed: formatSpeed(x), ...span })); })
      .catch(() => onNotice(t("speed.failed")));
  }, [store, onNotice, t]);
  /** "Mute clip" from the clip menu: the same edit as the Details Audio tab (volume 0 and back, remembering the level; one undo step). */
  const toggleMute = useCallback(() => {
    const sounds = mutableSounds(live.current.proj.project, live.current.selected);
    const { ops, muting } = muteOps(sounds);
    if (ops.length === 0) return;
    const name = live.current.proj.project?.media.find((m) => m.id === sounds[0]!.media)?.name ?? "";
    live.current.proj.apply(ops, undefined, t(muting ? "audio.muteUndoLabel" : "audio.unmuteUndoLabel"))
      .then(() => announce(t(muting ? "timeline.say.muted" : "timeline.say.unmuted", { name })))
      .catch(() => onNotice(t("timeline.say.failed")));
  }, [onNotice, t]);
  const setVolume = useCallback((vol: number) => { // M7: the same level for every selected sound, one undo step
    const sounds = mutableSounds(live.current.proj.project, live.current.selected);
    const ops = volumeOps(sounds, vol);
    if (ops.length === 0) return;
    live.current.proj.apply(ops, undefined, t("timeline.volumeUndo", { percent: Math.round(vol * 100) }))
      .then(() => announce(t("timeline.say.volumeAll", { count: sounds.length, percent: Math.round(vol * 100) })))
      .catch(() => onNotice(t("timeline.say.failed")));
  }, [onNotice, t]);
  const { open: openPicker, field: pickerField } = useImportPicker(onImport ?? NOOP_IMPORT, "timeline-media-input");
  const run = useCallback((cmd: Command) => {
    const { scene: sc, selected: sel } = live.current;
    const f = store.getState().playhead;
    const ft = sc.frameTicks;
    const picked = indicesOf(sc, sel);
    const mine = editable(sc, picked);
    const locked = picked.length > 0 && mine.length === 0 ? say("timeline.locked") : null;
    const tick = f * ft; // M5P-1: frames are the sequence's own (23.976, 25, 50...), so ticks come from its frame length, never a fixed 30 fps
    // Audit 6 (K2): with nothing selected, Delete / Shift+Delete act on the In/Out range (lift / extract, Premiere's way) instead of "Nothing selected".
    const rangeCut = (extract: boolean): boolean => {
      if (!sc.range || gapSelection.get()) return false;
      const ops = rangeCutOps(sc, sc.range, extract, newClipId);
      if (ops.length === 0) return false;
      ops.push(setRangeOp(sc.sequenceId, null));
      const s = say(extract ? "timeline.say.range.extracted" : "timeline.say.range.lifted", { seconds: Math.round(((sc.range.end - sc.range.start) * 10) / TICKS_PER_SECOND) / 10 });
      const inFrame = Math.round(sc.range.start / ft);
      // A visible note with Undo: the range may run off screen, and a key press that removes seconds of a film must say so where the eye is.
      commit(ops, s, () => { store.setPlayhead(inFrame); postNotice({ key: "range-cut", text: t(s.key, s.values), ms: ACTION_TOAST_MS, testid: "tl-range-cut",
        action: { label: t("timeline.fit.undo"), testid: "tl-range-undo", run: () => undoRedo("undo") } }); }, sc.range.start / TICKS_PER_SECOND); // the playhead lands on the new join, Premiere's way
      setSelected(NO_SELECTION);
      return true;
    };
    switch (cmd.c) {
      case "palette": window.dispatchEvent(new Event(PALETTE_EVENT)); break;
      case "undo": case "redo": undoRedo(cmd.c); break;
      case "split": {
        // Audit 3 (O5): with nothing selected, Split cuts the picture under the playhead and its sound, CapCut's way; the music and titles above stay
        // whole ("it cut the song too"). Only when the main track has nothing there does it cut whatever is under the playhead (splitFallback).
        let hit = picked.length ? splittable(sc, tick, picked) : splitFallback(sc, tick);
        // EP-5: the selection is elsewhere but the playhead is inside a clip: split what is under the playhead (the main track's clip and its sound),
        // as a person means it; the old refusal blamed the playhead ("Nothing to split here").
        if (hit.length === 0 && picked.length) hit = splitFallback(sc, tick, true);
        if (hit.length === 0) {
          const s = locked ?? say("timeline.say.nothingToSplit");
          speak(s);
          if (!locked) onNotice(t(s.key, s.values)); // not only for screen readers: a sighted user must see why nothing happened
          break;
        }
        const ops = splitOps(sc, hit, tick, newClipId);
        // EP-5: the right-hand pieces (they start at the playhead, "the half under the playhead") become the selection: "split, Delete" drops the rest
        // of the clip, and a later split further on acts on the piece the playhead is in (the left piece stayed selected and the next split was refused).
        const right = new Set(ops.flatMap((o) => (o.op === "split" ? [o.new_id] : [])));
        // Audit 6 (K1/K5: "S, S and the selection is the RIGHT piece, not the bit between my cuts"; Shift+Delete then took the rest of the talk): the
        // second of two splits in a row through the same piece selects the piece BETWEEN the two cuts, the one a person cuts out, and says so.
        const last = lastSplit.current, ids = hit.map((i) => sc.id[i]!);
        // On touch the first split selected nothing (FU-31), so the second split in a row is recognised by the piece it cuts alone.
        const between = last !== null && (coarsePointer() || (sel.size === last.size && [...sel].every((x) => last.has(x)))) && ids.every((x) => last.has(x));
        const keep: ReadonlySet<string> = between ? new Set(ids) : right;
        // FU-31: on a touch screen a plain Split keeps the selection as it was before (a person who picked nothing still has nothing picked): a pan that starts at
        // the edge of the new right piece would otherwise trim and ripple it. Mouse and keyboard keep the right piece selected (Split, Delete drops the rest).
        const touchSplit = coarsePointer() && !between;
        commit(ops, say(between ? "timeline.say.splitBetween" : "timeline.say.split", { count: shownCount(sc, hit), time: stamp(sc, tick) }), () => {
          if (!touchSplit) setSelected(keep);
          lastSplit.current = between ? null : keep;
          // M5A-10: a plain split says nothing on screen (the cut shows on the timeline); the one note, for the part between two splits, goes with the next split.
          if (between) {
            postNotice({ key: "split-between", text: t("timeline.say.splitBetween"), ms: ACTION_TOAST_MS, testid: "tl-split-between", optional: true });
            // A7: a piece under ~40 px wide is almost invisible: zoom to it (Shift+Z; Fit goes back).
            if ((tick / TICKS_PER_SECOND - sc.start[hit[0]!]!) * zoomStore.get() < 40) setTimeout(() => window.dispatchEvent(new CustomEvent(COMMAND_EVENT, { detail: { c: "zoom", how: "selection" } })), 120);
          }
          else dropNotice("split-between");
        });
        break;
      }
      case "delete": {
        dropNotice("split-between"); // "...so Delete removes it" is done once Delete ran (it stayed over the picture for 5 s after the piece was gone)
        const gap = picked.length === 0 ? gapSelection.get() : null;
        if (gap) { // a selected gap (T2-06): Delete closes it on the main track, linked sound following
          const ops = closeSelectedGapOps(sc, mainTrack(sc), gap);
          gapSelection.set(null);
          // UX r17 (A-5, C-1): the black at the very end is sound running past the picture; closing it is "Trim to the video".
          const tail = ops.length === 0 && gap.end >= sc.endSec - 1e-6 ? fitToVideoPlan(sc, null) : null;
          if (tail && tail.ops.length > 0) { applyFit(tail); break; }
          if (ops.length === 0) { const m = say("timeline.say.noGap"); speak(m); onNotice(t(m.key)); break; }
          commit(ops, say("timeline.say.gapClosed", { count: 1 }), undefined, gap.start);
          break;
        }
        if (mine.length === 0 && !locked && rangeCut(magneticStore.get())) break;
        if (mine.length === 0) { speak(locked ?? say("timeline.say.nothingToDelete")); break; }
        // Magnetic main track (r15): deleting on the lowest video track closes the hole (with its linked sound); other tracks keep their gap.
        const rip = magneticStore.get() ? mine.filter((i) => onMagnetic(sc, i)) : [];
        const rest = rip.length ? mine.filter((i) => !rip.includes(i)) : mine;
        commit([...rippleDeleteOps(sc, rip), ...(rest.length ? deleteOps(sc, rest) : [])], say("timeline.say.deleted", { count: mine.length }), undefined, rip.length ? Math.min(...rip.map((i) => sc.start[i]!)) : undefined);
        setSelected(NO_SELECTION);
        break;
      }
      case "rippleDelete": {
        if (mine.length === 0 && !locked && rangeCut(true)) break;
        if (mine.length === 0) { speak(locked ?? say("timeline.say.nothingToDelete")); break; }
        commit(rippleDeleteOps(sc, mine), say("timeline.say.rippleDeleted", { count: mine.length }), undefined, Math.min(...mine.map((i) => sc.start[i]!)));
        setSelected(NO_SELECTION);
        break;
      }
      case "closeGap": {
        const ops = closeGapOps(sc, mine);
        if (ops.length === 0) { const m = say(mine.length === 0 ? "timeline.say.selectFirst" : "timeline.say.noGap"); speak(locked ?? m); onNotice(t((locked ?? m).key)); break; }
        commit(ops, say("timeline.say.gapClosed", { count: ops.length }), undefined, mine.length ? Math.min(...mine.map((i) => sc.start[i]!)) : undefined);
        break;
      }
      case "lane": {
        if (mine.length === 0) { speak(locked ?? say("timeline.say.selectFirst")); break; }
        const mag = magneticStore.get();
        const step = laneStep(sc, mine, cmd.dir, mag);
        if (step) { commit(step.ops, say("timeline.say.laneMoved", { track: sc.trackName[step.track]! })); break; }
        // Alt+Up on the top video lane (Alt+Down on the last audio lane) makes the lane, as dragging above it does: the new track and the move are ONE undo step.
        const kind = newLaneKind(sc, mine, cmd.dir);
        const proj0 = live.current.proj.project, seq0 = proj0?.sequences[0];
        if (kind && proj0 && seq0) {
          const add = addTrack(sc, kind, newClipId());
          const made = add.ops[0];
          if (made?.op === "add_track") {
            const tracks = [...seq0.tracks];
            tracks.splice(made.index, 0, made.track);
            const sc2 = buildScene({ ...proj0, sequences: [{ ...seq0, tracks }, ...proj0.sequences.slice(1)] });
            const moved = laneStep(sc2, indicesOf(sc2, new Set(mine.map((i) => sc.id[i]!))), cmd.dir, mag);
            if (moved) { commit([...add.ops, ...moved.ops], say("timeline.say.laneMoved", { track: add.name })); break; }
          }
        }
        { const m = say("timeline.say.noLane"); speak(m); onNotice(t(m.key)); }
        break;
      }
      case "hop": {
        const ops = mine.length ? hopStep(sc, mine, cmd.dir) : [];
        if (ops.length === 0) { const m = say(mine.length === 0 ? "timeline.say.selectFirst" : "timeline.say.cantHop"); speak(locked ?? m); onNotice(t((locked ?? m).key)); break; }
        commit(ops, say("timeline.say.moved", { count: mine.length, name: sc.name[mine[0]!]! }));
        break;
      }
      case "addMedia": onAddMedia?.(cmd.overlay, tick); break;
      case "blank": { // M5 lane AG: at the playhead, or (clip menu, phone More, the blocked-drag hint) right before / after the selected main-track clip
        if (!cmd.at) { onAddBlank?.(tick); break; }
        const main = mainTrack(sc), v = picked.find((i) => sc.clipTrack[i] === main);
        if (v === undefined) { const m = say("timeline.say.space.select"); speak(m); onNotice(t(m.key)); break; }
        onAddBlank?.(cmd.at === "before" ? sc.tStart[v]! : sc.tStart[v]! + sc.tDur[v]!);
        break;
      }
      case "clearMarkers": { // M5 lane AG: every marker (beats too) in one undo step
        const n = sc.markers.length;
        if (n === 0) { speak(say("timeline.say.markers.none")); onNotice(t("timeline.say.markers.none")); break; }
        commit(clearAllMarkerOps(sc), say("timeline.say.markers.cleared", { count: n }));
        break;
      }
      case "length": { // M5 lane N (M5A-1): the phone strip's Length (seconds only, the end moves like a dragged end)
        const reps = groupReps(sc, mine); // a linked picture and sound count as one clip
        if (reps.length !== 1) { speak(locked ?? say("timeline.say.selectOne")); break; }
        const i = reps[0]!;
        if (cmd.reveal) { lengthScene.current = null; revealClip(sc, i); break; }
        if (lengthScene.current === sc) break; // the last step is not in the scene yet: a second step now would ripple the clips after it twice
        const start = sc.tStart[i]!, end = start + sc.tDur[i]!;
        const mag = magneticStore.get() && onMagnetic(sc, i);
        const rip = mag ? rippleRange(sc, i, "end") : null;
        const r = rip ? { min: end + rip.lo, max: end + Math.min(rip.hi, 24 * 3600 * TICKS_PER_SECOND) } : trimRange(sc, i, "end");
        const want = cmd.seconds !== undefined ? cmd.seconds * TICKS_PER_SECOND : end - start + (cmd.by ?? 0) * TICKS_PER_SECOND;
        if (!Number.isFinite(want)) break;
        const value = clampN(start + Math.max(1, Math.round(want / ft)) * ft, Math.max(r.min, start + ft), r.max);
        if (value === end) { // already as long (or as short) as it can be: say why the number did not move
          const m = say(want > end - start ? "timeline.say.length.longest" : "timeline.say.length.shortest");
          speak(m); onNotice(t(m.key));
          break;
        }
        lengthScene.current = sc;
        commit(mag ? magneticTrimOps(sc, i, "end", value) : linkedTrimOps(sc, i, "end", value), say("timeline.say.timed", { field: "duration", name: sc.name[i]! }), undefined, value / TICKS_PER_SECOND);
        break;
      }
      case "timing": if (mine.length > 0) setDialog("timing"); break; // EP-17: Details' Length row (the dialog closes itself unless one clip is picked)
      case "speed": { // the Speed tab's preset from the keyboard (same edit, same undo step)
        const target = speedTarget(live.current.proj.project, sel);
        if (!target) { const m = say("timeline.say.selectFirst"); speak(m); onNotice(t(m.key)); break; }
        if (target.still) { speak(say("speed.still")); onNotice(t("speed.still")); break; }
        setSpeed(cmd.x);
        break;
      }
      case "keyframe": {
        const st = store.getState();
        const clip = selectedVideoClip(st.project, st.selection), rate = st.project?.sequences[0]?.frame_rate;
        if (!clip || !rate) { speak(say("keyframe.pick")); onNotice(t("keyframe.pick")); break; }
        const ops = opacityKeyOps(clip, rate, st.playhead);
        if (!ops) { speak(say("keyframe.outside")); onNotice(t("keyframe.outside")); break; }
        const added = ops[0]?.op === "set_keyframe";
        void store.apply(ops, undefined, t("inspector.undoLabel")).then(() => announce(t(added ? "keyframe.added" : "keyframe.removed", { time: stamp(live.current.scene, st.playhead * live.current.scene.frameTicks) }))).catch(() => onNotice(t("timeline.say.failed")));
        break;
      }
      case "export": window.dispatchEvent(new Event(EXPORT_EVENT)); break;
      case "record": requestRecord(); break; // M3 T2-05: the shell opens the Voice-over panel and presses Record
      case "trackToggle": {
        // Mute and solo belong to a sound: a picture selected with its linked sound switches the sound's track (M3 B-03), not "audio only" on V1.
        const pickI = cmd.part === "mute" || cmd.part === "solo" ? (mine.find((i) => sc.trackKind[sc.clipTrack[i]!] === 1) ?? mine[0]) : mine[0];
        const row = pickI !== undefined ? sc.clipTrack[pickI]! : sc.trackId.indexOf(armed.current ?? "");
        if (row < 0) { const m = say("timeline.say.noTrack"); speak(m); onNotice(t(m.key)); break; }
        const r = toggleTrack(sc, row, cmd.part);
        if (r.ops.length === 0) { speak(r.say); onNotice(t(r.say.key, r.say.values)); break; }
        commit(r.ops, r.say);
        break;
      }
      case "tool": setTool(cmd.tool); speak(say("timeline.say.tool", { tool: cmd.tool })); break;
      case "slip": case "slide": case "roll": {
        const reps = groupReps(sc, mine);
        if (reps.length !== 1) { speak(locked ?? say("timeline.say.selectOne")); break; }
        const i = reps[0]!;
        const bad = () => { const m = say("timeline.say.cantMove"); speak(m); onNotice(t(m.key)); };
        const name = sc.name[i]!;
        if (cmd.c === "roll") {
          const cuts = rollCuts(sc, i, "end");
          if (cuts.length === 0) { const m = say("timeline.say.noCut"); speak(m); onNotice(t(m.key)); break; }
          const d = snapTo(sc, cmd.frames * ft, rollRangeAll(sc, cuts));
          if (d === 0) { bad(); break; }
          commit(rollOps(sc, cuts, d), say("timeline.say.rolled", { name, frames: Math.abs(d / ft) }));
          break;
        }
        const r = cmd.c === "slip" ? slipRange(sc, i) : slideRange(sc, i);
        const d = r ? snapTo(sc, cmd.frames * ft, r) : 0;
        if (d === 0) { bad(); break; }
        commit(cmd.c === "slip" ? slipOps(sc, i, d) : slideOps(sc, i, d), say(cmd.c === "slip" ? "timeline.say.slipped" : "timeline.say.slid", { name, frames: Math.abs(d / ft) }));
        break;
      }
      case "nudge": {
        if (mine.length === 0) { speak(locked ?? say("timeline.say.selectFirst")); break; }
        const room = moveRoom(sc, mine);
        const d = snapDelta(cmd.frames * ft, -room.left, room.right, ft);
        if (d === 0) { speak(say("timeline.say.cantMove")); break; }
        commit(moveOps(sc, mine, d), say("timeline.say.nudged", { count: mine.length, frames: Math.abs(d / ft), dir: d < 0 ? "earlier" : "later" }));
        break;
      }
      case "trimToPlayhead": case "trimBy": {
        const reps = groupReps(sc, mine); // a linked picture and sound count as one clip: they trim together
        if (reps.length !== 1) { speak(locked ?? say("timeline.say.selectOne")); break; }
        const i = reps[0]!;
        const r = trimRange(sc, i, cmd.edge);
        const value = cmd.c === "trimBy" ? trimTarget(sc, i, cmd.edge, r.at + cmd.frames * ft) : clampN(tick, r.min, r.max);
        if (value === r.at) { speak(say("timeline.say.cantTrim")); break; }
        commit(magneticStore.get() && onMagnetic(sc, i) ? magneticTrimOps(sc, i, cmd.edge, value) : linkedTrimOps(sc, i, cmd.edge, value), say("timeline.say.trimmed", { edge: cmd.edge, name: sc.name[i]! }), undefined, value / TICKS_PER_SECOND);
        break;
      }
      case "copy": case "cut": case "duplicate": {
        const proj0 = live.current.proj.project;
        const picked0 = proj0 ? copyClips(proj0, new Set(cmd.c === "cut" ? mine.map((i) => sc.id[i]!) : picked.map((i) => sc.id[i]!))) : [];
        if (!proj0 || picked0.length === 0) { speak(locked && cmd.c === "cut" ? locked : say("timeline.say.nothingToCopy")); break; }
        if (cmd.c === "duplicate") {
          const plan = planPlacement(proj0, picked0, duplicateAt(picked0), null, newClipId);
          if (plan.ops.length === 0) { speak(say("timeline.say.pasteSkipped", { count: plan.skipped })); break; }
          commit(plan.ops, say("timeline.say.duplicated", { count: shownCount(sc, picked), name: sc.name[picked[0]!] ?? "" }), () => setSelected(new Set(plan.ops.map((o) => (o.op === "insert_clip" ? o.clip.id : "")))));
          break;
        }
        setHeld(picked0);
        if (cmd.c === "copy") { speak(say("timeline.say.copied", { count: picked0.length })); break; }
        commit(picked0.map((h) => ({ op: "delete" as const, clip: h.clip.id })), say("timeline.say.cut", { count: picked0.length }), () => setSelected(NO_SELECTION));
        break;
      }
      case "paste": {
        const proj0 = live.current.proj.project;
        const h = heldRef.current;
        if (!proj0 || h.length === 0) { speak(say("timeline.say.nothingToPaste")); onNotice(t("timeline.say.nothingToPaste")); break; }
        const plan = planPlacement(proj0, h, tick, selectedTrack(proj0, sel) ?? armed.current, newClipId, true);
        if (plan.ops.length === 0) { const m = say("timeline.say.pasteSkipped", { count: plan.skipped }); speak(m); onNotice(t(m.key, m.values)); break; }
        commit(plan.ops, say("timeline.say.pasted", { count: plan.placed, time: stamp(sc, plan.start) }), () => setSelected(new Set(plan.ops.map((o) => (o.op === "insert_clip" ? o.clip.id : "")))));
        if (plan.skipped > 0) onNotice(t("timeline.say.pasteSkipped", { count: plan.skipped }));
        break;
      }
      case "region": jumpRegion(cmd.back); break; // M5 lane AN: F6 / Shift+F6
      case "focus": case "jump": window.dispatchEvent(new CustomEvent(COMMAND_EVENT, { detail: cmd })); break; // the canvas owns focus and the playhead's view
      case "markerEdit": window.dispatchEvent(new CustomEvent(COMMAND_EVENT, { detail: cmd })); break; // the canvas knows where the marker's flag is
      case "markerList": { // UX r17 (A-11): the palette and Alt+M open the list under the More button
        if (sc.markers.length === 0) { const m = say("timeline.why.markers"); speak(m); onNotice(t(m.key)); break; }
        setListChapters(false);
        setMarkerList(document.querySelector('[data-testid="tl-more"]')?.getBoundingClientRect() ?? new DOMRect(8, 80, 0, 0));
        break;
      }
      case "fitToVideo": { // UX r17 (C-1): sound past the last picture ends with it; the selected sounds, or every sound when none is selected. One edit, one undo step.
        const sounds = picked.filter((i) => sc.trackKind[sc.clipTrack[i]!] === 1);
        const plan = fitToVideoPlan(sc, sounds.length && !cmd.all ? sounds : null); // `all`: the Export dialog fits every sound, whatever is selected
        if (plan.ops.length === 0) { const m = say(plan.why === "noPicture" ? "timeline.say.fit.noPicture" : plan.why === "locked" ? "timeline.say.fit.locked" : "timeline.say.fit.fits"); speak(m); onNotice(t(m.key)); break; }
        applyFit(plan);
        break;
      }
      case "beats": { // M3 T3-03 (docs/features/markers.md "Beat markers")
        const proj = store.getState().project;
        const seq = proj?.sequences[0];
        const tell = (m: Say) => { speak(m); onNotice(t(m.key, m.values)); };
        if (!proj || !seq) break;
        if (cmd.act === "clear") {
          const ops = clearBeatOps(seq);
          if (ops.length === 0) { tell(say("timeline.say.beats.noneToClear")); break; }
          commit(ops, say("timeline.say.beats.cleared"));
          break;
        }
        if (cmd.act === "cut") {
          const plan = cutToBeatPlan(proj, 0, store.getState().selection, cmd.every);
          if (plan.ops.length === 0) { tell(say(plan.why === "noBeats" ? "timeline.say.beats.noBeats" : plan.why === "locked" ? "timeline.say.beats.locked" : plan.why === "outOfBeats" ? "timeline.say.beats.cutShort" : "timeline.say.beats.pickClips", { count: 0 })); break; }
          const s = say(plan.why === "outOfBeats" ? "timeline.say.beats.cutShort" : "timeline.say.beats.cut", { count: plan.placed });
          commit(plan.ops, s, () => onNotice(t(s.key, s.values)));
          break;
        }
        const target = soundTarget(proj, store.getState().selection);
        if (!target) { tell(say("timeline.say.beats.pick")); break; }
        const clip = target.clip;
        tell(say("timeline.say.beats.finding"));
        void (async () => {
          const file = await fileOfRef.current?.(clip.media);
          if (!file) return tell(say("timeline.say.beats.offline"));
          try {
            const r = await openBeats().detect({ projectJson: JSON.stringify(proj), sequence: seq.id, clip: clip.id, sources: { [clip.media]: file } });
            const now = store.getState().project?.sequences[0];
            if (!now) return;
            const ops = beatMarkerOps(now, clip.start, clip.start + clip.duration, r.beats, sc.frameTicks, newClipId);
            console.info(`beats: ${r.beats.length} at ${r.bpm.toFixed(2)} BPM in ${r.seconds.toFixed(1)} s of sound (mix ${r.mixMs.toFixed(0)} ms, detect ${r.detectMs.toFixed(0)} ms)`);
            const found = say("timeline.say.beats.found", { count: r.beats.length, bpm: Math.round(r.bpm * 10) / 10 });
            commit(ops, found, () => onNotice(t(found.key, found.values)));
          } catch (e) {
            if (e instanceof BeatError && e.code === "no_beat") tell(say("timeline.say.beats.none"));
            else tell(say("timeline.say.beats.failed", { message: e instanceof Error ? e.message : String(e) }));
          }
        })();
        break;
      }
      case "scenes": case "silence": { // M5 lane AQ (docs/features/scenes-silence.md): the sheet analyses, shows the count, applies on OK
        const proj = store.getState().project, now = store.getState().selection;
        const clip = cmd.c === "scenes" ? sceneTargetOf(proj, now) : silenceTargetOf(proj, now);
        if (!clip) { const m = say(cmd.c === "scenes" ? "smart.say.pickVideo" : "smart.say.pickSound"); speak(m); onNotice(t(m.key)); break; }
        if (locked) { speak(locked); onNotice(t(locked.key)); break; }
        setSmart({ kind: cmd.c, clip });
        break;
      }
      case "beatEdit": { // AI-12 (docs/features/beat-edit.md): the sheet finds the beats, shows the count, applies on OK
        const r = beatEditTarget(store.getState().project, store.getState().selection);
        if ("why" in r) { const m = say(r.why === "noSong" ? "smart.say.beatNoSong" : r.why === "locked" ? "smart.say.beatLocked" : "smart.say.beatNoClips"); speak(m); onNotice(t(m.key)); break; }
        setBeatEdit(r);
        break;
      }
      case "marker": {
        const plan = addMarkerPlan(sc, tick, newClipId(), nextMarkerName(sc, t("marker.unnamed")));
        if (plan.ops.length === 0) { speak(plan.say); onNotice(t(plan.say.key, plan.say.values)); break; }
        commit(plan.ops, plan.say);
        break;
      }
      case "range": {
        if (cmd.what === "play") {
          const r = sc.range ?? { start: 0, end: Math.round(sc.endSec * TICKS_PER_SECOND) };
          if (r.end <= r.start) break;
          speak(say("timeline.say.range.playing"));
          window.dispatchEvent(new CustomEvent(PLAY_RANGE_EVENT, { detail: { start: Math.ceil(r.start / ft), end: Math.floor(r.end / ft), loop: sc.loop } }));
          break;
        }
        const plan = cmd.what === "clear" ? clearRangePlan(sc) : cmd.what === "loop" ? loopPlan(sc) : rangePlan(sc, cmd.what === "in" ? "start" : "end", tick);
        if (plan.ops.length === 0) { speak(plan.say); onNotice(t(plan.say.key, plan.say.values)); break; }
        commit(plan.ops, plan.say);
        break;
      }
      case "link": {
        const r = linkOps(sc, mine, newClipId());
        if (r.ops.length === 0) { const m = say(r.why === "linked" ? "timeline.say.alreadyLinked" : "timeline.say.linkNeeds"); speak(m); onNotice(t(m.key)); break; }
        commit(r.ops, say("timeline.say.linked", { count: r.ops.length }));
        break;
      }
      case "addTrack": {
        const r = addTrack(sc, cmd.kind, newClipId());
        commit(r.ops, r.say);
        break;
      }
      case "toggle": {
        const on = cmd.what === "snap" ? !snapStore.get() : !magneticStore.get();
        (cmd.what === "snap" ? snapStore : magneticStore).set(on);
        const m = say(cmd.what === "snap" ? (on ? "timeline.say.snap.on" : "timeline.say.snap.off") : on ? "timeline.say.magnetic.on" : "timeline.say.magnetic.off"); speak(m); onNotice(t(m.key));
        break;
      }
      case "import": openPicker(); break;
      case "detachAudio": case "attachAudio": {
        const r = cmd.c === "detachAudio" ? detachOps(sc, store.getState().project, mine, newClipId) : attachOps(sc, mine, newClipId());
        if (r.ops.length === 0) { const m = say(`timeline.why.${r.why ?? "select"}`); speak(m); onNotice(t(m.key)); break; }
        commit(r.ops, cmd.c === "detachAudio" ? say("timeline.say.detached", { count: r.ops.filter((o) => o.op === "detach_audio").length }) : say("timeline.say.attached"));
        break;
      }
      case "group": {
        const r = groupOps(sc, mine, newClipId());
        if (r.ops.length === 0) { const m = say(`timeline.why.${r.why ?? "select"}`); speak(m); onNotice(t(m.key)); break; }
        commit(r.ops, say("timeline.say.grouped", { count: groupReps(sc, mine).length }));
        break;
      }
      case "place": case "replace": case "extend": {
        const p0 = live.current.proj.project;
        if (!p0) { onNotice(t("timeline.notReady")); break; }
        const no = (why: string) => { const m = say(`timeline.why.${why}`); speak(m); onNotice(t(m.key)); };
        const nameOf = (id: string) => p0.media.find((m) => m.id === id)?.name ?? "";
        const time = stamp(sc, tick);
        if (cmd.c === "extend") {
          const r = extendOps(p0, sel, tick);
          if ("why" in r) { no(r.why); break; }
          commit(r.ops, say("timeline.say.extended", { time }));
          break;
        }
        if (cmd.c === "replace") {
          const target = cmd.clip ?? (() => { const x = targetClip(p0, sel); return "why" in x ? null : x.clip.id; })();
          if (!target) { no(locked ? "locked" : "select"); break; }
          if (!cmd.media) { setReplaceMenu({ clip: target, anchor: clipMenuAnchor.current ?? canvasAnchor() }); break; }
          const src = sourceOf(p0, cmd.media, binHasAudio(cmd.media));
          const r = src ? replaceOps(p0, target, src) : { why: "noMedia" as const };
          if ("why" in r) { no(r.why); break; }
          const was = sc.id.indexOf(target);
          commit(r.ops, say("timeline.say.replaced", { name: was >= 0 ? sc.name[was] ?? "" : "", media: nameOf(cmd.media) }), () => setSelected(expandLinks(live.current.scene, [target])));
          break;
        }
        const id = cmd.media ?? binChoice();
        const src = id ? sourceOf(p0, id, binHasAudio(id)) : null;
        if (!id || !src) { no("noMedia"); break; }
        const r = placeOps(p0, src, tick, cmd.mode, selectedTrack(p0, sel) ?? armed.current, newClipId);
        if ("why" in r) { no(r.why); break; }
        const mineIds = new Set(r.ops.flatMap((o) => (o.op === "batch" ? o.ops : [o])).flatMap((o) => (o.op === "insert_edit" || o.op === "overwrite_edit" ? o.clips.map((x) => x.clip.id) : [])));
        commit(r.ops, say(cmd.mode === "insert" ? "timeline.say.inserted" : "timeline.say.overwritten", { media: nameOf(id), time }), () => setSelected(mineIds));
        break;
      }
      case "ungroup": {
        const ops = ungroupOps(sc, mine);
        if (ops.length === 0) { const m = say("timeline.why.ungrouped"); speak(m); onNotice(t(m.key)); break; }
        commit(ops, say("timeline.say.ungrouped"));
        break;
      }
      case "unlink": {
        const ops = unlinkOps(sc, mine);
        if (ops.length === 0) break;
        commit(ops, say("timeline.say.unlinked", { count: ops.length }));
        break;
      }
      default: break;
    }
  }, [speak, commit, undoRedo, onNotice, t, setSelected, store, onAddMedia, onAddBlank, setSpeed, openPicker, revealClip]);
  /** M5 lane AG (Eshel: his sister marks the beats while the video plays): the Mark button drops a marker on the frame on screen, without pausing,
   *  with a light tick on phones. The first mark says once what marks are for (they are snap points for trims, moves and splits). */
  const markNow = useCallback(() => {
    haptic();
    run({ c: "marker" });
    try {
      if (localStorage.getItem(MARK_TIP_KEY) !== "1") { localStorage.setItem(MARK_TIP_KEY, "1"); onNotice(t("timeline.mark.tip")); }
    } catch { /* private mode: no tip */ }
  }, [run, onNotice, t]);

  const trackAction = useCallback((a: TrackAction) => {
    const sc = live.current.scene;
    const r = a.a === "toggle" ? toggleTrack(sc, a.track, a.part)
      : a.a === "rename" ? renameTrack(sc, a.track, a.name)
      : a.a === "remove" ? removeTrack(sc, a.track)
      : a.a === "move" ? reorderTrack(sc, a.track, a.to)
      : addTrack(sc, a.kind, newClipId());
    if (r && r.ops.length === 0) { speak(r.say); onNotice(t(r.say.key, r.say.values)); return; }
    if (r) commit(r.ops, r.say);
  }, [commit, speak, onNotice, t]);
  const markerAction = useCallback((a: MarkerAction) => {
    if (a.a === "toPlayhead") { // the menu way to drag a marker: it jumps to the playhead (a marker already there: said, not moved)
      const sc = live.current.scene;
      const at = frameTick(sc, store.getState().playhead * sc.frameTicks);
      const from = sc.markers.find((m) => m.id === a.id);
      if (!from || from.ticks === at) { speak(say("timeline.say.marker.stays")); onNotice(t("timeline.say.marker.stays")); return; }
      if (markerAtTick(sc, at) >= 0) { speak(say("timeline.say.marker.exists")); onNotice(t("timeline.say.marker.exists")); return; }
      const plan = moveMarkerPlan(sc, a.id, at);
      commit(plan.ops, plan.say);
      return;
    }
    const op = a.a === "rename" ? setMarkerPropsOp(a.id, { name: a.name }) : a.a === "colour" ? setMarkerPropsOp(a.id, { colour: a.colour }) : a.a === "chapter" ? setMarkerPropsOp(a.id, { kind: a.chapter ? "chapter" : "marker" }) : deleteMarkerOp(a.id);
    commit([op], say(a.a === "delete" ? "timeline.say.marker.deleted" : "timeline.say.marker.edited"));
  }, [commit, speak, onNotice, t]);
  const openMenu = useCallback((target: TrackMenuTarget, anchor: DOMRect) => setMenu({ target, anchor }), []);
  // A card dropped above the first track or under the last one gets a NEW track first (a picture: a video track on top, a sound: an audio track), then lands on it at the drop time (UX r15).
  const dropMedia = useCallback((id: string, tick: number, track?: string, zone?: "top" | "bottom") => {
    if (!zone) { onDropMedia?.(id, tick, track); return; }
    const kind = live.current.proj.project?.media.find((m) => m.id === id)?.kind === "audio" ? "audio" : "video";
    const r = addTrack(live.current.scene, kind, newClipId());
    commit(r.ops, r.say, () => onDropMedia?.(id, tick, r.ops[0]?.op === "add_track" ? r.ops[0].track.id : undefined));
  }, [commit, onDropMedia]);

  // Shortcuts that work anywhere except while typing in a field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const cmd = globalCommand(e);
      // P-03: the palette's chord (a modifier chord that types nothing) works from a field too: it is the way out to every command.
      // FT4-10: a select types nothing, so an Alt chord (Alt+T, Alt+1..) still moves focus out of it.
      // M5 lane AN: F6 types nothing either, so it leaves a field for the next area as in browsers.
      if (typing(e.target) && cmd?.c !== "palette" && cmd?.c !== "region" && !(e.altKey && e.target instanceof HTMLSelectElement)) return;
      if (!cmd || (e.repeat && cmd.c !== "undo" && cmd.c !== "redo")) return;
      e.preventDefault();
      run(cmd);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [run]);

  const summary = t("timeline.summary", { name: source.name, tracks: scene.trackCount, clips: groupReps(scene, [...Array(scene.clipCount).keys()]).length, seconds: Math.round(scene.endSec), sample: proj.project ? "no" : "yes" });
  const off = !proj.ready;
  const undoText = undoLabel && proj.canUndo ? t("timeline.undo.what", { what: undoLabel }) : t("timeline.undo");
  const redoText = redoLabel && proj.canRedo ? t("timeline.redo.what", { what: redoLabel }) : t("timeline.redo");
  const none = selected.size === 0;
  const snapOn = useSyncExternalStore(snapStore.subscribe, snapStore.get, snapStore.get); // the More menu's switch rows (phones) read these
  const rippleOn = useSyncExternalStore(magneticStore.subscribe, magneticStore.get, magneticStore.get);
  const multiOn = useSyncExternalStore(multiSelectStore.subscribe, multiSelectStore.get, multiSelectStore.get);
  const soloOn = useSyncExternalStore(soloTrimStore.subscribe, soloTrimStore.get, soloTrimStore.get);
  const loopOn = useSyncExternalStore(loopStore.subscribe, loopStore.get, loopStore.get); // the phone player bar has no Loop button (full UX pass)
  const still = !none && (speedTarget(project, selected)?.still ?? false);
  const speedWhy = none ? t("timeline.why.select") : still ? t("timeline.why.still") : undefined;
  const oneIdx = indicesOf(scene, selected);
  const muteSounds0 = menuOpen === "more" ? mutableSounds(project, selected) : []; // M7: only while the More list is open
  const canHop = (dir: 1 | -1) => { const m = editable(scene, oneIdx); return m.length > 0 && hopStep(scene, m, dir).length > 0; }; // A2: "Move earlier / later" is offered only when the engine can do it
  const oneRep = groupReps(scene, oneIdx); // a linked picture and sound are one clip to the timing dialog (its edit is mirrored onto the partner)
  const oneClip = oneRep.length === 1 && !scene.trackLocked[scene.clipTrack[oneRep[0]!]!] ? oneRep : null;
  const anyLinked = oneIdx.some((i) => scene.link[i]);
  const canLink = !none && linkOps(scene, editable(scene, oneIdx), "x").ops.length > 0; // a picture and a sound, not yet one group
  const showUnlink = anyLinked && !canLink;
  // A linked sound is selected with its picture: one click is one clip, so the count is clips, and "+ linked audio" says what came along.
  const clipCount = groupReps(scene, oneIdx).length;
  const muteSounds = clipMenu ? mutableSounds(project, selected) : []; // only while the clip menu is open
  const withLinked = oneIdx.length > clipCount;
  useEffect(() => { if (dialog === "timing" && !oneClip) setDialog(null); }, [dialog, oneClip]);
  // EP-12: on a phone Undo and Redo sit in the player row (CapCut), where a tool sheet never covers them; the same buttons are drawn into its slot
  // (`pb-undo`, PreviewPanel) and CSS shows one pair per layout.
  const [pbSlot, setPbSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    let raf = 0, n = 0;
    const find = () => { const el = document.querySelector<HTMLElement>('[data-testid="pb-undo"]'); if (el) setPbSlot(el); else if (n++ < 60) raf = requestAnimationFrame(find); };
    find();
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <section className="timeline" aria-label={t("timeline.label")} data-testid="panel-timeline">
      {pbSlot && createPortal(<>
        <ToolButton icon="undo" label={undoText} keys={KEYS.undo} disabled={off || !proj.canUndo} testid="pb-undo-btn" onClick={() => run({ c: "undo" })} />
        <ToolButton icon="redo" label={redoText} keys={KEYS.redo} disabled={off || !proj.canRedo} testid="pb-redo-btn" onClick={() => run({ c: "redo" })} />
      </>, pbSlot)}
      {onImport && pickerField}
      <div className="tl-bar" data-testid="tl-bar">
        <div className="tl-group" role="toolbar" aria-label={t("timeline.edit")}>
          <ToolButton icon="undo" label={undoText} keys={KEYS.undo} disabled={off || !proj.canUndo} className="tl-undo" onClick={() => run({ c: "undo" })} />
          <ToolButton icon="redo" label={redoText} keys={KEYS.redo} disabled={off || !proj.canRedo} className="tl-undo" onClick={() => run({ c: "redo" })} />
          <span className="sep tl-undo" aria-hidden="true" />
          <ToolButton icon="split" label={t("timeline.split")} text={t("timeline.split.short")} keys={KEYS.split} disabled={off} className={none ? "tl-op tl-split tl-split-free" : "tl-op tl-split"} testid="tl-split" onClick={() => run({ c: "split" })} />
          <ToolButton icon="trash" label={t("timeline.delete")} keys={KEYS.del} reason={t("timeline.why.select")} disabled={off || none} className="tl-op" onClick={() => run({ c: "delete" })} />
          <ToolButton icon="duplicate" label={t("timeline.duplicate")} keys={KEYS.dup} reason={t("timeline.why.select")} disabled={off || none} className="tl-op" testid="tl-duplicate-btn" onClick={() => run({ c: "duplicate" })} />
          <span className="sep tl-op" aria-hidden="true" />
          <ToolButton icon="speed" label={t("timeline.speed")} reason={speedWhy} disabled={off || !!speedWhy} className="tl-op" testid="tl-speed" menu={{ open: menuOpen === "speed" }} onClick={(e) => openBar("speed", e.currentTarget)} />
          {showUnlink
            ? <ToolButton icon="unlink" label={t("timeline.unlink")} keys={keyHint("edit.link")} disabled={off} className="tl-op" testid="tl-unlink-btn" onClick={() => run({ c: "unlink" })} />
            : <ToolButton icon="link" label={t("timeline.link")} keys={keyHint("edit.link")} reason={none ? t("timeline.why.select") : t("timeline.why.link")} disabled={off || !canLink} className="tl-op" testid="tl-link-btn" onClick={() => run({ c: "link" })} />}
          {onAddMedia && <ToolButton icon="overlay" label={t("timeline.addMedia.overlay")} text={t("timeline.addMedia.overlay.short")} disabled={off} className="tl-op tl-overlay" testid="tl-overlay-btn" onClick={() => run({ c: "addMedia", overlay: true })} />}
          {onAddBlank && <ToolButton icon="blank" label={t("timeline.blank.add")} text={t("timeline.blank.short")} disabled={off} className="tl-op tl-overlay" testid="tl-blank-btn" onClick={() => run({ c: "blank" })} />}
          <span className="sep tl-op" aria-hidden="true" />
          <ToolButton icon="marker" label={t("timeline.mark.label")} text={t("timeline.mark.short")} keys={keyHint("marker.add")} disabled={off} className="tl-mark" testid="tl-mark" onClick={markNow} />
          <ToolButton icon={TOOL_ICON[tool]} label={t("timeline.tool.current", { tool: t(`timeline.tool.${tool}`) })} keys={keyHint(`tool.${tool}`)} pressed={tool !== "select" ? true : undefined} dataTool={tool} testid="tl-tool" menu={{ open: menuOpen === "tool" }} onClick={(e) => openBar("tool", e.currentTarget)} />
          <button className="tl-pick" aria-haspopup="menu" aria-expanded={menuOpen === "more"} data-testid="tl-more" title={t("timeline.more")} onClick={(e) => openBar("more", e.currentTarget)}>
            <span>{t("timeline.more")}</span><Icon name="chevronDown" size={16} className="tl-caret" />
          </button>
        </div>
        <div className="tl-right">
          {!none && <span className="tl-sel" data-testid="tl-selected" title={withLinked ? selectionText(t, { clips: clipCount, withLinked }) : undefined}>{selectionText(t, { clips: clipCount, withLinked })}</span>}
          <SnapToggle />
          <MagneticToggle />
          <ZoomBar onFit={fit} />
        </div>
      </div>
      {menuOpen && bar && <ToolbarMenu name={barName} anchor={bar} onClose={closeBar} testid={menuOpen === "tool" ? "tl-tool-menu" : menuOpen === "speed" ? "tl-speed-menu" : "tl-more-menu"}
        items={menuOpen === "speed" ? [
            ...SPEED_PRESETS.map((x) => ({ id: `speed:${x}`, label: formatSpeed(x), hint: x === 2 ? keyHint("clip.speed2x") : x === 0.5 ? keyHint("clip.speedHalf") : x === 1 ? keyHint("clip.speedNormal") : "", testid: `tl-speed-${x}`, onSelect: () => run({ c: "speed", x }) })),
            { id: "speed:custom", label: t("timeline.speed.custom"), testid: "tl-speed-custom", onSelect: () => requestDetails({ tab: "speed" }) },
          ]
          : menuOpen === "tool" ? TOOLS.map((k) => ({ id: k, label: t(`timeline.tool.${k}`), sub: t(`timeline.tool.${k}.sub`), hint: keyHint(`tool.${k}`), checked: tool === k, testid: `tl-tool-${k}`, onSelect: () => run({ c: "tool", tool: k }) }))
          : [
            ...(switchesInMenu() ? [
              { id: "snap", section: t("timeline.more.edit"), label: t("timeline.snap.row"), toggle: true, checked: snapOn, testid: "tl-snap-row", onSelect: () => snapStore.set(!snapOn) },
              { id: "ripple", label: t("timeline.magnetic.row"), toggle: true, checked: rippleOn, testid: "tl-magnetic-row", onSelect: () => magneticStore.set(!rippleOn) },
              { id: "multi", label: t("timeline.multi.row"), sub: t("timeline.multi.sub"), toggle: true, checked: multiOn, testid: "tl-multi-row", onSelect: () => { multiSelectStore.set(!multiOn); if (!multiOn) announce(t("timeline.multi.on")); } }, // no toast: it would sit over the clips being tapped
              { id: "solo", label: t("timeline.solo.row"), sub: t("timeline.solo.sub"), toggle: true, checked: soloOn, testid: "tl-solo-row", onSelect: () => { soloTrimStore.set(!soloOn); if (!soloOn) announce(t("timeline.solo.on")); } }, // M5P-5: the touch way to a J / L cut (Alt-drag with a mouse)
            ] : []),
            { id: "duplicate", section: t("timeline.more.clip"), label: t("timeline.duplicate"), hint: KEYS.dup, hidden: none, disabled: off || none, reason: t("timeline.why.select"), testid: "tl-duplicate", onSelect: () => run({ c: "duplicate" }) },
            { id: "moveprev", section: t("timeline.more.clip"), label: t("timeline.moveEarlier"), hint: keyHint("clip.hopBack"), hidden: none, disabled: off || none || !canHop(-1), reason: t(none ? "timeline.why.select" : "timeline.why.cantHop"), testid: "tl-move-earlier", onSelect: () => run({ c: "hop", dir: -1 }) },
            { id: "movenext", label: t("timeline.moveLater"), hint: keyHint("clip.hopForward"), hidden: none, disabled: off || none || !canHop(1), reason: t(none ? "timeline.why.select" : "timeline.why.cantHop"), testid: "tl-move-later", onSelect: () => run({ c: "hop", dir: 1 }) },
            ...([0.5, 1, 1.5] as const).map((x) => ({ id: `vol${x}`, label: t("timeline.volumeTo", { percent: Math.round(x * 100) }), hidden: none || muteSounds0.length === 0, disabled: off || muteSounds0.length === 0, reason: t("timeline.why.silent"), testid: `tl-volume-${Math.round(x * 100)}`, onSelect: () => setVolume(x) })),
            { id: "copy", section: t("timeline.more.clip"), label: t("timeline.copy"), hint: KEYS.copy, hidden: none, disabled: off || none, reason: t("timeline.why.select"), testid: "tl-copy", onSelect: () => run({ c: "copy" }) },
            { id: "cut", label: t("timeline.cut"), hint: KEYS.cut, hidden: none, disabled: off || none, reason: t("timeline.why.select"), testid: "tl-cut", onSelect: () => run({ c: "cut" }) },
            { id: "paste", section: t("timeline.more.clip"), label: t("timeline.paste"), hint: KEYS.paste, disabled: off || held.length === 0, reason: t("timeline.why.copied"), testid: "tl-paste", onSelect: () => run({ c: "paste" }) },
            { id: "rdel", label: t("timeline.rippleDelete"), hint: KEYS.rippleDel, hidden: none, disabled: off || none, reason: t("timeline.why.select"), testid: "tl-ripple-delete-menu", onSelect: () => run({ c: "rippleDelete" }) },
            { id: "gap", label: t("timeline.closeGap"), hint: KEYS.closeGap, hidden: none, disabled: off || none, reason: t("timeline.why.select"), testid: "tl-close-gap", onSelect: () => run({ c: "closeGap" }) },
            { id: "timing", label: t("timeline.timing"), hidden: !oneClip, disabled: off || !oneClip, reason: t("timeline.why.one"), testid: "tl-timing", onSelect: () => setDialog("timing") },
            { id: "crop", label: t("timeline.crop"), hidden: none, disabled: off || none, reason: t("timeline.why.select"), testid: "tl-crop", onSelect: () => requestDetails({ tab: "video", focus: "crop" }) },
            showUnlink
              ? { id: "unlink", label: t("timeline.unlink"), hidden: none, hint: keyHint("edit.link"), disabled: off, testid: "tl-unlink", onSelect: () => run({ c: "unlink" }) }
              : { id: "link", label: t("timeline.link"), hidden: none, hint: keyHint("edit.link"), disabled: off || !canLink, reason: none ? t("timeline.why.select") : t("timeline.why.link"), testid: "tl-link", onSelect: () => run({ c: "link" }) },
            { id: "addv", section: t("timeline.more.tracks"), disabled: off, label: t("timeline.track.addVideo"), testid: "track-add-video", onSelect: () => trackAction({ a: "add", kind: "video" }) },
            { id: "adda", disabled: off, label: t("timeline.track.addAudio"), testid: "track-add-audio", onSelect: () => trackAction({ a: "add", kind: "audio" }) },
            { id: "mixer", label: t("mixer.open"), hint: keyHint("view.mixer"), testid: "tl-mixer", onSelect: openMixer }, // M3 AU-02
            { id: "topts", label: t("timeline.track.optionsButton"), hidden: none, disabled: off || oneIdx.length === 0, reason: t("timeline.why.select"), testid: "tl-track-options", onSelect: () => openMenu({ kind: "track", track: scene.clipTrack[oneIdx[0]!]! }, bar!) },
            ...(onAddMedia ? [
              { id: "addm", disabled: off, label: t("timeline.addMedia.atPlayhead"), testid: "tl-add-media", onSelect: () => run({ c: "addMedia", overlay: false }) },
              ...(onAddBlank ? [{ id: "addb", disabled: off, label: t("timeline.blank.add"), testid: "tl-add-blank", onSelect: () => run({ c: "blank" }) }] : []),
              ...(narrowBar() || landscapePhone() || tabletBar() ? [{ id: "addo", disabled: off, label: t("timeline.addMedia.overlay"), testid: "tl-add-overlay", onSelect: () => run({ c: "addMedia", overlay: true }) }] : []),
            ] : []),
            { id: "rin", section: t("timeline.more.markers"), label: t("timeline.range.in"), disabled: off, hint: keyHint("range.in"), testid: "tl-range-in", onSelect: () => run({ c: "range", what: "in" }) },
            { id: "rout", label: t("timeline.range.out"), disabled: off, hint: keyHint("range.out"), testid: "tl-range-out", onSelect: () => run({ c: "range", what: "out" }) },
            { id: "rplay", label: t("timeline.range.play"), disabled: off || scene.clipCount === 0, reason: t("timeline.why.clips"), hint: keyHint("range.play"), testid: "tl-range-play", onSelect: () => run({ c: "range", what: "play" }) },
            { id: "rloop", label: t("timeline.range.loop"), disabled: off || !scene.range, reason: t("timeline.why.range"), testid: "tl-range-loop", onSelect: () => run({ c: "range", what: "loop" }) },
            { id: "rclear", label: t("timeline.range.clear"), disabled: off || !scene.range, reason: t("timeline.why.range"), hint: keyHint("range.clear"), testid: "tl-range-clear", onSelect: () => run({ c: "range", what: "clear" }) },
            { id: "mark", label: t("timeline.marker.add"), disabled: off, hint: keyHint("marker.add"), testid: "tl-marker-add", onSelect: () => run({ c: "marker" }) },
            { id: "medit", label: t("timeline.marker.edit"), disabled: off || !scene.markers.some((m) => m.ticks === store.getState().playhead * scene.frameTicks), reason: t("timeline.why.marker"), testid: "tl-marker-edit", onSelect: () => run({ c: "markerEdit" }) },
            { id: "mlist", label: t("timeline.marker.list"), disabled: off || scene.markers.length === 0, reason: t("timeline.why.markers"), testid: "tl-marker-list", onSelect: () => { setListChapters(false); setMarkerList(bar ?? new DOMRect(8, 80, 0, 0)); } },
            { id: "bdetect", label: t("timeline.beats.detect"), disabled: off || scene.clipCount === 0, reason: t("timeline.why.sound"), hint: keyHint("marker.detectBeats"), testid: "tl-beats-detect", onSelect: () => run({ c: "beats", act: "detect" }) },
            ...([1, 2, 4] as const).map((n) => ({ id: `bcut${n}`, label: t(`timeline.beats.cut${n}`), disabled: off || !scene.markers.some((m) => m.beat) || none, reason: t(scene.markers.some((m) => m.beat) ? "timeline.why.select" : "timeline.why.beats"), testid: `tl-beats-cut${n}`, onSelect: () => run({ c: "beats", act: "cut", every: n }) })),
            { id: "bclear", label: t("timeline.beats.clear"), disabled: off || !scene.markers.some((m) => m.beat), reason: t("timeline.why.beats"), testid: "tl-beats-clear", onSelect: () => run({ c: "beats", act: "clear" }) },
            { id: "mclear", label: t("timeline.markers.clear"), disabled: off || scene.markers.length === 0, reason: t("timeline.why.markers"), testid: "tl-markers-clear", onSelect: () => run({ c: "clearMarkers" }) },
            { id: "clist", label: t("timeline.chapter.list"), disabled: off || scene.markers.length === 0, reason: t("timeline.why.markers"), testid: "tl-chapter-list", onSelect: () => { setListChapters(true); setMarkerList(bar ?? new DOMRect(8, 80, 0, 0)); } },
            { id: "zsel", section: t("timeline.more.view"), label: t("timeline.zoomSelection"), hint: keyHint("view.zoomSelection"), hidden: none, disabled: off || none, reason: t("timeline.why.select"), testid: "tl-zoom-selection", onSelect: () => window.dispatchEvent(new CustomEvent(COMMAND_EVENT, { detail: { c: "zoom", how: "selection" } })) },
            ...(narrowBar() ? [
              { id: "zin", label: t("timeline.zoomIn"), hint: "+", onSelect: () => zoomStore.set(clampPps(zoomStore.get() * 1.25), "user") },
              { id: "zout", label: t("timeline.zoomOut"), hint: "-", onSelect: () => zoomStore.set(clampPps(zoomStore.get() / 1.25), "user") },
            ] : []),
            ...(narrowBar() || landscapePhone() ? [{ id: "loop", label: t("preview.loop"), toggle: true, checked: loopOn, testid: "tl-loop-row", onSelect: () => window.dispatchEvent(new CustomEvent(COMMAND_EVENT, { detail: { c: "preview", what: "loop" } })) }] : []),
            { id: "history", disabled: off, label: t("timeline.history"), testid: "tl-history", onSelect: () => setDialog("history") },
          ]} />}
      {beatEdit && <Suspense fallback={null}><BeatEditDialog target={beatEdit} frameTicks={scene.frameTicks} fileOf={fileOf} onClose={() => setBeatEdit(null)}
        onApply={(ops, s) => commit(ops, s, () => onNotice(t(s.key, s.values)))} /></Suspense>}
      {smart && <Suspense fallback={null}><SmartCutDialog kind={smart.kind} clip={smart.clip} scene={scene} fileOf={fileOf} onClose={() => setSmart(null)}
        onApply={(ops, s, pick) => commit(ops, s, () => { onNotice(t(s.key, s.values)); if (pick?.length) setSelected(new Set(pick)); })} /></Suspense>}
      {dialog === "history" && <Suspense fallback={null}><HistoryDialog onClose={closeDialog} onJumped={(what) => { speak(say("history.jumped", { what })); onNotice(t("history.jumped", { what })); }} /></Suspense>}
      {dialog === "timing" && oneClip && <Suspense fallback={null}><TimingDialog scene={scene} clip={oneClip[0]!} fps={fps} magnetic={rippleOn && onMagnetic(scene, oneClip[0]!)} onClose={closeDialog}
        onApply={(ops, field, name) => commit(mirrorTrims(scene, ops), say("timeline.say.timed", { field, name }))} /></Suspense>}
      {gapMenu && <ToolbarMenu name={t("timeline.gapMenu")} anchor={gapMenu} onClose={closeGapMenu} testid="tl-gap-menu"
        items={[{ id: "closeGap", label: t("details.gap.close"), testid: "tl-gap-close", onSelect: () => run({ c: "delete" }) },
          ...(onAddBlank ? [{ id: "fillGap", label: t("timeline.blank.fill"), testid: "tl-gap-fill", onSelect: () => { const g = gapSelection.get(); if (g) onAddBlank(store.getState().playhead * scene.frameTicks, g); } }] : [])]} />}
      {clipMenu && <ToolbarMenu name={t("timeline.clipMenu")} anchor={clipMenu} onClose={closeClipMenu} testid="tl-clip-menu"
        items={clipMenuItems({ clips: clipCount, anyLinked, allLocked: oneIdx.length > 0 && editable(scene, oneIdx).length === 0, still: speedTarget(project, selected)?.still ?? false, sound: muteSounds.length > 0, muted: muteSounds.length > 0 && muteSounds.every((c) => (c.audio?.volume ?? 1) === 0),
          detach: detachOps(scene, project, editable(scene, oneIdx), () => "x").why, attach: attachOps(scene, editable(scene, oneIdx), "x").why,
          group: groupOps(scene, oneIdx, "x").why, grouped: ungroupOps(scene, oneIdx).length > 0,
          fit: (() => { const snd = oneIdx.filter((i) => scene.trackKind[scene.clipTrack[i]!] === 1 && !scene.link[i]); return snd.length ? fitToVideoPlan(scene, snd).why : undefined; })(),
          nest: { open: !!selectedNested(project, selected) }, hop: { earlier: canHop(-1), later: canHop(1) }, beats: oneIdx.length === 1 && scene.trackKind[scene.clipTrack[oneIdx[0]!]!] === 1 && !scene.link[oneIdx[0]!],
          space: oneIdx.some((i) => scene.clipTrack[i] === mainTrack(scene)), scenes: sceneTargetOf(project, selected) !== null, silence: silenceTargetOf(project, selected) !== null, beatEdit: !("why" in beatEditTarget(project, selected)) }).map((it) => {
          const speed = it.id.startsWith("speed:") ? Number(it.id.slice(6)) : null;
          const label = speed !== null ? formatSpeed(speed) : it.id === "split" ? t("timeline.split") : it.id === "duplicate" ? t("timeline.duplicate") : it.id === "delete" ? t("timeline.delete") : it.id === "rippleDelete" ? t("timeline.rippleDelete") : it.id === "mute" ? t(muteSounds.length > 0 && muteSounds.every((c) => (c.audio?.volume ?? 1) === 0) ? "audio.unmute" : "audio.mute") : it.id === "detachAudio" ? t("timeline.detachAudio") : it.id === "attachAudio" ? t("timeline.attachAudio") : it.id === "replace" ? t("timeline.replaceWith") : it.id === "extend" ? t("timeline.extendEdit") : it.id === "group" ? t("clip.menu.group") : it.id === "ungroup" ? t("clip.menu.ungroup") : it.id === "fitToVideo" ? t("timeline.fit.action") : it.id === "nest" ? t("cmd.nest.make") : it.id === "openNest" ? t("cmd.nest.open") : it.id === "moveEarlier" ? t("timeline.moveEarlier") : it.id === "moveLater" ? t("timeline.moveLater") : it.id === "spaceBefore" ? t("timeline.space.before") : it.id === "spaceAfter" ? t("timeline.space.after") : it.id === "beats" ? t("timeline.beats.detect") : it.id === "scenes" ? t("smart.scenes") : it.id === "silence" ? t("smart.silence") : it.id === "beatEdit" ? t("smart.beat") : t("timeline.unlink");
          const hint = it.id === "split" ? KEYS.split : it.id === "duplicate" ? KEYS.dup : it.id === "delete" ? KEYS.del : it.id === "rippleDelete" ? KEYS.rippleDel : speed === 2 ? keyHint("clip.speed2x") : speed === 0.5 ? keyHint("clip.speedHalf") : speed === 1 ? keyHint("clip.speedNormal") : it.id === "detachAudio" ? keyHint("clip.detachAudio") : it.id === "extend" ? keyHint("edit.extend") : it.id === "group" ? keyHint("clip.group") : it.id === "ungroup" ? keyHint("clip.ungroup") : it.id === "moveEarlier" ? keyHint("clip.hopBack") : it.id === "moveLater" ? keyHint("clip.hopForward") : it.id === "beats" ? keyHint("marker.detectBeats") : "";
          const cmd: Command | null = it.id === "split" ? { c: "split" } : it.id === "duplicate" ? { c: "duplicate" } : it.id === "delete" ? { c: "delete" } : it.id === "rippleDelete" ? { c: "rippleDelete" } : it.id === "unlink" ? { c: "unlink" } : it.id === "detachAudio" ? { c: "detachAudio" } : it.id === "attachAudio" ? { c: "attachAudio" } : it.id === "replace" ? { c: "replace" } : it.id === "extend" ? { c: "extend" } : it.id === "group" ? { c: "group" } : it.id === "ungroup" ? { c: "ungroup" } : it.id === "fitToVideo" ? { c: "fitToVideo" } : it.id === "moveEarlier" ? { c: "hop", dir: -1 } : it.id === "moveLater" ? { c: "hop", dir: 1 } : it.id === "spaceBefore" ? { c: "blank", at: "before" } : it.id === "spaceAfter" ? { c: "blank", at: "after" } : it.id === "beats" ? { c: "beats", act: "detect" } : it.id === "scenes" ? { c: "scenes" } : it.id === "silence" ? { c: "silence" } : it.id === "beatEdit" ? { c: "beatEdit" } : null;
          return { id: it.id, section: it.id === "split" ? t("timeline.more.clip") : speed === SPEED_PRESETS[0] ? t("timeline.speed.section") : undefined, label, hint, disabled: it.disabled, reason: it.why ? t(`timeline.why.${it.why}`) : undefined,
            testid: `tl-clip-${it.id.replace(":", "-")}`, onSelect: () => (cmd ? run(cmd) : it.id === "nest" || it.id === "openNest" ? nestCommand(it.id === "nest" ? "make" : "open") : it.id === "mute" ? toggleMute() : setSpeed(speed!)) };
        })} />}
      {replaceMenu && project && <ToolbarMenu name={t("timeline.replacePicker")} anchor={replaceMenu.anchor} onClose={closeReplaceMenu} testid="tl-replace-menu"
        items={(() => {
          const ready = new Set(readyIds ? readyIds.split(",") : []);
          const rows = project.media.filter((m) => ready.size === 0 || ready.has(m.id)).map((m) => {
            const src = sourceOf(project, m.id, binHasAudio(m.id));
            const r = src ? replaceOps(project, replaceMenu.clip, src) : { why: "noMedia" as const };
            return { m, why: "why" in r ? r.why : null };
          }).filter((x) => x.why !== "same");
          if (rows.length === 0) return [{ id: "none", label: t("timeline.why.noOther"), disabled: true, onSelect: () => undefined }];
          return rows.map(({ m, why }) => ({ id: m.id, label: m.name, disabled: why !== null, reason: why ? t(`timeline.why.${why}`) : undefined, testid: "tl-replace-item",
            onSelect: () => run({ c: "replace", media: m.id, clip: replaceMenu.clip }) }));
        })()} />}
      {markerMenu && scene.markers.find((m) => m.id === markerMenu.id) && <MarkerMenu marker={scene.markers.find((m) => m.id === markerMenu.id)!} anchor={markerMenu.anchor} onAct={markerAction} onClose={closeMarkerMenu} />}
      {markerList && scene.markers.length > 0 && <MarkerList key={listChapters ? "chapters" : "all"} markers={listMarkers} fps={fps} anchor={markerList} chapters={listChapters} onAct={markerAction} onClose={closeMarkerList} onClearAll={() => { closeMarkerList(); run({ c: "clearMarkers" }); }}
        onJump={(m) => { const f = Math.round(m.ticks / live.current.scene.frameTicks); onFrame(f); speak(say("timeline.say.markerJumped", { name: m.name || t("marker.unnamed"), time: stamp(live.current.scene, m.ticks) })); if (coarsePointer()) closeMarkerList(); /* W5-5: on touch the list closes after a Jump (it covers the timeline); mouse and keyboard keep it to jump on */ }} />}
      {menu && <TrackMenu scene={scene} target={menu.target} anchor={menu.anchor} onAct={trackAction} onClose={closeMenu} />}
      <NestBar />
      <div className="tl-stage">
        {scene.clipCount === 0 && <p className="tl-empty" data-testid="tl-empty">{t(coarsePointer() ? "timeline.empty.touch" : "timeline.empty")}</p>}
        <TimelineCanvas scene={scene} fps={fps} playhead={playhead} endFrame={endFrame} playing={playing} onFrame={onFrame} summary={summary}
          selected={selected} onSelect={(ids) => { const all = expandLinks(scene, ids); setSelected(all.size === ids.size ? ids : all); }} onEdit={commit} onCommand={run} onAnnounce={speak} onNotice={(s) => onNotice(t(s.key, s.values))} onReady={ready} media={media} onDropMedia={dropMedia} onTrackMenu={(track, at) => openMenu({ kind: "track", track }, at)} onMarkerMenu={openMarkerMenu} onClipMenu={(at) => setClipMenu(at)} onGapMenu={setGapMenu} onGapHint={gapHint} tool={tool} onLane={(id) => { armed.current = id; }} />
      </div>
      <Overview scene={scene} lengthSec={lengthSec} handle={getHandle} />
    </section>
  );
}

/** The zoom slider and buttons. Subscribed to the zoom store on its own, so a wheel or pinch zoom re-renders only this strip, not the editor (P-2). */
const ZoomBar = memo(function ZoomBar({ onFit }: { onFit: () => void }) {
  const { t } = useI18n();
  const zoom = useSyncExternalStore(zoomStore.subscribe, zoomStore.get, zoomStore.get);
  return (
    <div className="zoom" role="group" aria-label={t("timeline.zoom")}>
      <ToolButton icon="minus" size={20} label={t("timeline.zoomOut")} keys="-" className="tl-wide" onClick={() => zoomStore.set(clampPps(zoomStore.get() / 1.25), "user")} />
      <input type="range" min={0} max={1} step={0.005} value={ppsToSlider(zoom)} onChange={(e) => zoomStore.set(sliderToPps(Number(e.target.value)), "user")} aria-label={t("timeline.zoom")} />
      <ToolButton icon="plus" size={20} label={t("timeline.zoomIn")} keys="+" className="tl-wide" onClick={() => zoomStore.set(clampPps(zoomStore.get() * 1.25), "user")} />
      <ToolButton icon="fit" size={20} label={t("timeline.fit")} keys="0" className="tl-fit" testid="tl-fit" onClick={onFit} />
    </div>
  );
});

/** Snapping on or off (UX r14): a toggle next to the zoom, kept on this device. Subscribed on its own, so flipping it does not re-render the editor. */
const SnapToggle = memo(function SnapToggle() {
  const { t } = useI18n();
  const on = useSyncExternalStore(snapStore.subscribe, snapStore.get, snapStore.get);
  return <ToolButton icon="magnet" label={t("timeline.snap.short")} tip={t("timeline.snap.tip")} pressed={on} className="tl-toggle" testid="tl-snap" onClick={() => snapStore.set(!on)} />;
});

/** Magnetic main track (UX r15): trimming or deleting on the lowest video track closes the gap. On by default, kept on this device; other tracks stay free. */
const MagneticToggle = memo(function MagneticToggle() {
  const { t } = useI18n();
  const on = useSyncExternalStore(magneticStore.subscribe, magneticStore.get, magneticStore.get);
  return <ToolButton icon="magnetTrack" label={t("timeline.magnetic.row")} tip={t("timeline.magnetic.tip")} pressed={on} className="tl-toggle" testid="tl-magnetic" onClick={() => magneticStore.set(!on)} />;
});
