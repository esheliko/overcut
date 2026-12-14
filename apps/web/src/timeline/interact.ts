/** Pointer interaction state machine for the canvas timeline (M1-034). Pure: events in, new gesture + effects out; no DOM, no engine.
 *  The canvas owns pointers, panning and drawing; the owner of the engine applies `Effects.ops` (via `Engine.editing`) and the selection.
 *  Touch rules: a tap selects; a drag on an unselected clip pans; a drag on an already selected clip moves it; handles of a selected clip are 44 px targets. */
import type { Op } from "@app/engine-client";
import { clampN, describeClip, partnersOf, expandLinks, groupReps, indicesOf, laneChanger, laneOps, lanePlan, type LanePlan, type LaneMove, type Say, inRect, footageLimit, linkedTrimOps, moveOps, moveRoom, snapDelta, trimRange, trimTarget, type Edge } from "./edit";
import { hopOps, planHop, snapEdge, snapMove } from "./arrange";
import { snapPx } from "./snapStore";
import { addTrackAt, handleAt, hitTest, joinAt, trackAtY } from "./hit";
import { audioDragOps, audioHit, audioSay, dragAudio, startAudioDrag, type AudioDrag } from "./audioEdit";
import { headerPart, type HeaderPart } from "./header";
import { frameTick, markerAt, moveMarkerPlan } from "./markers";
import { reorderTrack, rowAt, toggleTrack } from "./tracks";
import { TICKS_PER_SECOND as TPS, type Scene } from "./scene";
import { cutAt, leavesHole, mainTrack, liftCloseOps, magneticTrimOps, onMagnetic, rippleRange, rippleTrimOps, rollCuts, rollOps, rollRange, rollRangeAll, slideOps, slideRange, slipOps, slipRange, snapTo, type Range, type Tool } from "./ripple";
import { gut, laneH, laneTop, RULER, rowAtY, xToTime, type View } from "./view";
import { slotAt, slotLayout } from "./touch";

export type PointerKind = "mouse" | "touch" | "pen";
export interface PEvent { x: number; y: number; kind: PointerKind; shift: boolean; /** Ctrl or Cmd. */ additive: boolean; /** Alt (Option): the edit tools without a mode switch. */ alt?: boolean }
export interface Ctx {
  scene: Scene;
  view: View;
  /** Selected clip ids and the same as per-index flags (the canvas keeps both). */
  selected: ReadonlySet<string>;
  selFlags: Uint8Array;
  /** Playhead in ticks: a snap target while moving. */
  playhead?: number | null;
  /** The tool chosen in the toolbar (select when absent). */
  tool?: Tool;
  /** Magnetic main track (UX r15): trims on the lowest video track ripple, so no gap opens or stays. Off when absent. */
  magnetic?: boolean;
  /** The clip last picked by a plain click (the anchor of a Shift+click range); null or gone: Shift+click behaves as Ctrl+click. */
  anchor?: string | null;
  /** "Select several" (W5-3, `multiSelectStore`): a tap on a clip toggles it in the selection; a tap on empty space keeps the selection. */
  multi?: boolean;
  /** "Trim one side" (M5P-5, `soloTrimStore`): on touch (no Alt key) an edge drag at a cut of a linked clip rolls that side's cut only, for J and L cuts. */
  solo?: boolean;
}

/** Clips a Shift+click selects: from the `anchor` clip to the clicked one `to` on the same track, or, across tracks, every clip within the time range the two span
 *  (as editors do). Locked tracks are skipped. Null when there is no anchor to start from. */
export function rangeSelect(scene: Scene, anchor: string | null | undefined, to: number): number[] | null {
  const a = anchor ? scene.id.indexOf(anchor) : -1;
  if (a < 0 || a >= scene.clipCount) return null;
  const out: number[] = [];
  if (scene.clipTrack[a] === scene.clipTrack[to]) {
    for (let i = Math.min(a, to); i <= Math.max(a, to); i++) out.push(i);
    return scene.trackLocked[scene.clipTrack[to]!] ? [] : out;
  }
  const s = Math.min(scene.tStart[a]!, scene.tStart[to]!), e = Math.max(scene.tStart[a]! + scene.tDur[a]!, scene.tStart[to]! + scene.tDur[to]!);
  for (let i = 0; i < scene.clipCount; i++) if (!scene.trackLocked[scene.clipTrack[i]!] && scene.tStart[i]! < e && scene.tStart[i]! + scene.tDur[i]! > s) out.push(i);
  return out;
}
export interface Effects {
  select?: { mode: "set" | "toggle" | "add"; ids: string[]; /** A range select (Shift+click) keeps its anchor, so the next one starts from the same clip. */ keepAnchor?: boolean };
  /** Seek the playhead to this many seconds. */
  seek?: number;
  /** Edits to apply as ONE undo step. */
  ops?: Op[];
  /** The `say` is also shown as a visible notice (not only announced): a refusal a sighted user must see. */
  visible?: boolean;
  /** Add an empty track of this kind (the "+ Video" / "+ Audio" buttons under the track column). */
  addTrack?: "video" | "audio";
  /** Open the menu of this track (row index); the canvas knows where its header is. */
  menu?: number;
  /** Open the menu of the marker with this id (the canvas knows where its flag is). */
  markerMenu?: string;
  /** Spoken/visible description of what happened. */
  say?: Say;
  /** M5 lane AG: a drag to the right was held back by the next main-track clip: offer blank space before this clip (its id). */
  gapHint?: string;
  /** How much space the drag asked for (ticks): the blank that opens the gap is this long. */
  gapTicks?: number;
  /** Audit 3 (O19): a tap on a cut's transition button: select this clip (the one after the cut) and open the Transition tab. */
  transition?: number;
}
const NONE: Effects = {};
export const SLOP = 6;
/** A finger wobbles more than a mouse: a touch must travel this far before a press becomes a drag (a pick-up), so a tap never nudges a clip. */
export const TOUCH_SLOP = 8;
/** A pen is a precise pointer (M5 lane C): it needs less travel than a mouse to start a drag. */
export const PEN_SLOP = 3;
const slopOf = (e: PEvent): number => (e.kind === "touch" ? TOUCH_SLOP : e.kind === "pen" ? PEN_SLOP : SLOP);

