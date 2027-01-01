import type { Op } from "@app/engine-client";
import { memo, useCallback, useDeferredValue, useEffect, useRef, type KeyboardEvent } from "react";
import { useI18n } from "../i18n";
import { Icon } from "../icons";
import { onThemeChange } from "../theme/tokens";
import { DARK, PICKUP_MS, drawBubble, setCanvasWords, drawPlayheadStrip, drawTimeline, HEAD_W, newOverlay, paletteFromCss, type Bubble, type DrawStats, type Overlay, type Palette } from "./draw";
import { describeClip, flagsOf, indicesOf, nearestClip, neighbour, type Say } from "./edit";
import { addTrackRect, handleAt, hitTest, joinAt, trackAtY } from "./hit";
import { audioHit } from "./audioEdit";
import { headerPart, IND, SW, swTop, switchX, type Toggle } from "./header";
import { TrackSwitches } from "./TrackSwitches";
import { toggleTrack } from "./tracks";
import { BIN_DRAG_SOUND, BIN_DRAG_TYPE } from "../media/sources";
import { mainInsert } from "../media/plan";
import { snapDrop } from "./arrange";
import { snapPx } from "./snapStore";
import { applySelect, edgeSpeedFrom, IDLE, longPress, markPreview, sameLayout, pointerDown, pointerMove, pointerUp, scrolled, scrollStrip, scrollsAtEdge, type Effects, type Gesture, type PEvent } from "./interact";
import type { MediaLayer } from "./media-layer";
import { canvasCommand, isModifierKey, type Command } from "./shortcuts";
import { jumpTarget, markerAt, stamp, stampSec } from "./markers";
import { COMMAND_EVENT } from "../commands/palette";
import { onHintBelow } from "./hintSlot";
import { toolCursor } from "./cursors";
import { CUE_MS, onCue } from "./commitCue";
import { usageTimelineView } from "../usage/capture";
import { cueAt, cueScroll, flingRest, FLING_TAU_MS, isPalm, newPalm, notePen, panDetent, trimCues } from "./touch";
import { haptic } from "./haptics";
import { TICKS_PER_SECOND, type Scene } from "./scene";
import type { Tool } from "./ripple";
import { centreScroll, centreTime, centreX, clamp, clampPps, clampScroll, compactFor, contentHeight, decayVelocity, fitPps, GUTTER_COMPACT, GUTTER_WIDE, gut, LANE, laneH, laneTop, laneY, layoutLanes, RULER, timeToX, viewForRange, wantsCentre, wheelZoomFactor, xToTime, zoomAt, zoomCentre, zoomKeeping, type View } from "./view";
import { zoomStore } from "./zoomStore";
import { trimEdgeFrame, trimPreview } from "./trimPreview";
import { trimBubbleText } from "./trimText";
import { gapAt, gapSelection, liveGap } from "./gaps";
import { mainTrack } from "./ripple";
import { fitSeconds } from "./fitMusic";
import { magneticStore } from "./magneticStore";
import { multiSelectStore } from "./multiSelectStore";
import { soloTrimStore } from "./soloTrimStore";
import { smartMarksStore } from "./smartMarksStore";
import { postNotice } from "../layout/notices";

export type CanvasHandle = { view: View; invalidate: () => void; draw: () => void; stats: DrawStats; el: HTMLCanvasElement; /** Called after a frame whose zoom, scroll or width changed (the overview bar follows it). */ onView?: () => void;
  /** The person scrolled the view (overview bar): in centre mode the next frame moves the playhead to the time under the centre line instead of re-centring on it. */ scrolled: () => void };
/** Where the playhead (whole frames) comes from when it is not a prop: read on demand and subscribed to, so the timeline's parent does not re-render on every tick (P-3). */
export type PlayheadSource = { get(): number; subscribe(cb: () => void): () => void };
const CLIP_LIST_MAX = 200;
const NO_SEL: ReadonlySet<string> = new Set();

type Props = {
  scene: Scene;
  fps: number;
  /** Playhead, whole frames (a static value: tests and benchmarks). `playhead` replaces it with a live source. */
  frame?: number;
  playhead?: PlayheadSource;
  endFrame: number;
  playing: boolean;
  onFrame: (f: number) => void;
  summary: string;
  /** Selected clip ids (owned by the parent, which also applies edits). */
  selected?: ReadonlySet<string>;
  onSelect?: (ids: ReadonlySet<string>) => void;
  /** Edits to apply as one undo step; `say` describes them for the live region. */
  onEdit?: (ops: Op[], say: Say) => void;
  /** Keyboard edit commands the canvas cannot do alone (need the playhead or the engine). */
  onCommand?: (c: Command) => void;
  onAnnounce?: (say: Say) => void;
  /** A short visible message (status line), for refusals that must be seen. */
  onNotice?: (say: Say) => void;
  /** M5 lane AG: a drag to the right was held back by the next main-track clip; offer blank space before this clip (its id). */
  onGapHint?: (clipId: string, ticks: number) => void;
  /** Dev/benchmark hook: receives the live view and draw function. */
  onReady?: (h: CanvasHandle) => void;
  /** Real waveforms and filmstrips; without it the canvas draws placeholders. */
  media?: MediaLayer;
  /** A media-bin card was dropped on the canvas: put it on the timeline at this tick. */
  /** `zone`: the card was dropped on the edge above the first track ("top") or on the empty area under the last one ("bottom"): the owner makes a new track for it (UX r15). */
  onDropMedia?: (id: string, tick: number, track?: string, zone?: "top" | "bottom") => void;
  /** A track header was tapped (or right-clicked): open its menu. `at` is the header's rectangle in viewport pixels. */
  onTrackMenu?: (track: number, at: DOMRect) => void;
  /** A marker was long-pressed, right-clicked, or tapped while the playhead was on it: open its menu. `at` is its flag's rectangle in viewport pixels. */
  onMarkerMenu?: (id: string, at: DOMRect) => void;
  /** Right-click (or the context-menu key) on a clip: open its menu. `at` is where the pointer was, or the clip's rectangle, in viewport pixels. */
  onClipMenu?: (at: DOMRect) => void;
  /** A gap on the main track was right-clicked or long-pressed (M2.1-UX-34 i): it is selected; open its menu ("Close gap") at `at` (viewport pixels). */
  onGapMenu?: (at: DOMRect) => void;
  /** The edit tool picked in the toolbar (select when absent). */
  tool?: Tool;
  /** A pointer went down on this track (its id): paste targets it. */
  onLane?: (track: string) => void;
};

const TAP_SLOP = 8;
/** Whether canvas point (x, y) is inside a drawn zone given as "x,y,w,h" (the drop zone's test hook); "" = none. */
const inZone = (zone: string | undefined, x: number, y: number): boolean => {
  const [zx, zy, zw, zh] = (zone ?? "").split(",").map(Number);
  return zh !== undefined && Number.isFinite(zh) && x >= zx! && x <= zx! + zw! && y >= zy! && y <= zy! + zh;
};
const FLING_STALE_MS = 50;
/** The release speed (px per ms) a pan must have to coast on: 0.3 = 300 px/s, a flick. It was 0.05, so a slow, precise drag coasted past its moment (O3). */
const FLING_MIN = 0.3;
/** Cursor for a gesture in progress (T-05): a carried clip is grabbed, an edge or the ruler scrub is a horizontal drag, a marquee crosses. */
const cursorFor = (g: Gesture): string => g.k === "move" || g.k === "tdrag" || (g.k === "marker" && g.moved) ? "grabbing" : g.k === "tool" ? toolCursor(g.tool) : g.k === "audio" ? (g.part === "vol" ? "ns-resize" : "ew-resize") : g.k === "trim" || g.k === "scrub" ? "ew-resize" : g.k === "marquee" ? "crosshair" : "";

/** Canvas timeline: ruler, tracks, clips, playhead. State that changes every frame lives in refs, not React state. */
/** Height (px) of the strip at the top of the first picture lane where a dropped card makes a new track above it. */
const NEW_TRACK_STRIP = 14;

/** R7: a picture dropped on the main track (the first unlocked video track) goes in between clips, so the guide shows that point, not the pointer's time. */
function mainDropTick(sc: Scene, row: number, tick: number): number {
  let main = -1; // rows list the video tracks top down, so the main track is the unlocked picture row lowest in the model's stack
  for (let t = 0; t < sc.trackCount; t++) if (sc.trackKind[t] === 0 && !sc.trackLocked[t] && (main < 0 || sc.trackModel[t]! < sc.trackModel[main]!)) main = t;
  if (row !== main || main < 0) return tick;
  const clips: { start: number; duration: number }[] = [];
  for (let j = sc.trackFirst[main]!; j < sc.trackFirst[main + 1]!; j++) clips.push({ start: sc.tStart[j]!, duration: sc.tDur[j]! });
  return mainInsert(clips, tick).at;
}

/** Set once the "hold to move" hint was shown, or a long press picked a clip up: the person knows (L11). */
export const HOLD_HINT_KEY = "overcut.hint.hold";

/** O19: the cuts' transition buttons are drawn at touch size under a finger-first pointer. */
const withJoins = (o: Overlay): Overlay => { o.joins = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches ? 2 : 1; return o; };