export type Gesture =
  | { k: "idle" }
  | { k: "scrub" }
  | { k: "pan" }
  /** Pointer is down but has not moved far enough to know what it is: a tap, or a drag that becomes `then`. */
  | { k: "press"; sx: number; sy: number; then: "move" | "pan" | "marquee" | "none"; tapClip: number; collapse: boolean; clearOnTap: boolean; /** "Select several": the tap toggles the clip instead of selecting only it. */ toggle?: boolean; /** A touch long press picked the clip up: it is drawn lifted (as its move ghost) until the finger lets go or drags. */ lifted?: boolean; /** Pressed on a cut's transition button (O19): a tap opens the transition of this clip. */ join?: number }
  | { k: "move"; sx: number; sel: number[]; room: { left: number; right: number }; delta: number; track: number; from: number; mv: LaneMove | null; to: number[] | null; plan?: LanePlan | null;
      /** Clips jumped over (reorder): > 0 to the right, < 0 to the left. */ hop?: number;
      /** Tick the selection snapped to or landed against: the painter draws a guide line there. */ guide?: number | null }
  /** M5 lane C (B0-15, CapCut): a touch long press on a main-track clip then a drag collapses the main track to equal slots; `from` -> `to` are positions on that track, `x` the finger. */
  | { k: "reorder"; sel: number[]; lead: number; from: number; to: number; count: number; x: number; y: number; /** Where the finger went down (FU-35): a drop in the same slot after a push to the right offers blank space. */ sx?: number; /** The finger has been at least REORDER_HOLD_PX from `sx`: the slot under it decides from then on. */ far?: boolean; /** Strip scroll (px), moved by edge auto-scroll while the finger is near a side. */ off?: number }
  | { k: "trim"; sx: number; clip: number; edge: Edge; orig: number; value: number; /** Tick the edge snapped to (EP-3): the painter draws a guide line there. */ guide?: number | null; /** Pressed on a cut's transition button (O19, mouse): a click opens it, a drag still trims. */ join?: number; /** Touch (sim9 P1): the press point's y while the trim is not yet armed; a drag that leaves the slop mostly vertically scrolls instead. */ sy?: number; /** M5P-33: the drag reaches past the end of the clip's footage (the bubble says so; letting go without a change explains it). */ stop?: boolean }
  /** An edit-tool drag (TL-04): ripple trim of `edge`, roll of the cut `cuts`, slip or slide of `clip`. `delta` is in timeline ticks, snapped to frames inside [lo, hi]. */
  | { k: "tool"; tool: "ripple" | "roll" | "slip" | "slide"; sx: number; clip: number; edge: Edge | null; cuts: [number, number][]; lo: number; hi: number; delta: number;
      /** M5P-5: a roll of one side of a linked pair only (J / L cut): the engine moves no linked partner. */ solo?: boolean;
      /** A roll started by dragging the seam between two touching clips in the Select tool (#105): both clips are ghosted. */ seam?: boolean }
  /** A drag of the volume line or a fade handle of the selected audio clip (`audioEdit.ts`): one `set_clip_audio` on release = one undo step. */
  | ({ k: "audio" } & AudioDrag)
  | { k: "marquee"; x0: number; y0: number; x1: number; y1: number }
  /** Pointer is down on a track header: a tap on a switch flips it, a tap elsewhere opens the menu, a drag of the name (mouse) or a long press (touch) reorders. */
  | { k: "hdr"; track: number; part: HeaderPart; sx: number; sy: number; touch: boolean }
  /** Reordering tracks: row `from` is being carried to row `to` (same kind only), pointer at y. */
  | { k: "tdrag"; from: number; to: number; y: number }
  /** Pointer is down on a marker's flag: a tap jumps to it (a second tap, or a long press, opens its menu), a drag moves it. `value` is the dragged tick. */
  | { k: "marker"; id: string; sx: number; orig: number; value: number; moved: boolean; touch: boolean };

export const IDLE: Gesture = { k: "idle" };

/** Edge auto-scroll: how fast (px per second) a drag near an edge scrolls, 0 outside the zone; fastest at the very edge. */
export const EDGE_ZONE = 48;
export const EDGE_MAX = 700;
export const edgeSpeed = (pos: number, lo: number, hi: number): number => {
  if (pos < lo + EDGE_ZONE) return -EDGE_MAX * Math.min(1, (lo + EDGE_ZONE - pos) / EDGE_ZONE);
  if (pos > hi - EDGE_ZONE) return EDGE_MAX * Math.min(1, (pos - (hi - EDGE_ZONE)) / EDGE_ZONE);
  return 0;
};
/** Audit 2 L1: edge auto-scroll only once the drag has travelled TOWARD that edge from where it was pressed. A trim grabbed at a clip end near the
 *  phone's right edge (inside the 48 px zone) and dragged left scrolled the timeline away under the finger, so the trim missed or came out short.
 *  Audit 5 (D1: "I moved the handle 12 px and lost 2.6 s"): dragged TOWARD the edge it scrolled after the slop, at the speed of the whole zone, so a
 *  small trim ran away. A drag that starts inside a zone now has that zone begin EDGE_ARM px past the press, ramping up from there to the edge. */
export const EDGE_ARM = 16;
export const edgeSpeedFrom = (pos: number, start: number, lo: number, hi: number): number => {
  let a = lo + EDGE_ZONE, b = hi - EDGE_ZONE;
  if (start < a) a = Math.max(lo + 8, start - EDGE_ARM);
  if (start > b) b = Math.min(hi - 8, start + EDGE_ARM);
  if (pos < a && pos < start - TOUCH_SLOP) return -EDGE_MAX * Math.min(1, (a - pos) / Math.max(1, a - lo));
  if (pos > b && pos > start + TOUCH_SLOP) return EDGE_MAX * Math.min(1, (pos - b) / Math.max(1, hi - b));
  return 0;
};
/** The gestures that auto-scroll when dragged near an edge: a clip move, a trim, an edit-tool drag, a marquee, a track-reorder drag. */
export const scrollsAtEdge = (g: Gesture): boolean => g.k === "reorder" || g.k === "move" || g.k === "trim" || g.k === "tool" || g.k === "marquee" || g.k === "tdrag";
/** The collapsed reorder strip scrolled by `dx` px under a still finger (FU-1): the slot under the finger changes with it. */
export function scrollStrip(g: Gesture, dx: number, view: View): Gesture {
  if (g.k !== "reorder") return g;
  const off = Math.max(0, Math.min(slotLayout(view, g.count).max, (g.off ?? 0) + dx));
  return { ...g, off };
}
/** The gesture after the view scrolled by (dx, dy) px under a still pointer: its press origin moves the other way, so the drag keeps growing by what was scrolled. */
export function scrolled(g: Gesture, dx: number, dy: number): Gesture {
  if (g.k === "move" || g.k === "trim" || g.k === "tool") return { ...g, sx: g.sx - dx };
  if (g.k === "marquee") return { ...g, x0: g.x0 - dx, y0: g.y0 - dy };
  return g;
}
type R = { g: Gesture; fx: Effects };

/** Paints a gesture onto the selection flags the painter reads (1 = selected, 2 = being moved or trimmed: its body is hidden and a ghost drawn).
 *  Every 2 is first settled back to 1, so a gesture that ends WITHOUT an edit (a move clamped back to 0:00, a trim that did not change)
 *  leaves its clips visible. Mutates `f` in place (no allocation per pointer move). */
export function markPreview(f: Uint8Array, g: Gesture): void {
  for (let i = 0; i < f.length; i++) if (f[i] === 2) f[i] = 1;
  if (g.k === "move") for (const i of g.sel) f[i] = 2;
  else if (g.k === "press" && g.lifted && g.tapClip >= 0 && f[g.tapClip] !== undefined) f[g.tapClip] = 2; // picked up by a long press: the lifted copy (a ghost) is drawn over it
  else if (g.k === "trim") f[g.clip] = 2;
  else if (g.k === "tool" && (g.tool === "slip" || g.tool === "slide")) f[g.clip] = 2;
}

const pickOf = (scene: Scene, i: number): Effects => ({ select: { mode: "set", ids: [scene.id[i]!] } });

/** Which tool a press uses: the toolbar's, or with Alt held (no mode switch) roll / ripple on an edge, slip on a body, slide on a body with Shift. */
function toolDown(c: Ctx, e: PEvent): R | null {
  const { scene, view } = c;
  const touch = e.kind === "touch";
  let tool: Tool = c.tool ?? "select";
  const edge = handleAt(scene, view, c.selFlags, e.x, e.y, touch, true);
  const body = hitTest(scene, view, e.x, e.y, 0);
  if (tool === "select") {
    // M5P-5 (J and L cuts, Premiere / Final Cut): Alt (or the touch toggle "Trim one side") on an edge of a LINKED clip's cut rolls that clip's own track only; the
    // partner keeps its edge, so sound can start before the picture (J) or end after it (L). Without a linked partner Alt keeps its old meaning.
    if (edge && (e.alt || c.solo) && partnersOf(scene, edge.clip).length > 0) {
      const cut = cutAt(scene, edge.clip, edge.edge);
      if (cut) {
        if (scene.trackLocked[scene.clipTrack[edge.clip]!]) return { g: IDLE, fx: { say: { key: "timeline.locked" } } };
        const r = rollRange(scene, cut);
        const own = { ...pickOf(scene, edge.clip) };
        if (r.lo === 0 && r.hi === 0) return { g: IDLE, fx: { ...own, say: { key: "timeline.say.noRoom.roll" }, visible: true } };
        return { g: { k: "tool", tool: "roll", sx: e.x, clip: edge.clip, edge: edge.edge, cuts: [cut], lo: r.lo, hi: r.hi, delta: 0, seam: true, solo: true }, fx: own };
      }
    }
    if (!e.alt) return null;
    tool = edge ? (cutAt(scene, edge.clip, edge.edge) ? "roll" : "ripple") : e.shift ? "slide" : "slip";
  }
  const locked = (): R => ({ g: IDLE, fx: { say: { key: "timeline.locked" } } });
  const pick = (i: number): Effects => pickOf(scene, i);
  if (tool === "ripple" || tool === "roll") {
    if (!edge) return null;
    const i = edge.clip;
    if (scene.trackLocked[scene.clipTrack[i]!]) return locked();
    if (tool === "ripple") {
      const r = rippleRange(scene, i, edge.edge);
      if (!r) return locked();
      return { g: { k: "tool", tool, sx: e.x, clip: i, edge: edge.edge, cuts: [], lo: r.lo, hi: r.hi, delta: 0 }, fx: pick(i) };
    }
    const cuts = rollCuts(scene, i, edge.edge);
    if (cuts.length === 0) return { g: IDLE, fx: { say: { key: "timeline.say.noCut" }, visible: true } };
    const r = rollRangeAll(scene, cuts);
    if (r.lo === 0 && r.hi === 0) return { g: IDLE, fx: { ...pick(i), say: { key: "timeline.say.noRoom.roll" }, visible: true } }; // fresh imports have no spare footage: say so instead of doing nothing
    return { g: { k: "tool", tool, sx: e.x, clip: i, edge: edge.edge, cuts, lo: r.lo, hi: r.hi, delta: 0, seam: true }, fx: pick(i) };
  }
  if (body.kind !== "clip") return null;
  const i = body.clip;
  const r = tool === "slip" ? slipRange(scene, i) : slideRange(scene, i);
  if (!r) return locked();
  if (r.lo === 0 && r.hi === 0) return { g: IDLE, fx: { ...pick(i), say: { key: tool === "slip" ? "timeline.say.noRoom.slip" : "timeline.say.noRoom.slide" }, visible: true } };
  return { g: { k: "tool", tool, sx: e.x, clip: i, edge: null, cuts: [], lo: r.lo, hi: r.hi, delta: 0 }, fx: { ...pick(i), say: describeClip(scene, i) } };
}