export function TimelineCanvas({ scene, fps, frame: frameProp = 0, playhead, endFrame, playing, onFrame, summary, selected = NO_SEL, onSelect, onEdit, onCommand, onAnnounce, onNotice, onReady, media, onDropMedia, onTrackMenu, onMarkerMenu, onClipMenu, onGapMenu, onGapHint, tool = "select", onLane }: Props) {
  const { t } = useI18n();
  setCanvasWords({ tapAdd: t("timeline.canvas.tapAdd"), addMedia: t("timeline.canvas.addMedia"), drop: t("timeline.canvas.drop"), dropShort: t("timeline.canvas.dropShort"), newTrack: t("timeline.canvas.newTrack"), addVideo: t("timeline.canvas.addVideo"), addAudio: t("timeline.canvas.addAudio") });
  const say = t; // the words, inside handlers where `t` names a track
  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef<View>({ pps: zoomStore.get(), scrollX: 0, scrollY: 0, width: 300, height: 150 });
  const dpr = useRef(1);
  const palette = useRef<Palette>(DARK);
  const stats = useRef<DrawStats>({ clipsDrawn: 0, tracksDrawn: 0 });
  const raf = useRef(0);
  const appliedSel = useRef<ReadonlySet<string> | null>(null);
  const live = useRef({ scene, fps, endFrame, playing, onFrame, selected, onSelect, onEdit, onCommand, onAnnounce, onNotice, onTrackMenu, onMarkerMenu, onClipMenu, onGapMenu, onGapHint, tool, onLane });
  live.current = { scene, fps, endFrame, playing, onFrame, selected, onSelect, onEdit, onCommand, onAnnounce, onNotice, onTrackMenu, onMarkerMenu, onClipMenu, onGapMenu, onGapHint, tool, onLane };
  /** The playhead in whole frames, kept current by the subscription below (no React render per tick). */
  const fr = useRef(playhead ? playhead.get() : frameProp);
  const firstFrame = useRef(fr.current);
  const pcv = useRef<HTMLCanvasElement>(null); // the time bubble's layer: a transparent canvas over the timeline, shown only while a bubble is
  const hcv = useRef<HTMLCanvasElement>(null); // the playhead: a thin strip painted once and moved with a CSS transform (it never repaints while panning, zooming or playing)
  const hclip = useRef<HTMLDivElement>(null); // clips the strip at the track-header column
  const sw = useRef<HTMLDivElement>(null); // B-03: the focusable Mute / Solo buttons over the painted switches (TrackSwitches.tsx)
  const swLast = useRef({ y: NaN, g: NaN, h: NaN, c: false, n: -1, f: null as Element | null, s: null as Scene | null, l: NaN });
  const dropHint = useRef<HTMLDivElement>(null); // drag-to-replace hint (T2-03): text set directly during the drag, no re-render per dragover
  const chip = useRef<HTMLButtonElement>(null); // "back to the playhead": shown at the edge the playhead is beyond (r16 PHONE-5)
  const chipSide = useRef<"" | "left" | "right">("");
  const headSig = useRef({ h: 0, dpr: 0, pal: null as Palette | null, tx: NaN, vis: true, left: -1, bubble: false, bw: 0, bh: 0 });
  const bubble = useRef<Bubble | null>(null);
  const phRaf = useRef(0);
  const layer = useRef({ valid: false, canvas: null as HTMLCanvasElement | null, s0: 0, w: 0, scene: null as unknown, pps: 0, vw: 0, h: 0, sy: 0, dpr: 0, pal: null as Palette | null, sel: 0, media: 0, ui: null as unknown }); // W5-7 playback layer
  const drawCount = useRef({ full: 0, layer: 0, blit: 0, fullMs: 0, blitMs: 0 });
  const ui = useRef<Overlay>(withJoins(newOverlay()));
  const flags = useRef<Uint8Array>(new Uint8Array(0));
  const reorderAt = useRef(-1);
  const gest = useRef<Gesture>(IDLE);
  const resetPreview = () => {
    const o = ui.current;
    o.ghosts = null; o.trimClip = -1; o.trimRight = -1; o.marquee = null; o.guideSec = null; o.press.clip = -1;
    const f = flags.current;
    for (let i = 0; i < f.length; i++) if (f[i] === 2) f[i] = 1;
  };
  const seen = useRef({ pps: 0, x: -1, w: 0 });
  const handle = useRef<CanvasHandle | null>(null);
  const lengthSec = useCallback(() => Math.max(live.current.endFrame / live.current.fps, live.current.scene.endSec), []);

  const paintPlayhead = useCallback(() => {
    const h = hcv.current, clip = hclip.current, sg = headSig.current, v = view.current;
    if (!h || !clip) return;
    const g = gut(v), d = dpr.current;
    if (sg.left !== g) { sg.left = g; clip.style.left = `${g}px`; }
    if (sg.h !== v.height || sg.dpr !== d || sg.pal !== palette.current) { // repaint the strip only when what it shows changed
      sg.h = v.height; sg.dpr = d; sg.pal = palette.current;
      const w = Math.round(HEAD_W * d), ht = Math.round(v.height * d);
      if (h.width !== w || h.height !== ht) { h.width = w; h.height = ht; }
      h.style.height = `${v.height}px`;
      const ctx = h.getContext("2d");
      if (ctx) drawPlayheadStrip(ctx, v.height, d, palette.current);
    }
    const px = v.centre ? centreX(v) : timeToX(v, fr.current / live.current.fps); // centre mode: the line never moves, the content does
    const vis = px >= g - 8 && px <= v.width + 8;
    const side = live.current.scene.clipCount === 0 || v.centre ? "" : px < g - 8 ? "left" : px > v.width + 8 ? "right" : "";
    if (side !== chipSide.current && chip.current) { chipSide.current = side; chip.current.hidden = side === ""; chip.current.dataset.side = side; }
    if (vis !== sg.vis) { sg.vis = vis; h.style.visibility = vis ? "visible" : "hidden"; }
    if (vis) {
      const tx = Math.round((Math.round(px * 2) / 2 - g - HEAD_W / 2) * d) / d; // whole device pixels: the layer is moved, never resampled
      if (tx !== sg.tx) { sg.tx = tx; h.style.transform = `translate3d(${tx}px,0,0)`; }
    }
    const b = bubble.current, bc = pcv.current;
    if (bc && (b || sg.bubble)) { // the time bubble: its own transparent layer, painted only while there is one (and once more to clear it)
      sg.bubble = b !== null;
      if (b) {
        const w = Math.round(v.width * d), ht = Math.round(v.height * d);
        if (bc.width !== w || bc.height !== ht) { bc.width = w; bc.height = ht; }
      }
      bc.style.display = b ? "block" : "none";
      const ctx = bc.getContext("2d");
      if (ctx) drawBubble(ctx, v, d, palette.current, b);
    }
  }, []);
  /** Touch pan: the finger's movement since the last frame, applied once at the start of the next draw (P-16: one pan per frame, however many events arrived). */
  const panPend = useRef({ dx: 0, dy: 0 });
  /** The playhead detent of a finger drag (centre mode): the scroll the finger asks for (`raw`), the scroll last shown (`set`) and the cut held (seconds). */
  const detent = useRef({ raw: 0, set: Number.NaN, cut: null as number | null });
  const flushPan = useCallback(() => {
    const q = panPend.current;
    if (q.dx === 0 && q.dy === 0) return;
    const v = view.current, px = v.centre && gesture.current.mode === "pan" && q.dx !== 0 ? snapPx() : 0;
    if (px > 0) { // CapCut: a slow drag holds a cut on the centred line (with a tick) until the finger has moved past the snap distance
      const d = detent.current, sc = live.current.scene;
      if (v.scrollX !== d.set) d.raw = v.scrollX; // something else moved the view since (an end clamp, a pinch, a cue): start from where it is
      d.raw += q.dx;
      const r = panDetent(d.raw, v.pps, centreX(v) - gut(v), sc.start, sc.end, sc.clipCount, lengthSec(), px);
      v.scrollX = r.x; d.set = r.x;
      if (r.cut !== null && r.cut !== d.cut) haptic();
      d.cut = r.cut;
    } else view.current.scrollX += q.dx;
    v.scrollY += q.dy; q.dx = 0; q.dy = 0;
  }, [lengthSec]); // refs (gesture, live) are read at call time
  /** The selected gap (T2-06): a band on the main track over the black stretch, outlined in the accent, drawn over the hatching. */
  const paintGap = (ctx: CanvasRenderingContext2D, v: View = view.current) => {
    const l = live.current, c = canvas.current!;
    const g = liveGap(l.scene, gapSelection.get()), main = mainTrack(l.scene);
    const sig = g && main >= 0 ? `${g.start.toFixed(3)}-${g.end.toFixed(3)}` : "";
    if (c.dataset.gap !== sig) c.dataset.gap = sig; // test hook: the selected gap in seconds
    if (!g || main < 0) return;
    const y = laneY(v, main), x0 = Math.max(gut(v), timeToX(v, g.start)), x1 = Math.min(v.width, timeToX(v, g.end));
    if (x1 <= x0 || y + LANE < RULER || y > v.height) return;
    ctx.setTransform(dpr.current, 0, 0, dpr.current, 0, 0);
    ctx.save();
    ctx.beginPath(); ctx.rect(gut(v), RULER, v.width - gut(v), v.height - RULER); ctx.clip();
    ctx.globalAlpha = 0.22; ctx.fillStyle = palette.current.accent; ctx.fillRect(x0, y + 3, x1 - x0, LANE - 7);
    ctx.globalAlpha = 1; ctx.strokeStyle = palette.current.accent; ctx.lineWidth = 2; ctx.strokeRect(x0 + 1, y + 4, Math.max(0, x1 - x0 - 2), LANE - 9);
    ctx.restore();
  };
  /** Centre mode: set when the person scrolled (wheel, page keys, overview bar) since the last frame. Pans, flings and edge auto-scroll count while they run. */
  const scrollFree = useRef(false);
  /** The last frame's scroll came from the person (set by followCentre in centre mode): the usage log counts only those. */
  const personScroll = useRef(false);
  /** Centre mode (T2-05), once per frame: while the person scrolls the time under the centre line becomes the playhead (a scrub); otherwise the scroll is derived
   *  from the playhead, so playback, zoom and seeks move the content and never the line. */
  const followCentre = useCallback(() => {
    const v = view.current, l = live.current, g = gesture.current;
    // FD-2: an edge auto-scroll during an edit (a trim held near the top or bottom scrolls the tracks) does not take the playhead while playing: the
    // content keeps following playback instead of turning the time under the line into a seek, which would pause.
    const free = scrollFree.current || g.mode === "pan" || g.fling !== 0 || (edgeRaf.current !== 0 && !l.playing);
    scrollFree.current = false;
    personScroll.current = free;
    if (!free) { v.scrollX = centreScroll(v, fr.current / l.fps); return; }
    const want = v.scrollX;
    clampScroll(v, lengthSec(), l.scene.trackCount);
    if (g.fling !== 0 && v.scrollX !== want) { cancelAnimationFrame(g.fling); g.fling = 0; } // a fling that reached an end stops there (it would keep the playhead pinned)
    const f = clamp(Math.round(centreTime(v) * l.fps), 0, l.endFrame);
    if (f !== fr.current) { fr.current = f; setAria(f, true); l.onFrame(f); }
  }, [lengthSec]); // refs and the stable setAria, declared below
  const drawAgain = useRef<() => void>(() => undefined);
  /** Clips, ruler, gutter, the selected gap and (centre mode) the empty lead before 0, for the view `v` (the canvas, or the wider playback layer). */
  const paintContent = (ctx: CanvasRenderingContext2D, v: View, sec: number) => {
    const l = live.current;
    drawTimeline(ctx, l.scene, v, sec, dpr.current, palette.current, stats.current, ui.current, media);
    paintGap(ctx, v);
    if (v.centre && ui.current.reorder === null) { // (the collapsed reorder strip spans the whole lane, lead included) the lead before tick 0 is empty: no ruler ticks or lanes at negative times
      const x0 = Math.min(v.width, timeToX(v, 0));
      if (x0 > gut(v)) { ctx.setTransform(dpr.current, 0, 0, dpr.current, 0, 0); ctx.fillStyle = palette.current.surface; ctx.fillRect(gut(v), 0, x0 - gut(v), v.height); }
    }
  };
  /**
   * W5-7: playback with the centred playhead scrolls the content every frame. Instead of repainting clips, thumbnails and waveforms per frame, the
   * timeline is painted once into a layer about three views wide (from the current scroll on) and each frame copies the visible slice of it (one
   * `drawImage` for the gutter, one for the lanes). The layer is repainted when the view reaches its end (about every two views of play), or when
   * anything it shows changed (scene, zoom, size, vertical scroll, theme, selection, media tiles, a thumbnail fading in). Labels pinned to the left
   * edge (clip names) scroll with their clip while playing and pin again on the next repaint. Returns false when the layer cannot be used.
   */
  const blitPlaying = (ctx: CanvasRenderingContext2D): boolean => {
    const v = view.current, l = live.current, d = dpr.current, L = layer.current, g = gut(v);
    if (typeof document === "undefined" || media?.fading) return false;
    const sel = flags.current; let selSig = sel.length; for (let i = 0; i < sel.length; i++) selSig = (selSig * 31 + sel[i]!) | 0;
    const mediaSig = media ? media.waveforms.stats.tilesRendered * 1e6 + media.thumbs.stats.generated + media.thumbs.stats.fromCache : 0;
    const dx = v.scrollX - L.s0;
    const fits = dx >= 0 && g + dx + (v.width - g) <= L.w;
    if (!L.valid || !fits || L.scene !== l.scene || L.pps !== v.pps || L.vw !== v.width || L.h !== v.height || L.sy !== v.scrollY || L.dpr !== d || L.pal !== palette.current || L.sel !== selSig || L.media !== mediaSig || L.ui !== ui.current.ghosts) {
      const w = Math.min(g + 3 * (v.width - g), Math.floor(8192 / d)); // device pixels stay under the canvas limits
      if (w < v.width + 32) return false;
      const lc = (L.canvas ??= document.createElement("canvas"));
      const pw = Math.round(w * d), ph = Math.round(v.height * d);
      if (lc.width !== pw || lc.height !== ph) { lc.width = pw; lc.height = ph; }
      const lctx = lc.getContext("2d", { alpha: false });
      if (!lctx) return false;
      const lv: View = { ...v, width: w };
      paintContent(lctx, lv, -1e9); // no ruler label is left out for the head: the head moves over them while playing
      Object.assign(L, { valid: true, s0: v.scrollX, w, scene: l.scene, pps: v.pps, vw: v.width, h: v.height, sy: v.scrollY, dpr: d, pal: palette.current, sel: selSig, media: mediaSig, ui: ui.current.ghosts });
      canvas.current!.dataset.layerDraws = String(++drawCount.current.layer); // test hook (W5-7): layer repaints while playing
    }
    const off = v.scrollX - L.s0, H = Math.round(v.height * d), G = Math.round(g * d), W = Math.round(v.width * d);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(L.canvas!, 0, 0, G, H, 0, 0, G, H);
    ctx.drawImage(L.canvas!, G + Math.round(off * d), 0, W - G, H, G, 0, W - G, H);
    canvas.current!.dataset.blits = String(++drawCount.current.blit); // test hook (W5-7): frames that only copied the layer
    return true;
  };
  /** Keep the Mute / Solo buttons on the painted switches: header width, scroll, which lanes show. Only writes when one of those changed (draw runs every frame). */
  const syncSwitches = () => {
    const el = sw.current;
    if (!el) return;
    const v = view.current, g = gut(v), c = !!v.compact, f = el.contains(document.activeElement) ? document.activeElement : null, last = swLast.current, sc = live.current.scene;
    const lanes = laneTop(v, sc.trackCount); // thin side lanes (round 9) move the rows: their total changes with the layout
    if (last.y === v.scrollY && last.g === g && last.h === v.height && last.c === c && last.n === el.childElementCount && last.f === f && last.s === sc && last.l === lanes) return;
    Object.assign(last, { y: v.scrollY, g, h: v.height, c, n: el.childElementCount, f, s: sc, l: lanes });
    el.style.setProperty("--sw-g", `${g}px`);
    el.style.setProperty("--sw-ruler", `${RULER}px`);
    el.style.setProperty("--sw-y", `${-v.scrollY}px`);
    el.style.setProperty("--sw-top", `${c ? 6 : SW.y}px`);
    el.style.setProperty("--sw-mx", `${c ? IND.x0 : switchX(0, g)}px`);
    el.style.setProperty("--sw-sx", `${c ? IND.x0 + 26 : switchX(1, g)}px`);
    el.style.setProperty("--sw-lx", `${c ? IND.x0 + 52 : switchX(2, g)}px`);
    el.style.setProperty("--sw-hx", `${c ? IND.x0 + 78 : switchX(3, g)}px`);
    for (const b of el.querySelectorAll<HTMLElement>("button[data-add]")) { // M5P-56: "+ Video" / "+ Audio" (wide headers only)
      const r = addTrackRect(sc, v, b.dataset.add as "video" | "audio");
      b.hidden = !r;
      if (r) Object.assign(b.style, { left: `${r.x}px`, top: `${r.y - RULER}px`, inlineSize: `${r.w}px`, blockSize: `${r.h}px`, opacity: r.y >= RULER && r.y + r.h <= v.height ? "1" : "0" });
    }
    if (![...el.querySelectorAll<HTMLButtonElement>("button")].some((b) => !b.hidden && b.tabIndex === 0)) el.querySelector<HTMLElement>("button[data-row]")?.setAttribute("tabindex", "0"); // the column's Tab stop was a hidden add button (the phone's compact header)
    for (const b of el.querySelectorAll<HTMLElement>("button[data-row]")) {
      const r = Number(b.dataset.row), y = laneTop(v, r) - v.scrollY, h = laneH(v, r);
      b.style.top = `calc(${laneTop(v, r) - 1 + (c ? 6 : swTop(h))}px + var(--sw-y, 0px))`; // round 9: rows follow the thin side lanes; --sw-y scrolls them
      b.style.opacity = y >= 0 && y + h <= v.height - RULER && (!c || b === f) ? "1" : "0";
    }
  };
  const draw = useCallback(() => {
    raf.current = 0;
    flushPan();
    const c = canvas.current;
    const ctx = c?.getContext("2d", { alpha: false });
    if (!c || !ctx) return;
    const l = live.current;
    if (layoutLanes(view.current, l.scene.trackCount, mainTrack(l.scene))) c.dataset.lanes = view.current.lanes ? Array.from(view.current.lanes).join(",") : ""; // round 9: thin side lanes once they do not fit (test hook: the lane tops)
    if (view.current.centre) followCentre();
    clampScroll(view.current, lengthSec(), l.scene.trackCount);
    syncSwitches();
    c.dataset.pps = view.current.pps.toFixed(view.current.pps < 10 ? 3 : 1); // test hook: the current zoom
    c.dataset.gutter = String(gut(view.current)); // test hook: width of the track-header column
    c.dataset.scrollx = String(Math.round(view.current.scrollX)); // test hook: horizontal scroll (edge auto-scroll)
    usageTimelineView(view.current.scrollX, view.current.pps, view.current.width - gut(view.current), view.current.centre ? personScroll.current : !l.playing);
    c.dataset.cues = view.current.compact ? trimCues(live.current.scene, view.current, flags.current).map((q) => q.side).join(",") : ""; // test hook: the off-screen-edge buttons ("left,right")
    c.dataset.reorder = gest.current.k === "reorder" ? `${gest.current.from}>${gest.current.to}` : ""; // test hook: the collapsed reorder strip
    c.dataset.scrolly = String(Math.round(view.current.scrollY)); // test hook: vertical scroll (the add-track row in reach, R19)
    // Test/diagnostic hook: how much real media has landed (smoke asserts imported clips leave the placeholder state).
    if (media) { c.dataset.waveTiles = String(media.waveforms.stats.tilesRendered); c.dataset.thumbs = String(media.thumbs.stats.generated + media.thumbs.stats.fromCache); }
    const t0 = performance.now(), dc = drawCount.current;
    if (view.current.centre && l.playing && gesture.current.mode === "none" && blitPlaying(ctx)) {
      dc.blitMs += performance.now() - t0;
      c.dataset.blitMs = dc.blitMs.toFixed(1); // test hook (W5-7): time spent copying the layer
    } else {
      layer.current.valid = false;
      paintContent(ctx, view.current, fr.current / l.fps);
      media?.endFrame(performance.now()); // lane AH: the paint's cost decides whether new thumbnails wait while the view moves
      dc.fullMs += performance.now() - t0;
      c.dataset.fullDraws = String(++dc.full); // test hook (W5-7): whole-canvas repaints and their time
      c.dataset.fullMs = dc.fullMs.toFixed(1);
      c.dataset.rulerHidden = String(stats.current.labelsHidden ?? 0); // test hook (r17 A-12): ruler time labels left out under a marker
      if (c.dataset.dropZone !== stats.current.dropZone) c.dataset.dropZone = stats.current.dropZone ?? ""; // test hook (M2.1-UX-34 a): where "Drop media here" is drawn
    }
    if (media?.fading && !raf.current) raf.current = requestAnimationFrame(drawAgain.current); // a thumbnail is fading in: one more frame (the flag clears when none is)
    paintPlayhead();
    const v = view.current, sig = seen.current;
    if (sig.pps !== v.pps || sig.x !== v.scrollX || sig.w !== v.width) { sig.pps = v.pps; sig.x = v.scrollX; sig.w = v.width; handle.current?.onView?.(); }
  }, [lengthSec, media, paintPlayhead, flushPan, followCentre]);
  drawAgain.current = draw;
  const invalidate = useCallback(() => { if (!raf.current) raf.current = requestAnimationFrame(draw); }, [draw]);
  useEffect(() => onHintBelow(invalidate), [invalidate]); // the first-run hint took or freed its row: the drop zone moves
  useEffect(() => { // lane AQ round 2: scene changes / quiet parts marked on the clip while the sheet shows them
    const on = () => {
      const m = smartMarksStore.get();
      ui.current.smart = m;
      if (canvas.current) canvas.current.dataset.smartMarks = m ? `${m.cuts.length}/${m.quiet.length}` : ""; // test hook: cuts/quiet parts marked
      invalidate();
    };
    on();
    return smartMarksStore.subscribe(on);
  }, [invalidate]);
  /** Only the playhead layer changed (playback, the time bubble): the clips, ruler and thumbnails are not repainted. */
  const invalidatePlayhead = useCallback(() => {
    if (raf.current || phRaf.current) return; // a full draw is queued: it paints the playhead too
    phRaf.current = requestAnimationFrame(() => { phRaf.current = 0; paintPlayhead(); });
  }, [paintPlayhead]);

  /** The chip: scroll so the playhead sits in the middle of the clip area (one scroll, no zoom change). */
  const toPlayhead = useCallback(() => {
    const v = view.current, sec = fr.current / live.current.fps;
    v.scrollX = Math.max(0, sec * v.pps - (v.width - gut(v)) / 2);
    invalidate();
    canvas.current?.focus({ preventScroll: true });
  }, [invalidate]);
  // New waveform data or thumbnails: redraw.
  useEffect(() => { if (media) media.onChange = invalidate; }, [media, invalidate]);

  // Re-read the palette tokens and redraw when the theme changes.
  useEffect(() => onThemeChange(() => { if (canvas.current) { palette.current = paletteFromCss(canvas.current); invalidate(); } }), [invalidate]);

  /** After the canvas got shorter: scroll vertically the least that shows the first selected clip's lane (r16 lane C note: the sheet leaves ~120 px). */
  const keepLaneInView = () => {
    const l = live.current, v = view.current;
    if (l.selected.size === 0) return;
    const j = indicesOf(l.scene, l.selected)[0];
    if (j === undefined) return;
    const t = l.scene.clipTrack[j]!, y = laneY(v, t), h = laneH(v, t);
    if (y < RULER) v.scrollY += y - RULER;
    else if (y + h > v.height) v.scrollY += y + h - v.height;
    v.scrollY = Math.max(0, v.scrollY);
  };
  // Size the backing store to the element at the real device pixel ratio.
  useEffect(() => {
    const c = canvas.current!;
    palette.current = paletteFromCss(c);
    const fit = () => {
      const r = c.getBoundingClientRect();
      const w = Math.max(1, Math.round(r.width)), h = Math.max(1, Math.round(r.height));
      // Phones and touch screens get compact, whole-header-is-a-button track headers, and a backing store capped at 2x: the 3x raster of a full-width canvas is
      // what made busy timelines drop frames on phones, and the difference is not visible on a canvas of flat fills.
      const compact = compactFor(w);
      dpr.current = Math.min(window.devicePixelRatio || 1, compact ? 2 : 4);
      view.current.compact = compact;
      const centre = wantsCentre(w, typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches);
      if (centre !== !!view.current.centre) { view.current.centre = centre; if (!centre) view.current.scrollX = Math.max(0, view.current.scrollX); }
      c.dataset.centre = centre ? "1" : ""; // test hook: the centred playhead is on
      view.current.gutter = compact ? GUTTER_COMPACT : GUTTER_WIDE;
      c.width = Math.round(w * dpr.current);
      c.height = Math.round(h * dpr.current);
      const shrank = h < view.current.height;
      view.current.width = w;
      view.current.height = h;
      if (shrank) keepLaneInView(); // a shorter canvas (the phone Edit sheet opening) must not push the selected clip's lane out of sight
      // Setting width / height clears the bitmap: repaint in the SAME frame (a ResizeObserver callback runs before the paint), or a splitter drag flashes black (UX r15 CUST-2).
      cancelAnimationFrame(raf.current);
      draw();
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(c);
    window.addEventListener("resize", fit); // devicePixelRatio changes (browser zoom, moving between screens) fire resize
    return () => { ro.disconnect(); window.removeEventListener("resize", fit); cancelAnimationFrame(raf.current); raf.current = 0; cancelAnimationFrame(phRaf.current); phRaf.current = 0; };
  }, [draw]);

  useEffect(() => {
    const h: CanvasHandle = { view: view.current, invalidate, draw, stats: stats.current, el: canvas.current!, onView: handle.current?.onView, scrolled: () => { scrollFree.current = true; } };
    handle.current = h;
    onReady?.(h);
    invalidate();
  }, [onReady, invalidate, draw]);

  // Per-clip selection flags for the painter and hit-testing; rebuilt when the selection or the scene changes (never per frame).
  const sceneSeen = useRef<Scene | null>(null);
  useEffect(() => {
    if (sceneSeen.current === scene && appliedSel.current === selected) return; // the canvas itself made this change and already updated the flags
    // The same layout rebuilt mid-gesture (a thumbnail, a save): keep the drag going instead of dropping it.
    if (appliedSel.current === selected && sceneSeen.current !== null && sameLayout(sceneSeen.current, scene)) { sceneSeen.current = scene; return; }
    sceneSeen.current = scene;
    flags.current = flagsOf(scene, indicesOf(scene, selected));
    ui.current.selected = flags.current;
    appliedSel.current = selected;
    gest.current = IDLE;
    resetPreview();
    invalidate();
  }, [scene, selected, invalidate]);

  useEffect(() => gapSelection.subscribe(invalidate), [invalidate]);
  // Zoom from the slider/buttons (the zoom store): keep the playhead (or the viewport centre) steady.
  useEffect(() => zoomStore.subscribe(() => {
    const v = view.current, z = zoomStore.get();
    if (Math.abs(v.pps - z) < 1e-6) return; // the canvas itself made this change
    zoomKeeping(v, z, fr.current / live.current.fps);
    invalidate();
  }), [invalidate]);
  useEffect(() => { // a zoom set before this canvas existed (an auto-fit that ran first)
    const v = view.current, z = zoomStore.get();
    if (Math.abs(v.pps - z) >= 1e-6) { zoomKeeping(v, z, fr.current / live.current.fps); invalidate(); }
  }, [invalidate]);

  // The playhead: a live source is subscribed to (the parent does not re-render per tick); a static `frame` prop is followed too. While playing the view follows it;
  // only the playhead layer repaints unless the view scrolls. The slider's value for assistive tech is refreshed at most twice a second during playback.
  const ariaAt = useRef(0);
  const tRef = useRef(t);
  tRef.current = t;
  const setAria = useCallback((f: number, force: boolean) => {
    const c = canvas.current, now = performance.now();
    if (!c || (!force && live.current.playing && now - ariaAt.current < 500)) return;
    ariaAt.current = now;
    c.setAttribute("aria-valuenow", String(f));
    c.setAttribute("aria-valuetext", tRef.current("timeline.playheadText", { seconds: Math.round((f / live.current.fps) * 100) / 100 }));
  }, []);
  const moved = useCallback((f: number) => {
    if (fr.current === f && ariaAt.current !== 0) return;
    fr.current = f;
    const v = view.current, l = live.current;
    if (v.centre && gesture.current.fling !== 0) { cancelAnimationFrame(gesture.current.fling); gesture.current.fling = 0; } // a seek or play from elsewhere wins over a fling still coasting
    setAria(f, !l.playing);
    if (gesture.current.mode === "scrub") bubble.current = { sec: f / l.fps, text: stamp(l.scene, f * l.scene.frameTicks) };
    if (l.playing && v.centre) { invalidate(); return; } // the content scrolls under the fixed line: a full frame
    if (l.playing) {
      const px = timeToX(v, f / l.fps);
      if (px > v.width - 48 || px < gut(v)) { v.scrollX = Math.max(0, (f / l.fps) * v.pps - 96); invalidate(); return; }
      invalidatePlayhead();
    } else invalidate(); // a seek or scrub: the ruler leaves the label under the head out
  }, [invalidate, invalidatePlayhead, setAria]);
  useEffect(() => {
    if (!playhead) { moved(frameProp); return; }
    const sync = () => moved(playhead.get());
    sync();
    return playhead.subscribe(sync);
  }, [playhead, frameProp, moved]);
  useEffect(() => { invalidate(); }, [fps, playing, scene, invalidate]);

  // Wheel / trackpad pinch (non-passive so we can prevent page zoom and scroll).
  useEffect(() => {
    const c = canvas.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const v = view.current;
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? v.height : 1;
      const dx = e.deltaX * unit, dy = e.deltaY * unit;
      if (e.ctrlKey || e.metaKey) {
        const x = e.clientX - c.getBoundingClientRect().left;
        zoomAt(v, v.pps * wheelZoomFactor(dy, e.ctrlKey && !e.metaKey), x);
        zoomStore.set(v.pps, "user");
      } else {
        const vertical = !e.shiftKey && contentHeight(v, live.current.scene.trackCount) > v.height - RULER && Math.abs(dy) > Math.abs(dx);
        if (vertical) v.scrollY += dy;
        else { v.scrollX += e.shiftKey ? dy || dx : dx || dy; scrollFree.current = true; }
      }
      invalidate();
    };
    c.addEventListener("wheel", onWheel, { passive: false });
    return () => c.removeEventListener("wheel", onWheel);
  }, [invalidate]);

  // Pointers. Editing gestures (select, move, trim, marquee, tap) run through the pure state machine in interact.ts; the canvas keeps
  // panning (touch drag), momentum, pinch-zoom and ruler scrubbing. A mouse drag on empty track space is a marquee; a tap seeks and deselects.
  const ptr = useRef(new Map<number, { x: number; y: number }>());
  /** MB-08: pen / palm state. `kinds` = pointer type per live pointer; `palms` = touch pointers ignored for good (a palm or a touch beside a pen) until they lift. */
  const palm = useRef(newPalm());
  const kinds = useRef(new Map<number, string>());
  const palms = useRef(new Set<number>());
  const gesture = useRef({ mode: "none" as "none" | "scrub" | "pan" | "pinch" | "edit", onPicked: false, sx: 0, sy: 0, moved: false, vx: 0, vy: 0, lastT: 0, dist: 0, cx: 0, fling: 0, cx0: 0, t0: 0 });
  const local = (e: { clientX: number; clientY: number }) => { const r = canvas.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const seekAt = (x: number) => {
    const l = live.current;
    l.onFrame(clamp(Math.round(xToTime(view.current, x) * l.fps), 0, l.endFrame));
  };
  const stopFling = () => { cancelAnimationFrame(gesture.current.fling); gesture.current.fling = 0; };
  const ctxNow = () => ({ anchor: anchor.current, scene: live.current.scene, view: view.current, selected: live.current.selected, selFlags: flags.current, tool: live.current.tool, magnetic: magneticStore.get(), multi: multiSelectStore.get(), solo: soloTrimStore.get(), playhead: Math.round((fr.current / live.current.fps) * TICKS_PER_SECOND) });
  /** Drag from the media bin: a guide line shows where the card will land (snapped), the drop puts it there. */
  const dropAt = (e: React.DragEvent) => {
    const l = live.current;
    const x = e.clientX - canvas.current!.getBoundingClientRect().left;
    const raw = Math.max(0, xToTime(view.current, x)) * TICKS_PER_SECOND;
    const y = e.clientY - canvas.current!.getBoundingClientRect().top;
    const row = trackAtY(l.scene, view.current, y);
    const ft = TICKS_PER_SECOND / l.fps;
    // A new track: the strip at the very top of the first (picture) lane, or the empty area under the last track.
    const sc = l.scene, v = view.current;
    const bottom = laneY(v, sc.trackCount);
    const zone: "top" | "bottom" | undefined = y >= bottom && y > RULER ? "bottom" : row === 0 && v.scrollY === 0 && sc.trackKind[0] === 0 && y < RULER + NEW_TRACK_STRIP ? "top" : undefined;
    return { ...snapDrop(l.scene, raw, Math.round((fr.current / l.fps) * TICKS_PER_SECOND), (snapPx() / view.current.pps) * TICKS_PER_SECOND, ft), row: zone ? -1 : row, zone };
  };
  /** Drag-to-replace (T2-03): the clip under a bin card dragged with Alt held, else -1. */
  const replaceTarget = (e: React.DragEvent): number => {
    const r = canvas.current!.getBoundingClientRect(), v = view.current;
    const h = hitTest(live.current.scene, v, e.clientX - r.left, e.clientY - r.top, 0);
    return h.kind === "clip" && !live.current.scene.trackLocked[h.track] ? h.clip : -1;
  };
  const showHint = (text: string, e?: React.DragEvent) => {
    const el = dropHint.current;
    if (!el) return;
    el.hidden = !text;
    if (el.textContent !== text) el.textContent = text;
    if (text && e) { const r = canvas.current!.getBoundingClientRect(); el.style.left = `${Math.max(4, Math.min(e.clientX - r.left + 12, r.width - el.offsetWidth - 4))}px`; el.style.top = `${Math.max(4, e.clientY - r.top - 36)}px`; }
  };
  const onDragOver = (e: React.DragEvent) => {
    if (!onDropMedia || !e.dataTransfer.types.includes(BIN_DRAG_TYPE)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    const over = replaceTarget(e);
    if (over >= 0) {
      e.dataTransfer.dropEffect = e.altKey ? "move" : "copy";
      showHint(e.altKey ? t("timeline.drop.replace", { name: live.current.scene.name[over] ?? "" }) : t("timeline.drop.replaceHint"), e);
      if (e.altKey) { ui.current.guideSec = null; ui.current.lane = -1; ui.current.newTrack = 0; invalidate(); return; }
    } else showHint("");
    const d = dropAt(e);
    ui.current.guideSec = (e.dataTransfer.types.includes(BIN_DRAG_SOUND) ? d.delta : mainDropTick(live.current.scene, d.row, d.delta)) / TICKS_PER_SECOND;
    ui.current.lane = d.row;
    ui.current.newTrack = d.zone === "top" ? 1 : d.zone === "bottom" ? 2 : 0;
    invalidate();
  };
  const onDragLeave = () => { showHint(""); ui.current.guideSec = null; ui.current.lane = -1; ui.current.newTrack = 0; invalidate(); };
  const onDrop = (e: React.DragEvent) => {
    const id = e.dataTransfer.getData(BIN_DRAG_TYPE);
    if (!onDropMedia || !id) return;
    e.preventDefault();
    e.stopPropagation();
    showHint("");
    const over = e.altKey ? replaceTarget(e) : -1;
    if (over >= 0) { ui.current.guideSec = null; ui.current.lane = -1; ui.current.newTrack = 0; invalidate(); live.current.onCommand?.({ c: "replace", media: id, clip: live.current.scene.id[over]! }); return; }
    const d = dropAt(e);
    ui.current.guideSec = null; ui.current.lane = -1; ui.current.newTrack = 0; invalidate();
    onDropMedia(id, Math.round(d.delta), d.row >= 0 ? live.current.scene.trackId[d.row] : undefined, d.zone);
  };
  const hold = useRef(0);
  const stopHold = () => { clearTimeout(hold.current); hold.current = 0; };
  const pev = (e: React.PointerEvent, p: { x: number; y: number }): PEvent => ({ x: p.x, y: p.y, kind: e.pointerType === "touch" ? "touch" : e.pointerType === "pen" ? "pen" : "mouse", shift: e.shiftKey, additive: e.ctrlKey || e.metaKey, alt: e.altKey });

  const setSelection = (next: ReadonlySet<string>) => {
    const l = live.current;
    if (next.size > 0) gapSelection.set(null); // one kind of selection at a time
    l.selected = next;
    appliedSel.current = next;
    flags.current = flagsOf(l.scene, indicesOf(l.scene, next));
    ui.current.selected = flags.current;
    l.onSelect?.(next);
  };
  /** B-03: a Mute / Solo button (keyboard, screen reader) flips the switch like a click on the painted one. */
  const toggleSwitch = useCallback((t: number, part: Toggle) => {
    const l = live.current, r = toggleTrack(l.scene, t, part);
    if (r.ops.length === 0) l.onNotice?.(r.say); else l.onEdit?.(r.ops, r.say);
  }, []);
  /** M5P-56: the "+ Video" / "+ Audio" button from the keyboard, the same command as a click on the painted one. */
  const addTrack = useCallback((kind: "video" | "audio") => { live.current.onCommand?.({ c: "addTrack", kind }); }, []);
  /** A focused Mute / Solo button brings its lane into view (the lanes scroll inside the canvas, not the page). */
  const focusRow = useCallback((t: number) => {
    const v = view.current, y = laneTop(v, t) - v.scrollY, h = laneH(v, t), room = v.height - RULER;
    if (y < 0) v.scrollY += y;
    else if (y + h > room) v.scrollY += y + h - room;
    invalidate();
  }, [invalidate]);
  /** The header of row `t` in viewport pixels (menu anchor). */
  const headerRect = (t: number) => {
    const r = canvas.current!.getBoundingClientRect(), v = view.current;
    return new DOMRect(r.left, r.top + laneY(v, t), gut(v), laneH(v, t));
  };
  /** The flag of marker `id` in viewport pixels (menu anchor). */
  const markerRect = (id: string) => {
    const r = canvas.current!.getBoundingClientRect(), v = view.current, m = live.current.scene.markers.find((x) => x.id === id);
    return new DOMRect(r.left + (m ? timeToX(v, m.sec) : gut(v)) - 12, r.top, 24, RULER);
  };
  const anchor = useRef<string | null>(null);
  const applyFx = (fx: Effects) => {
    const l = live.current;
    if (fx.select) { setSelection(applySelect(l.selected, fx.select, l.scene)); if (!fx.select.keepAnchor && fx.select.ids.length > 0) anchor.current = fx.select.ids[0]!; } // the range select (Shift+click) starts from the last plainly clicked clip
    if (fx.seek !== undefined) l.onFrame(clamp(Math.round(fx.seek * l.fps), 0, l.endFrame));
    if (fx.menu !== undefined) l.onTrackMenu?.(fx.menu, headerRect(fx.menu));
    if (fx.markerMenu !== undefined) l.onMarkerMenu?.(fx.markerMenu, markerRect(fx.markerMenu));
    if (fx.transition !== undefined) { // Audit 3 (O19): a cut's transition button picks the clip after the cut and opens the Transition tab
      const id = l.scene.id[fx.transition];
      if (id) {
        setSelection(new Set([id]));
        // M4 sim 8 ("clicking the bow-tie leaves the playhead at 0:00"): the playhead goes to the cut, half way through its transition when it has
        // one, so the preview shows what is being picked. The search is not focused: Space still plays (the picker's cards take the keys).
        const i = fx.transition, k = l.fps / TICKS_PER_SECOND, s0 = l.scene.tStart[i]!;
        const first = Math.ceil(s0 * k - 1e-9), last = Math.max(first, Math.ceil((s0 + l.scene.tDur[i]!) * k - 1e-9) - 1);
        l.onFrame(clamp(Math.min(last, Math.max(first, Math.round((s0 + (l.scene.transition[i]! * TICKS_PER_SECOND) / 2) * k))), 0, l.endFrame));
        requestAnimationFrame(() => window.dispatchEvent(new CustomEvent(COMMAND_EVENT, { detail: { c: "effects", tab: "transition", open: true, focus: false } })));
      }
    }
    if (fx.addTrack) l.onCommand?.({ c: "addTrack", kind: fx.addTrack });
    if (fx.ops) l.onEdit?.(fx.ops, fx.say ?? { key: "timeline.say.edited" });
    else if (fx.say) { l.onAnnounce?.(fx.say); if (fx.visible) l.onNotice?.(fx.say); }
    if (fx.gapHint) l.onGapHint?.(fx.gapHint, fx.gapTicks ?? 0);
  };
  const snapped = useRef<number | null>(null);
  /** Commit cue: an edit landed at `sec`; the overlay record is painted for CUE_MS (one rAF-driven redraw per frame, then it stops). */
  useEffect(() => onCue((c) => {
    const q = ui.current.cue;
    q.sec = c.sec; q.kind = c.kind; q.t0 = performance.now();
    if (canvas.current) canvas.current.dataset.cue = c.kind; // test hook: a cue is showing
    const step = () => {
      if (performance.now() - q.t0 >= CUE_MS) { q.t0 = -1; if (canvas.current) delete canvas.current.dataset.cue; invalidate(); return; }
      invalidate();
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }), [invalidate]);
  /** Mirrors the gesture into the painter's overlay. */
  const syncPreview = (g: Gesture) => {
    const o = ui.current;
    let trimTo: number | null = null;
    if (g.k !== "move") snapped.current = null;
    if (g.k !== "reorder") reorderAt.current = -1;
    o.ghosts = null; o.ghostTracks = null; o.ghostLabel = null; o.lane = -1; o.trimClip = -1; o.trimRight = -1; o.marquee = null; o.guideSec = null; o.trackDrag = null; o.reorder = null; o.markerDrag = g.k === "marker" && g.moved ? { id: g.id, sec: g.value / TICKS_PER_SECOND } : null;
    markPreview(flags.current, g);
    const au = o.audio; // a volume line / fade handle drag: the painter shows the dragged values
    if (g.k === "audio" && g.moved) { au.clip = g.clip; au.part = g.part === "vol" ? 1 : g.part === "in" ? 2 : 3; au.volume = g.to.volume; au.fadeIn = g.to.fadeIn; au.fadeOut = g.to.fadeOut; } else { au.clip = -1; au.part = 0; }
    if (g.k === "trim") { // a linked partner (the clip's sound or picture) is trimmed by the same amount on release, so it previews with it (customer r15: the sound only jumped on release)
      const sc = live.current.scene, L = sc.link[g.clip];
      if (L) for (let i = 0; i < flags.current.length; i++) if (i !== g.clip && sc.link[i] === L) flags.current[i] = 2;
    }
    if (g.k === "press" && g.lifted && g.tapClip >= 0) { o.ghosts = [g.tapClip]; o.ghostDSec = 0; } // a long press on touch lifts the clip: the same ghost a drag shows, so the pick-up is visible without a buzz
    else if (g.k === "move") {
      o.ghosts = g.sel; o.ghostDSec = g.delta / TICKS_PER_SECOND; o.ghostTracks = g.to; o.lane = g.mv ? g.track : -1;
      o.guideSec = g.guide != null ? g.guide / TICKS_PER_SECOND : null;
      if (g.guide != null && g.guide !== snapped.current) haptic(); // a snap engaging under the finger (one tick per new snap point)
      snapped.current = g.guide ?? null;
    } else if (g.k === "trim") {
      o.trimClip = g.clip; o.trimEnd = g.edge === "end"; o.trimSec = g.value / TICKS_PER_SECOND;
      o.guideSec = g.guide != null ? g.guide / TICKS_PER_SECOND : null; // EP-3: the line it snapped to (playhead, an edge, the video's end)
      if (g.guide != null && g.guide !== snapped.current) haptic();
      snapped.current = g.guide ?? null;
      const sc = live.current.scene;
      if (sc.trackKind[sc.clipTrack[g.clip]!] === 0) trimTo = trimEdgeFrame(g.edge === "end" ? "end" : "start", o.trimSec, sc.start[g.clip]!, sc.end[g.clip]!, live.current.fps); // the picture under the dragged edge (DESK-15, PHONE-8)
    } else if (g.k === "tool") {
      const sc = live.current.scene, i = g.clip, d = g.delta / TICKS_PER_SECOND;
      const pic = (j: number) => sc.trackKind[sc.clipTrack[j]!] === 0; // only pictures drive the preview frame
      if (g.tool === "ripple") {
        o.trimClip = i; o.trimEnd = g.edge === "end"; o.trimSec = (g.edge === "end" ? sc.end[i]! : sc.start[i]!) + d;
        if (pic(i) && g.edge) trimTo = trimEdgeFrame(g.edge, o.trimSec, sc.start[i]!, sc.end[i]!, live.current.fps); // T2-06: like a plain trim, the picture under the moving edge
      }
      else if (g.tool === "roll") {
        const [l, r] = g.cuts.find((x) => x[0] === g.clip) ?? g.cuts[0]!;
        o.guideSec = sc.start[r]! + d;
        if (pic(r) || pic(l)) trimTo = trimEdgeFrame("start", o.guideSec, sc.start[l]!, sc.end[r]!, live.current.fps); // the picture at the new cut (the first frame after it)
        if (g.seam) { o.trimClip = l; o.trimEnd = true; o.trimSec = o.guideSec; o.trimRight = r; } // the two-sided ghost of a seam drag (#105)
      }
      else { o.ghosts = [i]; o.ghostDSec = g.tool === "slide" ? d : 0; o.ghostLabel = t(g.tool === "slide" ? "timeline.tool.slideLabel" : "timeline.tool.slipLabel", { amount: `${d < 0 ? "−" : "+"}${Math.abs(d).toFixed(2)}` }); }
    } else if (g.k === "reorder") {
      const sc = live.current.scene, main = sc.clipTrack[g.lead]!, first = sc.trackFirst[main]!;
      o.reorder = { track: main, clips: Array.from({ length: g.count }, (_, k) => first + k), from: g.from, to: g.to, x: g.x, off: g.off ?? 0 };
      if (g.to !== reorderAt.current) haptic(); // the slot under the finger changed: one tick
      reorderAt.current = g.to;
    } else if (g.k === "marquee") o.marquee = { x0: g.x0, y0: g.y0, x1: g.x1, y1: g.y1 };
    else if (g.k === "tdrag") o.trackDrag = { from: g.from, to: g.to, y: g.y };
    // The time bubble (T-06): where a carried clip's start or a trimmed edge will land, or the playhead while scrubbing the ruler.
    const fps = live.current.fps;
    let sec = -1;
    if (g.k === "move" && g.sel.length > 0) sec = live.current.scene.start[g.sel[0]!]! + g.delta / TICKS_PER_SECOND;
    else if (g.k === "trim") sec = g.value / TICKS_PER_SECOND;
    else if (g.k === "scrub") sec = fr.current / fps;
    // EP-4: a trim reads as what a person is doing to the clip: its new length and how much came off or went on ("6.0 s · −2.0 s"), not a frame timecode.
    const tsc = live.current.scene;
    const trimText = g.k === "trim" ? trimBubbleText(g.edge === "end" ? sec - tsc.start[g.clip]! : tsc.end[g.clip]! - sec, (g.value - g.orig) / TICKS_PER_SECOND * (g.edge === "end" ? 1 : -1), fps) : null;
    bubble.current = sec >= 0 ? { sec, text: trimText !== null ? (g.k === "trim" && g.stop ? `${trimText} · ${t("timeline.trim.noFootage")}` : trimText) : stampSec(tsc, sec) } : null; // M5P-33: a trim held by the end of the footage says so
    // FD-2: while playing, the preview keeps playing (a trim drag no longer stops playback): showing the edge's frame would mean seeking, which pauses.
    // The edge's time is still in the bubble, and the trim lands without a stop (PV-06). Paused, the preview shows the frame under the edge as before.
    const shown = live.current.playing ? null : trimTo;
    trimPreview.set(shown);
    if (canvas.current) canvas.current.dataset.trimFrame = shown === null ? "" : String(shown); // test hook: the frame the preview shows for a trim
    o.press.clip = g.k === "press" && g.tapClip >= 0 && !g.lifted ? g.tapClip : -1; // press feedback (r16 PHONE-10): the clip under the finger lights up at once
    setCursor(cursorFor(g));
    invalidate();
  };
  useEffect(() => () => trimPreview.set(null), []);
  const setCursor = (c: string) => { const el = canvas.current; if (el && el.style.cursor !== c) el.style.cursor = c; };
  const run = (r: { g: Gesture; fx: Effects }) => { gest.current = r.g; syncPreview(r.g); applyFx(r.fx); };

  // Edge auto-scroll: while an edit gesture is held near an edge of the canvas the view scrolls (and the drag follows), faster the closer to the edge.
  const lastEv = useRef<PEvent | null>(null);
  const edgeRaf = useRef(0);
  const edgeStep = (prev: number) => (now: number) => {
    edgeRaf.current = 0;
    const ev = lastEv.current, v = view.current;
    if (!ev || gesture.current.mode !== "edit" || !scrollsAtEdge(gest.current)) return;
    const dt = Math.min(64, now - prev) / 1000;
    const g0 = gesture.current, sx = edgeSpeedFrom(ev.x, g0.sx, gut(v), v.width), sy = edgeSpeedFrom(ev.y, g0.sy, RULER, v.height);
    if (sx !== 0 || sy !== 0) {
      if (gest.current.k === "reorder") { // FU-1: the collapsed strip scrolls under the finger, the timeline behind it stays
        const g1 = scrollStrip(gest.current, sx * dt, v);
        if (g1 !== gest.current && (g1 as { off?: number }).off !== (gest.current as { off?: number }).off) { gest.current = g1; run(pointerMove(ctxNow(), gest.current, ev)); invalidate(); }
        edgeRaf.current = requestAnimationFrame(edgeStep(now));
        return;
      }
      const [x0, y0] = [v.scrollX, v.scrollY];
      v.scrollX += sx * dt; v.scrollY += sy * dt;
      clampScroll(v, lengthSec(), live.current.scene.trackCount);
      const [dx, dy] = [v.scrollX - x0, v.scrollY - y0];
      if (dx !== 0 || dy !== 0) {
        gest.current = scrolled(gest.current, dx, dy);
        run(pointerMove(ctxNow(), gest.current, ev));
        invalidate();
      }
    }
    if (sx !== 0 || sy !== 0) edgeRaf.current = requestAnimationFrame(edgeStep(now));
  };
  const kickEdge = (ev: PEvent) => {
    lastEv.current = ev;
    const g0 = gesture.current;
    if (!edgeRaf.current && scrollsAtEdge(gest.current) && (edgeSpeedFrom(ev.x, g0.sx, gut(view.current), view.current.width) !== 0 || edgeSpeedFrom(ev.y, g0.sy, RULER, view.current.height) !== 0))
      edgeRaf.current = requestAnimationFrame(edgeStep(performance.now()));
  };

  const onDown = (e: React.PointerEvent) => {
    if (e.pointerType === "mouse" && e.button !== 0) return; // a right click opens the track menu (contextmenu), it does not press
    // MB-08: a pen is a precise pointer and the hand holding it rests on the glass. A touch while the pen is down or was near (500 ms), or with a palm-sized contact, does nothing.
    if (e.pointerType === "pen") {
      notePen(palm.current, e.timeStamp, 1);
      ui.current.hover.clip = -1;
      for (const [id, k] of kinds.current) if (k === "touch" && ptr.current.delete(id)) { // a finger already down when the pen lands was the palm: drop it, cancel what it started
        palms.current.add(id); stopHold(); gest.current = IDLE; syncPreview(IDLE); gesture.current.mode = "none";
      }
    } else if (isPalm(palm.current, e.nativeEvent, e.timeStamp)) { palms.current.add(e.pointerId); return; }
    kinds.current.set(e.pointerId, e.pointerType);
    stopFling(); flushPan();
    detent.current.set = Number.NaN; // a new drag starts from the scroll on screen, not from where the last finger left off
    const c = canvas.current!;
    try { c.setPointerCapture(e.pointerId); } catch { /* synthetic or already-ended pointer: keep working without capture */ }
    const p = local(e);
    ptr.current.set(e.pointerId, p);
    const g = gesture.current;
    if (e.pointerType === "touch" && ptr.current.size === 1) { // B0-5: the off-screen-edge button of the selected clip: a tap brings that edge in reach, one thumb, no pinching
      const cue = cueAt(trimCues(live.current.scene, view.current, flags.current), view.current, p.x, p.y);
      if (cue) { view.current.scrollX = cueScroll(view.current, cue); scrollFree.current = true; g.mode = "none"; haptic(); invalidate(); return; }
    }
    const lane = trackAtY(live.current.scene, view.current, p.y);
    if (lane >= 0) live.current.onLane?.(live.current.scene.trackId[lane]!);
    if (ptr.current.size === 2) {
      const [a, b] = [...ptr.current.values()] as [{ x: number; y: number }, { x: number; y: number }];
      gest.current = IDLE; syncPreview(IDLE); // a second finger cancels any edit in progress
      g.mode = "pinch"; g.dist = Math.hypot(a.x - b.x, a.y - b.y) || 1; g.cx = (a.x + b.x) / 2; g.cx0 = g.cx; g.t0 = centreTime(view.current); return;
    }
    g.sx = p.x; g.sy = p.y; g.moved = false; g.vx = 0; g.vy = 0; g.lastT = e.timeStamp;
    const r = pointerDown(ctxNow(), pev(e, p));
    // Audit 2 (L11): a finger dragging a clip that is already picked scrolls (EP-1: touch never edits by accident); say once how to move it.
    // Audit 7 (Avi A2: "I never would have found that you must press and hold the clip to move it"): the one-time hint comes on the first drag that
    // started on any clip and scrolled instead (it waited for a selected clip, which a first-timer dragging a clip never had).
    g.onPicked = e.pointerType === "touch" && r.g.k === "press" && r.g.then === "pan" && r.g.tapClip >= 0;
    if (view.current.centre && r.g.k === "scrub") { g.mode = "pan"; c.dataset.pointer = ""; c.focus({ preventScroll: true }); return; } // centre mode: dragging the ruler scrolls (scrubs) like the lanes; a tap does not jump
    g.mode = r.g.k === "scrub" ? "scrub" : r.g.k === "pan" ? "pan" : r.g.k === "idle" ? "none" : "edit";
    run(r);
    stopHold();
    // M2.1-UX-34 (i): press and hold on the black of a gap on the main track opens its menu (Close gap).
    const lp0 = local(e), onGap = e.pointerType === "touch" && ptr.current.size <= 1 && gapUnder(lp0.x, lp0.y) !== null, cx = e.clientX, cy = e.clientY;
    const gapHeld = () => { if (gapMenuAt(lp0.x, lp0.y, cx, cy)) { gesture.current.mode = "none"; gest.current = IDLE; syncPreview(IDLE); haptic(); } };
    if (e.pointerType === "touch" && ((r.g.k === "press" && r.g.then === "pan") || r.g.k === "hdr")) {
      // Press and hold on a clip picks it up (a short buzz where the device has one); dragging then moves it instead of panning.
      hold.current = window.setTimeout(() => {
        hold.current = 0;
        const lp = longPress(ctxNow(), gest.current);
        if (lp) { run(lp); haptic(); try { localStorage.setItem(HOLD_HINT_KEY, "1"); } catch { /* private mode */ } } else if (onGap) gapHeld();
      }, PICKUP_MS);
    } else if (onGap) hold.current = window.setTimeout(() => { hold.current = 0; gapHeld(); }, PICKUP_MS);
    c.dataset.pointer = ""; // focus by pointer: no focus frame (keyboard focus shows it, see .tl-canvas:focus-visible)
    c.focus({ preventScroll: true });
  };
  /** The picture gap under canvas point (x, y) on the main track, or null (M2.1-UX-34 i). */
  const gapUnder = (x: number, y: number) => {
    const sc = live.current.scene, v = view.current, main = mainTrack(sc);
    return main >= 0 && x >= gut(v) && y >= RULER && trackAtY(sc, v, y) === main ? gapAt(sc, xToTime(v, x)) : null;
  };
  /** Selects the gap under (x, y), when there is one, and opens its menu at the viewport point (cx, cy). */
  const gapMenuAt = (x: number, y: number, cx: number, cy: number): boolean => {
    const gap = gapUnder(x, y);
    if (!gap || !live.current.onGapMenu) return false;
    if (live.current.selected.size > 0) setSelection(new Set());
    gapSelection.set(gap);
    live.current.onGapMenu(new DOMRect(cx, cy, 1, 1));
    return true;
  };
  const onMove = (e: React.PointerEvent) => {
    if (e.pointerType === "pen") notePen(palm.current, e.timeStamp); // hovering or drawing: the palm rests near
    if (palms.current.has(e.pointerId)) return;
    if (!ptr.current.has(e.pointerId)) {
      if (e.pointerType === "pen") { // MB-08: hover feedback where the pen reports hover: the clip edge it would grab lights up
        const p = local(e), h = handleAt(live.current.scene, view.current, flags.current, p.x, p.y, false, true), o = ui.current.hover;
        const clip = h && p.x >= gut(view.current) ? h.clip : -1, end = h?.edge === "end";
        if (o.clip !== clip || (clip >= 0 && o.end !== end)) { o.clip = clip; o.end = end; invalidate(); }
        return;
      }
      if (e.pointerType === "mouse") { // hover: show the resize cursor over any clip edge (a trim handle)
        const p = local(e);
        const sc = live.current.scene, v = view.current;
        const t = trackAtY(sc, v, p.y);
        const part = t >= 0 && p.x < gut(v) ? headerPart(v, p.x, p.y - RULER + v.scrollY - laneTop(v, t), sc.trackKind[t]!, laneH(v, t)) : null;
        const ah = !part && t >= 0 ? audioHit(sc, v, flags.current, p.x, p.y, false) : null; // the volume line and fade handles of a selected sound
        if (ah && !(ah.part === "vol" && handleAt(sc, v, flags.current, p.x, p.y, false, true))) { setCursor(ah.part === "vol" ? "ns-resize" : "ew-resize"); return; } // r17 C-2: the edge zone wins over the line
        // Audit 4 (M6: "a 16 px square with no word on it"): over a cut's transition button the tooltip says what a click does.
        const jn = !part && live.current.tool === "select" ? joinAt(sc, v, flags.current, p.x, p.y, false) : -1;
        const tip = jn < 0 ? "" : say(sc.transition[jn]! > 0 ? "timeline.join.change" : "timeline.join.add");
        if (canvas.current && canvas.current.title !== tip) canvas.current.title = tip;
        const body = !part && t >= 0 && p.x >= gut(v) && !handleAt(sc, v, flags.current, p.x, p.y, false, true) && hitTest(sc, v, p.x, p.y, 0).kind === "clip";
        setCursor(part ? (part === "name" ? "grab" : "pointer") : p.y < RULER && p.x >= gut(v) ? "pointer" : handleAt(sc, v, flags.current, p.x, p.y, false, true) ? (live.current.tool !== "select" ? toolCursor(live.current.tool) : "ew-resize") : live.current.tool !== "select" ? (hitTest(sc, v, p.x, p.y, 0).kind === "clip" ? toolCursor(live.current.tool) : "crosshair") : body ? "grab" : "");
      }
      return;
    }
    const prev = ptr.current.get(e.pointerId)!;
    const p = local(e);
    ptr.current.set(e.pointerId, p);
    const g = gesture.current, v = view.current;
    if (hold.current && Math.hypot(p.x - g.sx, p.y - g.sy) > TAP_SLOP) stopHold();
    if (g.mode === "pinch" && ptr.current.size === 2) {
      const [a, b] = [...ptr.current.values()] as [{ x: number; y: number }, { x: number; y: number }];
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const cx = (a.x + b.x) / 2;
      if (v.centre) { // centre mode: the zoom is anchored on the playhead, not between the fingers; sliding both fingers still scrolls (scrubs) the content.
        // Measured from where the pinch began (time and finger midpoint), so the per-finger events' jitter cancels exactly instead of piling up at changing zooms.
        zoomCentre(v, v.pps * (d / g.dist));
        v.scrollX = centreScroll(v, g.t0 - (cx - g.cx0) / v.pps);
        if (cx !== g.cx0) scrollFree.current = true;
      }
      else {
        v.scrollX -= cx - g.cx; // two-finger pan: the content follows the centre of the fingers, then the zoom is taken around it
        zoomAt(v, v.pps * (d / g.dist), cx);
      }
      g.dist = d; g.cx = cx;
      zoomStore.set(v.pps, "user");
      invalidate();
    } else if (g.mode === "pan") {
      if (Math.hypot(p.x - g.sx, p.y - g.sy) > TAP_SLOP) g.moved = true;
      // The events the browser folded into this one (touch can report faster than frames): each feeds the velocity, the position is the last of them; the scroll itself is applied once per frame.
      const co = e.nativeEvent.getCoalescedEvents?.();
      const sub = co && co.length > 1 ? co : [e.nativeEvent];
      const r = canvas.current!.getBoundingClientRect();
      let ax = prev.x, ay = prev.y, at = g.lastT;
      for (const s of sub) {
        const sx = s.clientX - r.left, sy = s.clientY - r.top, dt = Math.max(1, s.timeStamp - at);
        g.vx = 0.8 * g.vx + 0.2 * (-(sx - ax) / dt); g.vy = 0.8 * g.vy + 0.2 * (-(sy - ay) / dt);
        ax = sx; ay = sy; at = s.timeStamp;
      }
      panPend.current.dx -= p.x - prev.x; panPend.current.dy -= p.y - prev.y;
      g.lastT = e.timeStamp;
      invalidate();
    } else if (g.mode === "scrub") seekAt(p.x);
    else if (g.mode === "edit") {
      const pe = pev(e, p);
      const r = pointerMove(ctxNow(), gest.current, pe);
      run(r);
      kickEdge(pe);
      if (r.g.k === "pan") {
        g.mode = "pan"; g.moved = true; g.vx = 0; g.vy = 0; g.lastT = e.timeStamp; if (g.onPicked) holdHint();
        // Audit 3 (O3: "it swallows the first 10 px"): the travel before the drag became a pan is applied too, so the content stays under the finger 1:1.
        panPend.current.dx -= p.x - g.sx; panPend.current.dy -= p.y - g.sy;
        invalidate();
      }
    }
  };
  /** Once ever (L11): "Hold a clip, then drag to move it", the first time a picked clip is dragged and the timeline scrolls instead. */
  const holdHint = () => {
    try { if (localStorage.getItem(HOLD_HINT_KEY) === "1") return; localStorage.setItem(HOLD_HINT_KEY, "1"); } catch { return; }
    postNotice({ key: "hold-hint", text: t("timeline.holdHint"), ms: 4000, testid: "hold-hint" });
  };
  const onUp = (e: React.PointerEvent) => {
    if (e.pointerType === "pen") notePen(palm.current, e.timeStamp, -1);
    kinds.current.delete(e.pointerId);
    if (palms.current.delete(e.pointerId)) return;
    stopHold();
    const g = gesture.current;
    flushPan();
    ptr.current.delete(e.pointerId);
    if (g.mode === "scrub") { bubble.current = null; setCursor(""); invalidatePlayhead(); }
    if (g.mode === "edit" && ptr.current.size === 0) {
      const was = gest.current;
      const r = pointerUp(ctxNow(), was, pev(e, local(e)));
      gest.current = IDLE; syncPreview(IDLE);
      const sc = live.current.scene, main = mainTrack(sc), p = local(e);
      const gap = was.k === "press" && was.tapClip < 0 && r.fx.seek !== undefined && main >= 0 && trackAtY(sc, view.current, p.y) === main ? gapAt(sc, xToTime(view.current, p.x)) : null;
      applyFx(view.current.centre && was.k === "press" && r.fx.seek !== undefined ? { ...r.fx, seek: undefined } : r.fx); // centre mode: a tap on empty space deselects, it does not jump the timeline
      // M5A-26: on touch the dashed "Tap here to add media" zone is a button: a tap on it opens the file picker.
      if (e.pointerType === "touch" && was.k === "press" && was.tapClip < 0 && inZone(stats.current.dropZone, p.x, p.y)) window.dispatchEvent(new CustomEvent(COMMAND_EVENT, { detail: { c: "import" } }));
      gapSelection.set(gap); // a tap on the hatched black of the main track picks that gap (T2-06); any other tap on empty space lets it go
    } else if (g.mode === "pan" && ptr.current.size === 0) {
      // A finger that stopped before it lifted (no move for 50 ms) does not fling: its velocity is stale, and with the centred playhead a fling would scrub past the frame it chose.
      // Audit 3 (O3: "it overshoots"): only a flick coasts (FLING_MIN px/ms); a slow drag to a moment stops where the finger lifts.
      if (g.moved && e.timeStamp - g.lastT < FLING_STALE_MS && Math.hypot(g.vx, g.vy) > FLING_MIN) {
        let last = performance.now();
        const v0 = view.current;
        if (v0.centre && Math.abs(g.vx) > Math.abs(g.vy)) {
          // M5A-18: with the centred playhead a sideways fling eases onto its rest point (gentler than before, and onto a cut when it ends near one).
          const sc = live.current.scene, cuts: number[] = [];
          for (let i = 0; i < sc.clipCount; i++) cuts.push(sc.start[i]!, sc.end[i]!);
          const rest = flingRest(v0.scrollX, g.vx, v0.pps, centreX(v0) - gut(v0), cuts);
          g.vy = 0;
          const ease = (now: number) => {
            const dt = now - last; last = now;
            const v = view.current, d = rest.x - v.scrollX, k = 1 - Math.exp(-dt / (FLING_TAU_MS / 1.6));
            const done = Math.abs(d) < 0.5;
            v.scrollX = done ? rest.x : v.scrollX + d * k;
            scrollFree.current = true; // the frame after the last step still takes the playhead from the line
            invalidate();
            g.fling = done ? 0 : requestAnimationFrame(ease);
            if (done && rest.cut) haptic();
          };
          g.fling = requestAnimationFrame(ease);
          return finishUp();
        }
        const step = (now: number) => {
          const dt = now - last; last = now;
          g.vx = decayVelocity(g.vx, dt); g.vy = decayVelocity(g.vy, dt);
          view.current.scrollX += g.vx * dt; view.current.scrollY += g.vy * dt;
          invalidate();
          g.fling = Math.hypot(g.vx, g.vy) > 0.02 ? requestAnimationFrame(step) : 0;
        };
        g.fling = requestAnimationFrame(step);
      }
    }
    finishUp();
  };
  const finishUp = () => {
    const g = gesture.current;
    if (ptr.current.size < 2 && g.mode === "pinch") g.mode = "none";
    if (ptr.current.size === 0) g.mode = "none";
  };
  const onCancel = (e: React.PointerEvent) => {
    if (e.pointerType === "pen") notePen(palm.current, e.timeStamp, -1);
    kinds.current.delete(e.pointerId);
    if (palms.current.delete(e.pointerId)) return;
    stopHold(); flushPan();
    ptr.current.delete(e.pointerId);
    if (gesture.current.mode === "scrub") { bubble.current = null; setCursor(""); invalidatePlayhead(); }
    gest.current = IDLE; syncPreview(IDLE);
    if (ptr.current.size === 0) gesture.current.mode = "none";
  };

  /** Moves the selection to clip `j` and scrolls it into view. */
  const selectClip = (j: number) => {
    const l = live.current, v = view.current;
    setSelection(new Set([l.scene.id[j]!]));
    const x0 = timeToX(v, l.scene.start[j]!), x1 = timeToX(v, l.scene.end[j]!);
    if (x0 < gut(v)) v.scrollX += x0 - gut(v) - 24;
    else if (x1 > v.width) v.scrollX += Math.min(x1 - v.width + 24, x0 - gut(v) - 24);
    const tj = l.scene.clipTrack[j]!, y = laneY(v, tj), h = laneH(v, tj);
    if (y < RULER) v.scrollY += y - RULER; else if (y + h > v.height) v.scrollY += y + h - v.height;
    l.onAnnounce?.(describeClip(l.scene, j));
    invalidate();
  };

  /** Runs a command: the ones that need the view or the selection here, the rest handed to the timeline. Used by the keys and by the command palette. */
  const exec = (cmd: Command) => {
    const l = live.current, v = view.current;
    {
      const sel = indicesOf(l.scene, l.selected);
      switch (cmd.c) {
        case "clear": if (l.tool !== "select") { l.onCommand?.({ c: "tool", tool: "select" }); break; } if (l.selected.size) { setSelection(new Set()); l.onAnnounce?.({ key: "timeline.say.cleared" }); } break;
        case "selectAll": setSelection(new Set(l.scene.id)); l.onAnnounce?.({ key: "timeline.say.selectedCount", values: { count: l.scene.clipCount } }); break;
        case "focus": canvas.current?.focus(); break;
        case "markerEdit": {
          const m = l.scene.markers.find((x) => x.ticks === Math.round((fr.current / l.fps) * TICKS_PER_SECOND));
          if (m) l.onMarkerMenu?.(m.id, markerRect(m.id)); else l.onNotice?.({ key: "timeline.say.marker.none" });
          break;
        }
        case "playhead": l.onFrame(clamp(fr.current + cmd.frames, 0, l.endFrame)); break;
        case "pick": {
          const sec = fr.current / l.fps;
          for (let t = 0; t < l.scene.trackCount; t++) {
            const j = nearestClip(l.scene, t, sec);
            if (j >= 0) { selectClip(j); break; }
          }
          break;
        }
        case "go": {
          if (sel.length === 0) break;
          const j = neighbour(l.scene, cmd.dir === "left" || cmd.dir === "up" ? sel[0]! : sel[sel.length - 1]!, cmd.dir);
          selectClip(j);
          break;
        }
        case "jump": {
          const at = jumpTarget(l.scene, Math.round((fr.current / l.fps) * TICKS_PER_SECOND), cmd.to);
          if (at === null) { const m = { key: cmd.to.endsWith("Cut") ? "timeline.say.jump.noCut" : "timeline.say.jump.noMarker" }; l.onAnnounce?.(m); l.onNotice?.(m); break; }
          l.onFrame(clamp(Math.round((at / TICKS_PER_SECOND) * l.fps), 0, l.endFrame));
          break;
        }
        case "step": {
          const to = cmd.to === "start" ? 0 : cmd.to === "end" ? l.endFrame : fr.current + (cmd.frames ?? 0) + (cmd.seconds ?? 0) * l.fps;
          l.onFrame(clamp(to, 0, l.endFrame));
          break;
        }
        case "zoom": {
          if (cmd.how === "selection") {
            if (sel.length === 0) { l.onNotice?.({ key: "timeline.say.zoomNoSelection" }); break; }
            let a = Infinity, b = 0;
            for (const j of sel) { a = Math.min(a, l.scene.start[j]!); b = Math.max(b, l.scene.end[j]!); }
            const nv = viewForRange(v, a, b);
            if (nv) { v.pps = nv.pps; v.scrollX = nv.scrollX; zoomStore.set(v.pps, "user"); invalidate(); l.onAnnounce?.({ key: "timeline.say.zoomedSelection" }); }
            break;
          }
          zoomStore.set(cmd.how === "fit" ? fitPps(v, v.centre ? fitSeconds(l.scene, lengthSec()) : lengthSec()) : clampPps(cmd.how === "in" ? v.pps * 1.25 : v.pps / 1.25), cmd.how === "fit" ? "fit" : "user");
          break;
        }
        case "scroll": {
          const page = (v.width - gut(v)) * 0.8;
          if (cmd.how === "pageRight" || cmd.how === "pageLeft") { v.scrollX += cmd.how === "pageRight" ? page : -page; scrollFree.current = true; }
          else v.scrollY += cmd.how === "down" ? LANE : -LANE;
          invalidate();
          break;
        }
        default: l.onCommand?.(cmd);
      }
    }
  };
  const onKey = (e: KeyboardEvent) => {
    const cmd = canvasCommand(e, live.current.selected.size > 0);
    if (cmd) { e.preventDefault(); exec(cmd); }
  };
  const execRef = useRef(exec);
  execRef.current = exec;
  // The editor keys work wherever focus is (UX r15 DESK-4), not only with the canvas focused: a click on the preview, the bin or empty space must not turn + - 0 Ctrl+A Enter Esc [ ] and the
  // arrows into silent keys. Controls that own a key (text fields, sliders, menus, dialogs, tabs, a button's Enter) keep it. 
  useEffect(() => {
    const on = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented || e.target === canvas.current || isModifierKey(e.key)) return;
      const el = e.target instanceof Element ? e.target : null;
      if (el && el.closest("input:not([type=range]), select, textarea, [contenteditable=true], [role=slider], input[type=range], [role=menu], [role=menuitem], [role=listbox], [role=option], [role=tab], [role=dialog], [role=spinbutton], dialog, a, summary")) return;
      if (el && (e.key === "Enter" || e.key === " ") && el.closest("button, [role=button]")) return;
      if (e.key === "Escape" && document.querySelector(".sheet-handle, dialog[open]")) return; // an open sheet or dialog closes itself on Escape (SheetHandle listens on the window)
      const cmd = canvasCommand(e, live.current.selected.size > 0);
      if (cmd) { e.preventDefault(); execRef.current(cmd); }
    };
    document.addEventListener("keydown", on); // document, bubble phase: after the elements' own handlers, before the window-level shortcut listeners
    return () => document.removeEventListener("keydown", on);
  }, []);
  useEffect(() => {
    const on = (e: Event) => execRef.current((e as CustomEvent<Command>).detail);
    window.addEventListener(COMMAND_EVENT, on);
    return () => window.removeEventListener(COMMAND_EVENT, on);
  }, []);

  return (
    <>
      {/* M5P-56: the header buttons come before the timeline in Tab order, as they sit left of it */}
      <TrackSwitches ref={sw} scene={scene} onToggle={toggleSwitch} onFocusRow={focusRow} onBlur={() => requestAnimationFrame(syncSwitches)} onAdd={addTrack} />
      <canvas
        ref={canvas}
        className="tl-canvas"
        data-testid="timeline-canvas"
        data-guide="timeline"
        role="slider"
        tabIndex={0}
        aria-label={t("timeline.playhead")}
        aria-describedby="tl-summary"
        aria-valuemin={0}
        aria-valuemax={endFrame}
        aria-valuenow={firstFrame.current}
        aria-valuetext={t("timeline.playheadText", { seconds: Math.round((firstFrame.current / fps) * 100) / 100 })}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onCancel}
        onPointerLeave={(e) => { if (e.pointerType === "pen" && ui.current.hover.clip >= 0) { ui.current.hover.clip = -1; invalidate(); } }}
        onContextMenu={(e) => {
          e.currentTarget.dataset.pointer = ""; // a mouse-opened menu must not leave the keyboard focus frame around the timeline (V-20)
          const p = local(e), v = view.current, t = trackAtY(live.current.scene, v, p.y);
          const h = (e.nativeEvent as PointerEvent).pointerType === "touch" || t < 0 || p.x < gut(v) ? null : hitTest(live.current.scene, v, p.x, p.y, 0);
          if (h && h.kind === "clip" && markerAt(live.current.scene, v, p.x, p.y, false) < 0) { // right-click a clip: pick it (unless it is already part of the selection), then its menu
            e.preventDefault();
            if (!live.current.selected.has(live.current.scene.id[h.clip]!)) setSelection(new Set([live.current.scene.id[h.clip]!]));
            live.current.onClipMenu?.(new DOMRect(e.clientX, e.clientY, 1, 1));
            return;
          }
          const mi = markerAt(live.current.scene, v, p.x, p.y, false);
          if (mi < 0 && gapMenuAt(p.x, p.y, e.clientX, e.clientY)) { e.preventDefault(); return; }
          if (mi >= 0) { e.preventDefault(); const id = live.current.scene.markers[mi]!.id; live.current.onMarkerMenu?.(id, markerRect(id)); return; }
          if (t >= 0 && p.x < gut(v)) { e.preventDefault(); live.current.onTrackMenu?.(t, headerRect(t)); }
        }}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        onKeyDown={(e) => {
          if (!isModifierKey(e.key)) delete e.currentTarget.dataset.pointer;
          if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) { // the keyboard's way to the clip menu: anchored to the first selected clip
            const sel = indicesOf(live.current.scene, live.current.selected);
            if (sel.length === 0) return;
            e.preventDefault();
            const r = canvas.current!.getBoundingClientRect(), v = view.current, sc = live.current.scene, j = sel[0]!;
            const x = Math.max(gut(v), timeToX(v, sc.start[j]!)), y = laneY(v, sc.clipTrack[j]!);
            live.current.onClipMenu?.(new DOMRect(r.left + x + 8, r.top + y + laneH(v, sc.clipTrack[j]!) / 2, 1, 1));
            return;
          }
          onKey(e);
        }}
        onBlur={(e) => { delete e.currentTarget.dataset.pointer; }}
      />
      <button ref={chip} type="button" className="tl-ph-chip" hidden data-side="" data-testid="tl-to-playhead" aria-label={t("timeline.toPlayhead")} title={t("timeline.toPlayhead")} onClick={toPlayhead} style={{ left: "var(--gutter-w, 60px)" }}>
        <Icon name="chevronLeft" size={16} className="ph-l" /><span>{t("timeline.toPlayheadShort")}</span><Icon name="chevronRight" size={16} className="ph-r" />
      </button>
      <div ref={hclip} className="tl-playhead-clip" aria-hidden="true"><canvas ref={hcv} className="tl-playhead-head" data-testid="tl-playhead-head" /></div>
      <canvas ref={pcv} className="tl-playhead-layer" aria-hidden="true" style={{ display: "none" }} />
      <div ref={dropHint} className="tl-drop-hint" role="status" data-testid="tl-drop-hint" hidden
        style={{ position: "absolute", zIndex: 3, pointerEvents: "none", padding: "4px 10px", borderRadius: 8, background: "var(--surface-3)", border: "1px solid var(--accent, var(--line-strong))", color: "var(--fg)", fontSize: "var(--text-2xs, 12px)", boxShadow: "var(--elev-2)", whiteSpace: "nowrap", maxWidth: "calc(100% - 8px)", overflow: "hidden", textOverflow: "ellipsis" }} />
      <p id="tl-summary" className="sr-only">{summary} {t("timeline.keys")}</p>
      <ClipListDeferred scene={scene} selected={selected} />
    </>
  );
}

/** The list is rebuilt at low priority (after the edit has painted): a screen reader reads it on request, nobody waits for it. */
function ClipListDeferred({ scene, selected }: { scene: Scene; selected: ReadonlySet<string> }) {
  return <ClipList scene={useDeferredValue(scene)} selected={useDeferredValue(selected)} />;
}

/** Text alternative to the canvas: every clip (capped) in reading order, so a screen reader can browse what the picture shows. Memoized: it is rebuilt only when the scene or the selection changes (P-3). */
const ClipList = memo(function ClipList({ scene, selected }: { scene: Scene; selected: ReadonlySet<string> }) {
  const { t } = useI18n();
  if (scene.clipCount === 0) return null;
  return (
    <ul className="sr-only" aria-label={t("timeline.clipList")} data-testid="tl-clip-list">
      {Array.from({ length: Math.min(scene.clipCount, CLIP_LIST_MAX) }, (_, i) => {
        const say = describeClip(scene, i);
        return <li key={scene.id[i]}>{t(say.key, say.values)}{selected.has(scene.id[i]!) ? ` ${t("timeline.clipSelected")}` : ""}</li>;
      })}
    </ul>
  );
});