export function pointerDown(c: Ctx, e: PEvent): R {
  const { scene, view } = c;
  const touch = e.kind === "touch";
  if (e.y < RULER) {
    const mi = markerAt(scene, view, e.x, e.y, touch);
    if (mi >= 0) { const m = scene.markers[mi]!; return { g: { k: "marker", id: m.id, sx: e.x, orig: m.ticks, value: m.ticks, moved: false, touch }, fx: NONE }; }
    return e.x >= gut(view) ? { g: { k: "scrub" }, fx: { seek: xToTime(view, e.x) } } : { g: IDLE, fx: NONE };
  }
  const add = addTrackAt(scene, view, e.x, e.y);
  if (add) return { g: IDLE, fx: { addTrack: add } };
  const tl = toolDown(c, e);
  if (tl) return tl;
  const r0 = downInner(c, e);
  // Audit 3 (O19): a press on a cut's transition button stays what it was (a mouse drag trims, a finger drag scrolls); only a tap opens the transition.
  const jn = c.multi ? -1 : joinAt(scene, view, c.selFlags, e.x, e.y, touch);
  if (jn >= 0 && (r0.g.k === "press" || r0.g.k === "trim")) return { g: { ...r0.g, join: jn }, fx: r0.fx };
  return r0;
}

function downInner(c: Ctx, e: PEvent): R {
  const { scene, view } = c;
  const touch = e.kind === "touch";
  // W5-3: in "Select several" the trim and volume handles rest, so a tap just beside a selected clip picks its neighbour instead of trimming.
  // The fade handles of a selected sound win over the trim zone at its corners; the volume line does not (UX r17 C-2: a drag at the clip's end, at its
  // vertical middle where the line runs, trims like on a picture).
  const ah0 = c.multi ? null : audioHit(scene, view, c.selFlags, e.x, e.y, touch);
  // EP-1 (touch, the CapCut model): the volume line is not a drag target under a finger (a drag on a sound's body scrolls and a long press lifts it; the
  // level is the Volume tool's), and the trim handle wins over a fade handle at a corner: a thumb meaning to trim set a fade, a thumb meaning to
  // scroll or move a song set its volume.
  const ah = ah0 && (ah0.part === "vol" ? touch || handleAt(scene, view, c.selFlags, e.x, e.y, touch, !touch) : touch && handleAt(scene, view, c.selFlags, e.x, e.y, true)) ? null : ah0;
  if (ah) return { g: { k: "audio", ...startAudioDrag(scene, ah, e.x, e.y) }, fx: NONE };
  // Touch: only a selected clip's handles trim. Mouse: every clip's edge trims (an unselected clip is selected by it), and at a cut between two touching
  // clips the pointer's side picks the clip: dragging trims THAT clip (CapCut, UX r15 DESK-1; Premiere, Resolve); rolling the cut is the Roll tool or Alt.
  // M5P-33: the mouse used to try the selected clips' handles first, and a selected clip's grab zone reaches 8 px past a cut into its neighbour, so a press
  // just inside the LEFT clip trimmed the selected RIGHT one. One search over every edge now: the edge on the pointer's side wins, selected or not.
  const hd = c.multi ? null : handleAt(scene, view, c.selFlags, e.x, e.y, touch, !touch);
  if (hd && !scene.trackLocked[scene.clipTrack[hd.clip]!]) {
    const r = trimRange(scene, hd.clip, hd.edge);
    const pick: Effects = touch || c.selFlags[hd.clip] ? NONE : { select: { mode: "set", ids: [scene.id[hd.clip]!] } };
    return { g: { k: "trim", sx: e.x, clip: hd.clip, edge: hd.edge, orig: r.at, value: r.at, ...(touch ? { sy: e.y } : {}) }, fx: pick };
  }
  const h = hitTest(scene, view, e.x, e.y, 0);
  if (h.kind === "clip") {
    const id = scene.id[h.clip]!;
    const was = c.selected.has(id);
    const mod = e.shift || e.additive;
    // Shift+click: the range from the anchor clip to this one (Ctrl/Cmd+click toggles one clip, below).
    const range = e.shift && !e.additive ? rangeSelect(scene, c.anchor, h.clip) : null;
    if (range && range.length > 0) return { g: { k: "press", sx: e.x, sy: e.y, then: "none", tapClip: h.clip, collapse: false, clearOnTap: false }, fx: { select: { mode: "set", ids: range.map((i) => scene.id[i]!), keepAnchor: true }, say: { key: "timeline.say.selectedCount", values: { count: groupReps(scene, range).length } } } };
    const press = (then: "move" | "pan" | "none", collapse: boolean): Gesture => ({ k: "press", sx: e.x, sy: e.y, then, tapClip: h.clip, collapse, clearOnTap: false });
    if (mod) return { g: press(was ? "none" : "move", false), fx: { select: { mode: "toggle", ids: [id] } } };
    if (c.multi) return { g: { k: "press", sx: e.x, sy: e.y, then: touch ? "pan" : "none", tapClip: h.clip, collapse: false, clearOnTap: false, toggle: true }, fx: NONE }; // W5-3: toggled on release; a drag still scrolls, a long press still lifts
    // Touch (CapCut model, UX r15 D6): a drag on a clip body ALWAYS scrolls the timeline, selected or not; moving a clip needs a long press (longPress).
    if (was) return { g: press(touch ? "pan" : "move", c.selected.size > 1), fx: NONE };
    if (touch) return { g: press("pan", false), fx: NONE }; // a tap selects on release; a drag pans
    return { g: press("move", false), fx: { select: { mode: "set", ids: [id] }, say: describeClip(scene, h.clip) } };
  }
  if (h.kind === "gutter") {
    const part = headerPart(view, e.x, e.y - RULER + view.scrollY - laneTop(view, h.track), scene.trackKind[h.track]!, laneH(view, h.track));
    return { g: part ? { k: "hdr", track: h.track, part, sx: e.x, sy: e.y, touch } : touch ? { k: "pan" } : IDLE, fx: NONE };
  }
  return { g: { k: "press", sx: e.x, sy: e.y, then: touch ? "pan" : "marquee", tapClip: -1, collapse: false, clearOnTap: !(e.shift || e.additive || c.multi) }, fx: NONE };
}

/** M5P-33: true when a trim of `edge` dragged to `desired` is held at `value` by the end of the clip's footage (not by a neighbour, a snap or the playhead). */
export function pastFootage(scene: Scene, i: number, edge: Edge, desired: number, value: number): boolean {
  const lim = footageLimit(scene, i, edge);
  if (lim === null) return false;
  const half = scene.frameTicks / 2;
  return edge === "end" ? desired > value + half && value >= lim - half : desired < value - half && value <= lim + half;
}

export function pointerMove(c: Ctx, g: Gesture, e: PEvent): R {
  const { scene, view } = c;
  switch (g.k) {
    case "marker": {
      if (!g.moved && Math.abs(e.x - g.sx) <= slopOf(e)) return { g, fx: NONE };
      return { g: { ...g, moved: true, value: frameTick(scene, Math.max(0, xToTime(view, e.x)) * TPS) }, fx: NONE };
    }
    case "press": {
      if (Math.hypot(e.x - g.sx, e.y - g.sy) <= slopOf(e)) return { g, fx: NONE };
      if (g.then === "pan") return { g: { k: "pan" }, fx: NONE };
      if (g.then === "marquee") return { g: { k: "marquee", x0: g.sx, y0: g.sy, x1: e.x, y1: e.y }, fx: NONE };
      if (g.then === "none") return { g, fx: NONE };
      const sel = [...Array(scene.clipCount).keys()].filter((i) => c.selFlags[i] && !scene.trackLocked[scene.clipTrack[i]!]);
      if (sel.length === 0) return { g: IDLE, fx: { say: { key: "timeline.locked" } } };
      const flags = new Uint8Array(scene.clipCount);
      for (const i of sel) flags[i] = 1;
      const from = scene.clipTrack[sel[0]!]!;
      const main = mainTrack(scene), onMain = sel.filter((i) => scene.clipTrack[i] === main);
      if (g.lifted && onMain.length === 1 && main >= 0 && scene.trackFirst[main + 1]! - scene.trackFirst[main]! > 1) { // a long-press carry on the main track: the collapsed reorder strip
        const lead = onMain[0]!, pos = lead - scene.trackFirst[main]!;
        return pointerMove(c, { k: "reorder", sel: [lead, ...sel.filter((i) => i !== lead)], lead, from: pos, to: pos, count: scene.trackFirst[main + 1]! - scene.trackFirst[main]!, x: e.x, y: e.y, sx: g.sx }, e);
      }
      return pointerMove(c, { k: "move", sx: g.sx, sel, room: moveRoom(scene, sel, flags), delta: 0, track: from, from, mv: null, to: null }, e);
    }
    case "move": {
      const dx = ((e.x - g.sx) / view.pps) * TPS;
      const delta = snapDelta(dx, -g.room.left, g.room.right, scene.frameTicks);
      const track = g.from;
      const t = trackAtY(scene, view, e.y);
      if (t >= 0) {
        const mv = laneChanger(scene, g.sel, t);
        if (mv) {
          const plan = lanePlan(scene, g.sel, c.selFlags, mv, dx, !!c.magnetic && leavesHole(scene, mv.movers));
          if (plan !== null) return { g: { ...g, delta: plan.delta, track: t, mv, plan, to: plan.to, hop: 0, guide: null }, fx: NONE };
        }
      }
      // Past a neighbour's middle the selection jumps over it (reorder); otherwise it slides, pulled onto edges and the playhead.
      const hop = planHop(scene, g.sel, dx, g.sel[0]!);
      if (hop) return { g: { ...g, delta: hop.shift, track, mv: null, to: null, hop: hop.n, guide: hop.edge }, fx: NONE };
      const snap = snapMove(scene, g.sel, delta, -g.room.left, g.room.right, c.playhead ?? null, (snapPx() / view.pps) * TPS);
      return { g: { ...g, delta: snap.delta, track, mv: null, to: null, hop: 0, guide: snap.guide }, fx: NONE };
    }
    case "trim": {
      if (g.sy !== undefined) { // touch, not armed yet: a trim needs the finger to leave the handle mostly sideways; a vertical swipe scrolls
        const dx = Math.abs(e.x - g.sx), dy = Math.abs(e.y - g.sy);
        if (Math.hypot(dx, dy) <= slopOf(e)) return { g, fx: NONE };
        if (dy > dx) return { g: { k: "pan" }, fx: NONE };
        g = { ...g, sy: undefined };
      }
      const desired = g.orig + ((e.x - g.sx) / view.pps) * TPS;
      // EP-3: the edge is pulled onto the playhead, other clips' edges (the end of the video for a song), markers and 0:00, like a move.
      const reach = (snapPx() / view.pps) * TPS, mates = [g.clip, ...partnersOf(scene, g.clip)];
      if (c.magnetic && onMagnetic(scene, g.clip) && !earlierStart(scene, g.clip, g.edge, desired, g.orig)) { // a ripple trim may also grow into the next clip (it is pushed along): the range is the ripple range
        const rr = rippleRange(scene, g.clip, g.edge);
        if (rr) {
          // A ripple trim moves every later clip on the track, so only targets that stay put count: the playhead, markers and other tracks' edges.
          const s = snapEdge(scene, [...mates, ...rippleMovers(scene, mates)], g.orig + snapTo(scene, desired - g.orig, rr), g.orig + rr.lo, g.orig + rr.hi, c.playhead ?? null, reach);
          return { g: { ...g, value: s.value, guide: s.guide, stop: pastFootage(scene, g.clip, g.edge, desired, s.value) }, fx: NONE };
        }
      }
      const r = trimRange(scene, g.clip, g.edge);
      const s = snapEdge(scene, mates, trimTarget(scene, g.clip, g.edge, desired), r.min, r.max, c.playhead ?? null, reach);
      return { g: { ...g, value: s.value, guide: s.guide, stop: pastFootage(scene, g.clip, g.edge, desired, s.value) }, fx: NONE };
    }
    case "reorder": {
      // Eshel 12-14 ("open a gap by dragging a clip", phones): the strip's slots are absolute under the finger, so the lifted clip used to hop a slot on the first
      // few px. A push of less than REORDER_HOLD_PX from where the finger went down keeps the clip in its slot (a short push right = "leave space", GAP_HINT_PX..REORDER_HOLD_PX);
      // a bigger drag reorders as before.
      const far = g.far || (g.sx !== undefined && Math.abs(e.x - g.sx) >= REORDER_HOLD_PX);
      return { g: { ...g, x: e.x, y: e.y, far, to: g.sx !== undefined && !far ? g.from : slotAt(slotLayout(view, g.count, g.off ?? 0), e.x) }, fx: NONE };
    }
    case "tool": {
      const dx = ((e.x - g.sx) / view.pps) * TPS;
      const d = snapTo(scene, g.tool === "slip" ? -dx : dx, { lo: g.lo, hi: g.hi } as Range);
      return { g: { ...g, delta: d }, fx: NONE };
    }
    case "audio":
      return { g: { k: "audio", ...dragAudio(scene, g, view, e.x, e.y, slopOf(e)) }, fx: NONE };
    case "marquee":
      return { g: { ...g, x1: e.x, y1: e.y }, fx: NONE };
    case "hdr": {
      if (Math.hypot(e.x - g.sx, e.y - g.sy) <= slopOf(e)) return { g, fx: NONE };
      if (g.touch) return { g: { k: "pan" }, fx: NONE }; // a touch drag on a header scrolls the tracks; a long press picks the header up (longPress)
      if (g.part !== "name") return { g: IDLE, fx: NONE }; // dragged off a switch: cancelled, nothing flips
      return pointerMove(c, { k: "tdrag", from: g.track, to: g.track, y: e.y }, e);
    }
    case "tdrag":
      return { g: { ...g, y: e.y, to: rowAt(scene, g.from, rowAtY(view, e.y)) }, fx: NONE };
    default:
      return { g, fx: NONE };
  }
}

/** A touch that rests on an unselected clip (it did not move for a moment) picks the clip up: it selects and the next drag moves it instead of panning. */
/** The clips a ripple trim of one of `mates` carries along: every later clip on their tracks (their edges are no snap targets, they move). */
function rippleMovers(scene: Scene, mates: readonly number[]): number[] {
  const tracks = new Set(mates.map((j) => scene.clipTrack[j]!)), from = Math.min(...mates.map((j) => scene.tStart[j]!)), out: number[] = [];
  for (let j = 0; j < scene.clipCount; j++) if (tracks.has(scene.clipTrack[j]!) && scene.tStart[j]! > from && !mates.includes(j)) out.push(j);
  return out;
}

export function longPress(c: Ctx, g: Gesture): R | null {
  if (g.k === "marker" && !g.moved) return { g: IDLE, fx: { markerMenu: g.id } };
  if (g.k === "hdr" && g.touch) return { g: { k: "tdrag", from: g.track, to: g.track, y: g.sy }, fx: { say: { key: "timeline.say.track.lifted", values: { name: c.scene.trackName[g.track]! } } } };
  if (g.k !== "press" || g.tapClip < 0 || g.then !== "pan") return null;
  const i = g.tapClip;
  if (c.scene.trackLocked[c.scene.clipTrack[i]!]) return null;
  const keep = c.selFlags[i] === 1; // already part of the selection: lifting it must not collapse a multi-selection
  return { g: { ...g, then: "move", lifted: true }, fx: { ...(keep ? NONE : { select: { mode: "set" as const, ids: [c.scene.id[i]!] } }), say: describeClip(c.scene, i) } };
}

/** Verification of audit 4 (M2): a picture or a title dragged by its start to before where it is simply starts earlier (it has no source to
 *  reveal); the ripple trim kept the start and grew the clip at its end, the other way from the drag. */
const earlierStart = (scene: Scene, i: number, edge: Edge, value: number, orig: number): boolean => edge === "start" && scene.timeless[i] === 1 && value < orig;

/** M5 lane AG (lead: "a findable way to open a gap with Magnetic on"): how far past the room a drag to the right must go before it counts as "I wanted it later". */
export const GAP_HINT_PX = 24;
/** On touch, how far a lifted main-track clip must be dragged before the reorder strip lets it change slots; a shorter push to the right opens space instead. */
export const REORDER_HOLD_PX = 56;
/**
 * M5 lane AG: a drag to the right that the next clip on the main track held back (no room, and not far enough to jump over it) meant "leave a space before this
 * clip". The answer is the id of the selection's first main-track clip, where the canvas offers "Add space" (a blank clip, so Magnetic keeps working); null when
 * the drag got where it asked to, went left, changed lane, jumped a clip, or holds nothing on the main track.
 */
/** Eshel 12-14 ("let the user open a gap by dragging a clip"): the length of blank the held-back drag asked for, a whole number of frames (at least one). */
function gapAsked(c: Ctx, g: Extract<Gesture, { k: "move" }>, e: PEvent): number {
  const f = c.scene.frameTicks, want = ((e.x - g.sx) / c.view.pps) * TPS - g.delta;
  return Math.max(f, Math.round(want / f) * f);
}

export function blockedLater(c: Ctx, g: Extract<Gesture, { k: "move" }>, e: PEvent): string | null {
  const { scene, view } = c;
  const px = e.x - g.sx;
  if (g.mv || g.hop || px <= GAP_HINT_PX || !Number.isFinite(g.room.right)) return null;
  const want = (px / view.pps) * TPS;
  if (want - g.delta < (GAP_HINT_PX / view.pps) * TPS || g.delta < g.room.right - scene.frameTicks / 2) return null;
  const main = mainTrack(scene);
  let lead = -1;
  for (const i of g.sel) if (scene.clipTrack[i] === main && (lead < 0 || scene.tStart[i]! < scene.tStart[lead]!)) lead = i;
  return lead < 0 ? null : scene.id[lead]!;
}

export function pointerUp(c: Ctx, g: Gesture, e: PEvent): R {
  const { scene, view } = c;
  switch (g.k) {
    case "marker": {
      const m = scene.markers.find((x) => x.id === g.id);
      if (!m) return { g: IDLE, fx: NONE };
      if (g.moved) return g.value === g.orig ? { g: IDLE, fx: NONE } : { g: IDLE, fx: moveMarkerPlan(scene, g.id, g.value) };
      // A tap jumps to the marker; tapping the one the playhead already sits on opens its menu.
      return { g: IDLE, fx: c.playhead === m.ticks ? { markerMenu: g.id } : { seek: m.sec } };
    }
    case "press": {
      if (g.join !== undefined && !g.toggle) return { g: IDLE, fx: { transition: g.join } };
      if (g.tapClip >= 0) {
        const id = scene.id[g.tapClip]!;
        if (g.toggle) {
          const after = applySelect(c.selected, { mode: "toggle", ids: [id] }, scene);
          return { g: IDLE, fx: { select: { mode: "toggle", ids: [id] }, say: { key: "timeline.say.selectedCount", values: { count: groupReps(scene, indicesOf(scene, after)).length } } } };
        }
        return { g: IDLE, fx: g.collapse || !c.selected.has(id) ? { select: { mode: "set", ids: [id] }, say: describeClip(scene, g.tapClip) } : NONE };
      }
      return { g: IDLE, fx: { seek: xToTime(view, g.sx), ...(g.clearOnTap ? { select: { mode: "set" as const, ids: [] } } : {}) } };
    }
    case "move": {
      const hint = blockedLater(c, g, e);
      if (g.delta === 0 && !g.mv) return { g: IDLE, fx: hint ? { gapHint: hint, gapTicks: gapAsked(c, g, e) } : NONE };
      if (g.hop) return { g: IDLE, fx: { ops: hopOps(scene, g.sel, g.hop), say: { key: "timeline.say.moved", values: { count: groupReps(scene, g.sel).length, name: scene.name[g.sel[0]!]! } } } };
      const ops = g.mv ? [...laneOps(scene, g.sel, g.mv, g.delta, g.plan ?? undefined), ...(c.magnetic && g.plan ? liftCloseOps(scene, g.sel, g.plan.to) : [])] : moveOps(scene, g.sel, g.delta);
      const n = groupReps(scene, g.sel).length;
      return { g: IDLE, fx: { ops, say: { key: "timeline.say.moved", values: { count: n, name: scene.name[g.sel[0]!]! } }, ...(hint ? { gapHint: hint, gapTicks: gapAsked(c, g, e) } : {}) } };
    }
    case "trim": {
      if (g.value === g.orig) {
        if (g.join !== undefined && Math.abs(e.x - g.sx) <= SLOP) return { g: IDLE, fx: { transition: g.join } };
        // M5P-33: a drag that tried to lengthen a clip whose footage has run out did nothing: say why instead of leaving it a mystery.
        return { g: IDLE, fx: g.stop ? { say: { key: "timeline.say.noFootage", values: { edge: g.edge, name: scene.name[g.clip]! } }, visible: true } : NONE };
      }
      const ops = c.magnetic && onMagnetic(scene, g.clip) && !earlierStart(scene, g.clip, g.edge, g.value, g.orig) ? magneticTrimOps(scene, g.clip, g.edge, g.value) : linkedTrimOps(scene, g.clip, g.edge, g.value);
      return { g: IDLE, fx: { ops, say: { key: "timeline.say.trimmed", values: { edge: g.edge, name: scene.name[g.clip]! } } } };
    }
    case "audio": {
      const ops = g.moved ? audioDragOps(scene, g) : null;
      return { g: IDLE, fx: ops ? { ops, say: audioSay(scene, g) } : NONE };
    }
    case "reorder": {
      const n = g.to - g.from;
      // FU-35: on touch the main track's long-press carry is the reorder strip, so a push to the right that stays in its slot (no clip passed) is "leave a gap": offer the same blank space as the mouse hint.
      if (n === 0) return { g: IDLE, fx: g.sx !== undefined && e.x - g.sx > GAP_HINT_PX ? { gapHint: scene.id[g.lead]!, gapTicks: Math.max(scene.frameTicks, Math.round(((e.x - g.sx) / view.pps) * TPS)) } : NONE };
      const ops = hopOps(scene, g.sel, n);
      if (ops.length === 0) return { g: IDLE, fx: { say: { key: "timeline.say.reorderRefused" }, visible: true } };
      return { g: IDLE, fx: { ops, say: { key: "timeline.say.moved", values: { count: groupReps(scene, g.sel).length, name: scene.name[g.lead]! } } } };
    }
    case "tool": {
      // A slip dragged the way the footage has run out (e.g. the right half of a split, dragged later) clamps to 0: say so instead of doing nothing.
      if (g.delta === 0) return { g: IDLE, fx: g.tool === "slip" && Math.abs(e.x - g.sx) > SLOP ? { say: { key: "timeline.say.slipOtherWay" }, visible: true } : NONE };
      const name = scene.name[g.clip]!;
      const ops = g.tool === "ripple" ? rippleTrimOps(scene, g.clip, g.edge!, g.delta) : g.tool === "roll" ? rollOps(scene, g.cuts, g.delta, !g.solo) : g.tool === "slip" ? slipOps(scene, g.clip, g.delta) : slideOps(scene, g.clip, g.delta);
      const key = g.tool === "ripple" ? "timeline.say.rippled" : g.tool === "roll" ? "timeline.say.rolled" : g.tool === "slip" ? "timeline.say.slipped" : "timeline.say.slid";
      return { g: IDLE, fx: { ops, say: { key, values: { name, frames: Math.round(Math.abs(g.delta) / scene.frameTicks) } } } };
    }
    case "hdr": {
      if (g.part === "name") return { g: IDLE, fx: { menu: g.track } };
      const r = toggleTrack(scene, g.track, g.part);
      return { g: IDLE, fx: r };
    }
    case "tdrag": {
      const r = reorderTrack(scene, g.from, g.to);
      return { g: IDLE, fx: r ?? NONE };
    }
    case "marquee": {
      const [xa, xb] = [Math.min(g.x0, g.x1), Math.max(g.x0, g.x1)];
      const [ya, yb] = [Math.min(g.y0, g.y1), Math.max(g.y0, g.y1)];
      const row = (y: number) => rowAtY(view, clampN(y, RULER, 1e9));
      const hit = inRect(scene, xToTime(view, Math.max(xa, gut(view))), xToTime(view, xb), row(ya), row(yb));
      const ids = hit.map((i) => scene.id[i]!);
      const clips = groupReps(scene, hit).length; // a linked sound counts with its picture
      return { g: IDLE, fx: { select: { mode: e.shift || e.additive ? "add" : "set", ids }, say: { key: "timeline.say.selectedCount", values: { count: clips } } } };
    }
    default:
      return { g: IDLE, fx: NONE };
  }
}

/** Selection after applying an effect's select to the current one. */
export function applySelect(cur: ReadonlySet<string>, s: NonNullable<Effects["select"]>, scene?: Scene): Set<string> {
  // Linked clips are picked (and un-picked) together; without a scene (tests of the plain rules) ids are taken as given.
  const ids = scene ? [...expandLinks(scene, s.ids)] : s.ids;
  if (s.mode === "set") return new Set(ids);
  const next = new Set(cur);
  const off = s.mode === "toggle" && s.ids.length > 0 && s.ids.every((id) => cur.has(id));
  for (const id of ids) {
    if (off) next.delete(id);
    else next.add(id);
  }
  return next;
}

/** True when `next` lays out every clip exactly as `prev` did (same ids, tracks, times). A project update that changes nothing the gesture depends on
 *  (a thumbnail or a save arriving mid-drag rebuilds the scene) must not cancel the drag in progress. */
export function sameLayout(prev: Scene, next: Scene): boolean {
  if (prev === next) return true;
  if (prev.clipCount !== next.clipCount || prev.trackCount !== next.trackCount) return false;
  for (let i = 0; i < prev.clipCount; i++) {
    if (prev.id[i] !== next.id[i] || prev.tStart[i] !== next.tStart[i] || prev.tDur[i] !== next.tDur[i] || prev.clipTrack[i] !== next.clipTrack[i]) return false;
  }
  for (let t = 0; t < prev.trackCount; t++) if (prev.trackLocked[t] !== next.trackLocked[t] || prev.trackId[t] !== next.trackId[t] || prev.trackKind[t] !== next.trackKind[t]) return false;
  return true;
}
