/** Canvas painter for the timeline. `drawTimeline` allocates nothing per frame: typed arrays and constants only,
 *  one fillStyle per track pass (no paths: software rasterizers are slow on thousands of sub-rects), ruler labels cached by second. Only clips intersecting the viewport are touched (binary search per visible track). */
import { trimCues, slotLayout, CUE } from "./touch";
import { readColors, readToken } from "../theme/tokens";
import { CK_MUSIC, CK_OVERLAY, CK_PHOTO, CK_SOUND, CK_VIDEO, firstEndingAfter, TICKS_PER_SECOND, type Scene } from "./scene";
import { centreX, clipDetail, contentHeight, formatBadge, formatTick, gut, LANE, laneAt, laneH, laneY, MARKER_NAME_PPS, minorDivisions, NAME_MIN, RULER, tickStep, timeToX, type View } from "./view";
import { addTrackRect, eachJoin, joinSize } from "./hit";
import { BEAT_COLOUR, rulerLabelUnderMarker } from "./markers";
import { IND, SW, swTop, switchX, TOGGLES, togglesFor, type Toggle } from "./header";
import { formatSpeed } from "../inspector/speedModel";
import { CUE_MS } from "./commitCue";
import { mainTrack } from "./ripple";
import { pictureGaps } from "./gaps";
import { hintBelow, hintFoot } from "./hintSlot";
import { drawAudioHandles, drawAudioLines, newAudioPreview, type AudioPreview } from "./audioDraw";
import { drawFilmstrip, drawPoster, drawWaveform, type MediaLayer } from "./media-layer";

import type { SmartMarks } from "./smartMarksStore";

export interface Palette {
  bg: string; surface: string; line: string; lineStrong: string; fg: string; muted: string; accent: string;
  videoBody: string; videoTile: string; audioBody: string; audioWave: string; videoStrip: string; audioStrip: string;
  danger: string; accentInk: string;
  /** Clip name colour on a flat body of each kind (dark on a light body, white on a dark one: theme-aware). */
  videoInk: string; audioInk: string;
  /** r16 lane look: bodies of the other clip kinds, the music lane's own hue, the label colour (`--clip-ink`, 4.5:1 on every body in every theme), the chip behind a label (a light
   *  chip under dark ink, a dark one under light ink), the neutral placeholder of a thumbnail that has not arrived, and the quiet fill of the audio group's lanes. */
  photoBody: string; overlayBody: string; musicBody: string; musicStrip: string; clipInk: string; chipBg: string; tilePh: string; lane2: string;
}
export const DARK: Palette = {
  bg: "#08080a", surface: "#131316", line: "rgba(255,255,255,0.08)", lineStrong: "rgba(255,255,255,0.18)", fg: "#f4f4f6", muted: "#9a9aa6", accent: "#2de2d6",
  videoBody: "#17403f", videoTile: "#1d5654", videoStrip: "#2de2d6", audioBody: "#1c3a33", audioWave: "#5fd1a8", audioStrip: "#3ddc97",
  danger: "#ff6b6b", accentInk: "#04211f", videoInk: "#fff", audioInk: "#fff",
  photoBody: "#1f3c63", overlayBody: "#3d2f6e", musicBody: "#4a3716", musicStrip: "#f0b84a", clipInk: "#f4f4f6", chipBg: "rgba(0,0,0,0.62)", tilePh: "rgba(255,255,255,0.10)", lane2: "#1b1b20",
};
/** Black or white, whichever reads better on `bg` (a #rgb / #rrggbb / rgb() colour); white when it cannot be parsed. */
function inkOn(bg: string): string {
  let r = 0, g = 0, b = 0;
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(bg);
  if (hex) {
    const h = hex[1]!.length === 3 ? hex[1]!.replace(/./g, "$&$&") : hex[1]!;
    r = parseInt(h.slice(0, 2), 16); g = parseInt(h.slice(2, 4), 16); b = parseInt(h.slice(4, 6), 16);
  } else {
    const m = /^rgba?\(\s*(\d+)[ ,]+(\d+)[ ,]+(\d+)/i.exec(bg);
    if (!m) return "#fff";
    r = +m[1]!; g = +m[2]!; b = +m[3]!;
  }
  const lin = (c: number) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const L = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  return L > 0.3 ? "#0b1a18" : "#fff";
}
/** Reads the design tokens (theme/tokens.ts) so the canvas follows the active theme, including light and high contrast. */
export function paletteFromCss(el: Element): Palette {
  const root = el.ownerDocument.documentElement;
  const c = readColors(root);
  const get = (v: string, fb: string) => v || fb;
  const tok = (n: string, fb: string) => readToken(n, root) || fb; // clip hues are timeline-only tokens (tokens.css), not in COLOR_TOKENS
  const videoBody = tok("clip-video", "") || get(c.clip, DARK.videoBody), audioBody = tok("clip-audio", DARK.audioBody);
  const clipInk = tok("clip-ink", DARK.clipInk), darkInk = inkOn(clipInk) === "#fff"; // the ink is dark on the light theme's pale bodies
  return {
    photoBody: tok("clip-photo", DARK.photoBody), overlayBody: tok("clip-overlay", DARK.overlayBody), musicBody: tok("clip-music", DARK.musicBody), musicStrip: tok("clip-music-strip", DARK.musicStrip),
    clipInk, chipBg: darkInk ? "rgba(255,255,255,0.82)" : "rgba(0,0,0,0.62)", tilePh: darkInk ? "rgba(0,0,0,0.08)" : "rgba(255,255,255,0.10)", lane2: get(c["surface-2"], DARK.lane2),
    videoInk: inkOn(videoBody), audioInk: inkOn(audioBody),
    bg: get(c.bg, DARK.bg), surface: get(c.surface, DARK.surface), line: get(c.line, DARK.line), lineStrong: get(c["line-strong"], DARK.lineStrong),
    fg: get(c.fg, DARK.fg), muted: get(c.muted, DARK.muted), accent: get(c.accent, DARK.accent),
    videoBody, videoTile: get(c["accent-soft"], DARK.videoTile), videoStrip: get(c.accent, DARK.videoStrip),
    audioBody, audioWave: tok("clip-audio-wave", DARK.audioWave), audioStrip: tok("clip-audio-strip", DARK.audioStrip),
    danger: get(c.danger, DARK.danger), accentInk: get(c["accent-ink"], DARK.accentInk),
  };
}

/** Body colour of a clip by its kind (`CK_*`), and the colour of its placeholder pattern or waveform. */
export const bodyOf = (p: Palette, k: number): string => (k === CK_PHOTO ? p.photoBody : k === CK_OVERLAY ? p.overlayBody : k === CK_SOUND ? p.audioBody : k === CK_MUSIC ? p.musicBody : p.videoBody);
const tileOf = (p: Palette, k: number): string => (k === CK_MUSIC ? p.musicStrip : k === CK_SOUND ? p.audioWave : p.videoTile);

const labels = new Map<number, string>();
/** Ruler text for `sec`, cached (a few hundred distinct values at most): nothing is allocated per frame once seen. */
function label(sec: number, step: number, fps: number): string {
  const key = (Math.round(sec * 10) * 100000 + Math.round(step * 10) % 100000) * 128 + fps; // frames matter below one second a step (M5P-20)
  let s = labels.get(key);
  if (s === undefined) { if (labels.size > 2000) labels.clear(); s = formatTick(sec, step, fps); labels.set(key, s); }
  return s;
}

const FONT = '500 11px Inter, system-ui, sans-serif';
const HEAD_KEYLINE = "rgba(0,0,0,0.5)";
/** Corner radius of a clip (V-18) and the pixels left between neighbours on each side. */
const R = 6;
const speedLabels = new Map<number, string>();
/** "2×" for a clip whose speed is not 1 (cached by ratio: nothing allocated per frame once seen). */
/** The badge under a clip's name: its constant speed ("2x"), "ramp" for a speed ramp (M5A-24), or both ("2x ramp"). */
const NEST_LABELS = new Map<string, string>();
/** FD5-5: a nested clip carries a speaker mark (its inner sound is mixed in), before any fx label. Cached: no allocation once seen. */
function nestLabel(n: number, mk: number, nest: number): string {
  if (!nest) return fxLabel(n, mk);
  const key = `${n}:${mk}`;
  let s = NEST_LABELS.get(key);
  if (s === undefined) { s = n === 0 && mk === 0 ? "\u266A sound" : `\u266A ${fxLabel(n, mk)}`; NEST_LABELS.set(key, s); }
  return s;
}
function badgeLabel(scene: Scene, i: number): string {
  const sn = scene.speedNum[i]!, sd = scene.speedDen[i]!;
  return scene.ramped[i] ? (sn === sd ? "ramp" : `${speedLabel(sn, sd)} ramp`) : speedLabel(sn, sd);
}
function speedLabel(num: number, den: number): string {
  const key = num * 65536 + den;
  let s = speedLabels.get(key);
  if (s === undefined) { s = formatSpeed(num / den); if (speedLabels.size > 200) speedLabels.clear(); speedLabels.set(key, s); }
  return s;
}
const fxLabels = new Map<number, string>();
/** The effects / masks chip of a clip (lane R): "fx", "fx 3", "◐" (masked), "fx 2 ◐". Cached by counts. */
function fxLabel(fx: number, masks: number): string {
  const key = fx * 2 + (masks > 0 ? 1 : 0);
  let s = fxLabels.get(key);
  if (s === undefined) { s = [fx === 0 ? "" : fx === 1 ? "fx" : `fx ${fx}`, masks > 0 ? "◐" : ""].filter(Boolean).join(" "); fxLabels.set(key, s); }
  return s;
}
const nameWidths = new Map<string, number>();
function nameWidth(ctx: CanvasRenderingContext2D, name: string): number {
  let w = nameWidths.get(name);
  if (w === undefined) { w = ctx.measureText(name).width; if (nameWidths.size > 500) nameWidths.clear(); nameWidths.set(name, w); }
  return w;
}
const rtlNames = new Map<string, boolean>();
/** Words drawn on the canvas (M5 lane AN: the Hebrew UI). TimelineCanvas sets them from the catalogue on every render; English until then. */
const WORDS = { tapAdd: "Tap here to add media", addMedia: "Add media", drop: "Drop media here", dropShort: "Drop here", newTrack: "New track", addVideo: "+ Video", addAudio: "+ Audio" };
export function setCanvasWords(w: typeof WORDS): void { Object.assign(WORDS, w); }

/** M5 lane AN: a name the person typed (clip, marker, track) is drawn in its own direction, so a Hebrew or Arabic name keeps its punctuation
 *  at its end ("סבתא!" ends on the left), as dir="auto" does in HTML. The direction is that of the first strong letter; cached per name. */
function nameText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, max?: number): void {
  let rtl = rtlNames.get(text);
  if (rtl === undefined) { const m = /[A-Za-z\u00C0-\u024F\u0370-\u03FF\u0400-\u04FF]|[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/.exec(text); rtl = !!m && /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/.test(m[0]); if (rtlNames.size > 500) rtlNames.clear(); rtlNames.set(text, rtl); }
  const was = ctx.direction;
  if (rtl) ctx.direction = "rtl";
  if (max === undefined) ctx.fillText(text, x, y); else ctx.fillText(text, x, y, max);
  if (rtl) ctx.direction = was;
}
const fitted = new Map<string, string>();
/** `name` cut with an ellipsis to fit `room` px (cached by name and width: nothing is allocated per frame for a name that fits). */
function fitName(ctx: CanvasRenderingContext2D, name: string, room: number): string {
  if (nameWidth(ctx, name) <= room) return name;
  const key = `${Math.floor(room)}|${name}`;
  let s = fitted.get(key);
  if (s === undefined) {
    let n = name.length;
    while (n > 1 && ctx.measureText(`${name.slice(0, n)}…`).width > room) n--;
    s = `${name.slice(0, n)}…`;
    if (fitted.size > 500) fitted.clear();
    fitted.set(key, s);
  }
  return s;
}
/** Adds a rounded rectangle to the current path. Corners are quadratic curves (about half the work of `roundRect`'s arcs for a rasterizer, and at 4 px the eye cannot tell). */
function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  if (r < 1 || w < 12) { ctx.rect(x, y, w, h); return; } // a sliver of a clip has no visible corners: a plain rectangle is much cheaper to rasterize
  const x1 = x + w, y1 = y + h;
  ctx.moveTo(x + r, y);
  ctx.lineTo(x1 - r, y); ctx.quadraticCurveTo(x1, y, x1, y + r);
  ctx.lineTo(x1, y1 - r); ctx.quadraticCurveTo(x1, y1, x1 - r, y1);
  ctx.lineTo(x + r, y1); ctx.quadraticCurveTo(x, y1, x, y1 - r);
  ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}
const HANDLE = "#fff", GRIP = "rgba(0,0,0,0.5)";
/** Trim handle drawn width, and the clip width from which the duration chip shows (and the room it takes). */
const HANDLE_W = 10, HANDLE_W_TOUCH = 16, DUR_MIN_W = 150;
const durLabels = new Map<number, string>();
/** "4s", "1:05" for a clip's length, cached by tenth of a second. */
function durLabel(sec: number): string {
  const key = Math.round(sec * 10);
  let s = durLabels.get(key);
  if (s === undefined) { if (durLabels.size > 500) durLabels.clear(); s = formatBadge(sec); durLabels.set(key, s); }
  return s;
}
const FONT_CLIP = '600 11px Inter, system-ui, sans-serif';
const FONT_HEAD = '600 11px Inter, system-ui, sans-serif';
const TILE_W = 54;
const BAR = 3;

/** Editing state the painter shows on top of the scene. Plain mutable fields owned by the canvas; nothing here is project data. */
export interface Overlay {
  /** Per clip index: 1 = selected, 2 = selected and being dragged or trimmed (its body is not drawn; a ghost is). */
  selected: Uint8Array | null;
  /** Move preview: the clips, the shift in seconds, and the row of each ghost (parallel to `ghosts`; null = each clip's own track). */
  ghosts: number[] | null; ghostDSec: number; ghostTracks: number[] | null;
  /** Trim preview: clip index (-1 none), which edge, and the new boundary in seconds. */
  trimClip: number; trimEnd: boolean; trimSec: number; trimRight: number;
  /** Text on the move ghost instead of the clip name (slip / slide show their amount). */
  ghostLabel: string | null;
  /** Lane (row index, -1 none) a dragged clip or media card would land on: tinted. */
  lane: number;
  /** A media card is held over the place for a NEW track: 1 = above the first track, 2 = under the last (the painter draws an insertion line and a label). 0 = none. */
  newTrack: 0 | 1 | 2;
  marquee: { x0: number; y0: number; x1: number; y1: number } | null;
  /** Where a drag snapped or will drop (seconds): a thin guide line across the tracks. Null = none. */
  guideSec: number | null;
  /** Reordering tracks: the row being carried, the row it would land on, and the pointer y. Null = none. */
  trackDrag: { from: number; to: number; y: number } | null;
  /** A marker being dragged along the ruler: its id and where it would land (seconds). */
  markerDrag: { id: string; sec: number } | null;
  /** A volume line or fade handle being dragged: the clip and the values to show instead of the stored ones (`audioDraw.ts`). One record, mutated. */
  audio: AudioPreview;
  /** The commit cue (commitCue.ts): where an edit landed and when it started (`performance.now()`); `t0 < 0` = none. One record, mutated, never reallocated. */
  cue: { sec: number; t0: number; kind: string };
  /** A clip under a finger or the mouse button that has not become a drag yet (r16 PHONE-10): `clip` (-1 none). It is lit while held; no progress indicator. One record, mutated. */
  press: { clip: number };
  /** Audit 3 (O19): the transition buttons on the main track's cuts: 0 = not drawn (tests, read-only), 1 = mouse size, 2 = touch size. */
  joins: 0 | 1 | 2;
  /** M5 lane C (B0-15): the main track collapsed to equal slots while a clip is carried to a new place: `from` is the carried slot, `to` where it would land, `x` the finger. Null = none. */
  reorder: { track: number; clips: number[]; from: number; to: number; x: number; off?: number } | null;
  /** M5 lane C (MB-08): a clip edge the pen hovers over (the trim handle it would grab): clip index (-1 none) and which edge. One record, mutated. */
  hover: { clip: number; end: boolean };
  /** Lane AQ round 2: what "Split into scenes" / "Remove silent parts" found, marked on the clip before Apply (`smartMarksStore.ts`). Null = none. */
  smart: SmartMarks | null;
}
/** How long a touch must rest on a clip to pick it up (the canvas's long-press timer). */
export const PICKUP_MS = 250;
export const newOverlay = (): Overlay => ({ selected: null, ghosts: null, ghostDSec: 0, ghostTracks: null, trimClip: -1, trimEnd: false, trimSec: 0, trimRight: -1, ghostLabel: null, lane: -1, newTrack: 0, marquee: null, guideSec: null, trackDrag: null, markerDrag: null, press: { clip: -1 }, joins: 0, reorder: null, hover: { clip: -1, end: false }, cue: { sec: 0, t0: -1, kind: "" }, audio: newAudioPreview(), smart: null });

const NO_UI: Overlay = newOverlay();

export interface DrawStats { clipsDrawn: number; tracksDrawn: number; /** Ruler time labels left out because a marker sits there (UX r17, a test hook). */ labelsHidden?: number;
  /** The "Drop media here" zone as "x,y,w,h" in css px, "" when not drawn (M2.1-UX-34 a, a test hook). */ dropZone?: string }

/** Marker name widths in px at `FONT`, measured once per name (the ruler asks for them on every paint; not per frame of playback). */
const markerWidths = new Map<string, number>();
/** The context `markerWidthOf` measures with: set once per paint, so the ruler hands the same function every time (no closure per label). */
let markerCtx: CanvasRenderingContext2D | null = null;
const markerWidthOf = (name: string): number => (markerCtx ? markerNameWidth(markerCtx, name) : 0);
function markerNameWidth(ctx: CanvasRenderingContext2D, name: string): number {
  let w = markerWidths.get(name);
  if (w === undefined) {
    const was = ctx.font;
    ctx.font = FONT; w = ctx.measureText(name).width; ctx.font = was;
    if (markerWidths.size > 256) markerWidths.clear();
    markerWidths.set(name, w);
  }
  return w;
}

/** `dpr` is applied via setTransform; callers pass the device pixel ratio the backing store was sized with. The playhead is NOT drawn here: it lives on its
 *  own layer (`drawPlayheadStrip`), so playback moves it without repainting clips, ruler and thumbnails. `playheadSec` only keeps ruler labels clear of its head. */
export function drawTimeline(ctx: CanvasRenderingContext2D, scene: Scene, v: View, playheadSec: number, dpr: number, p: Palette, stats: DrawStats, ui: Overlay = NO_UI, media?: MediaLayer) {
  const W = v.width, H = v.height;
  const labIn = ui.joins === 2 ? HANDLE_W_TOUCH + 4 : 14; // a clip's name starts clear of its trim handle (wider on touch, N3)
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  media?.setStyle(p, dpr);
  media?.beginFrame(v, performance.now());
  ctx.fillStyle = p.surface;
  ctx.fillRect(0, 0, W, H);

  const t0 = (v.scrollX - 0) / v.pps; // time at the first pixel right of the headers
  const t1 = t0 + (W - gut(v)) / v.pps;
  const firstTrack = Math.max(0, laneAt(v, v.scrollY));
  const lastTrack = Math.min(scene.trackCount - 1, laneAt(v, v.scrollY + H - RULER));
  let drawn = 0;
  const sel = ui.selected;
  const mainT = mainTrack(scene);

  // The audio group (r16): a quiet tint on its lanes and a firm line where the pictures end, so the two groups read apart at a glance.
  for (let t = firstTrack; t <= lastTrack; t++) {
    if (scene.trackKind[t] !== 1) continue;
    ctx.fillStyle = p.lane2; ctx.fillRect(gut(v), laneY(v, t), W - gut(v), laneH(v, t) - 1);
  }
  for (let t = Math.max(1, firstTrack); t <= lastTrack; t++) {
    if (scene.trackKind[t] !== 1 || scene.trackKind[t - 1] === 1) continue;
    ctx.fillStyle = p.lineStrong; ctx.fillRect(0, laneY(v, t) - 2, W, 2);
  }
  // A8: with the centred playhead the view may scroll before 0:00; that lead is a plain, hatched "before the start" band with a firm line at 0:00, so it reads as
  // intentional and not as a broken timeline.
  if (v.centre && v.scrollX < 0) {
    const x0 = gut(v), x1 = Math.min(W, gut(v) - v.scrollX), top = RULER, bot = Math.min(H, laneY(v, lastTrack) + laneH(v, lastTrack));
    if (x1 > x0 && bot > top) {
      ctx.save();
      ctx.beginPath(); ctx.rect(x0, top, x1 - x0, bot - top); ctx.clip();
      ctx.fillStyle = p.surface; ctx.globalAlpha = 0.72; ctx.fillRect(x0, top, x1 - x0, bot - top);
      ctx.globalAlpha = 0.35; ctx.strokeStyle = p.line; ctx.lineWidth = 1; ctx.beginPath();
      for (let x = x0 - (bot - top); x < x1; x += 10) { ctx.moveTo(x, bot); ctx.lineTo(x + (bot - top), top); }
      ctx.stroke();
      ctx.restore();
      ctx.fillStyle = p.lineStrong; ctx.fillRect(x1 - 1, top, 1, bot - top);
    }
  }
  // Lane separators; a lane without clips gets a faint dashed outline (it takes drops and pastes).
  ctx.fillStyle = p.line;
  for (let t = firstTrack; t <= lastTrack; t++) {
    ctx.fillRect(gut(v), laneY(v, t) + laneH(v, t) - 1, W - gut(v), 1);
  }
  ctx.save();
  ctx.strokeStyle = p.lineStrong; ctx.globalAlpha = 0.55; ctx.lineWidth = 1; ctx.setLineDash([5, 4]);
  for (let t = firstTrack; t <= lastTrack; t++) {
    if (scene.trackFirst[t] !== scene.trackFirst[t + 1]) continue;
    const y = laneY(v, t), h = laneH(v, t), pad = h < LANE ? 3 : 5; // a thin lane (round 9) keeps a slimmer inset
    ctx.beginPath(); rr(ctx, gut(v) + 8.5, y + pad + 0.5, W - gut(v) - 17, h - 2 * pad - 2, 6); ctx.stroke();
  }
  ctx.restore();

  // Clips, one batch per kind: fills share a fillStyle, tiles/waveforms are a single path each.
  for (let t = firstTrack; t <= lastTrack; t++) {
    const audio = scene.trackKind[t] === 1;
    const y = laneY(v, t), h = laneH(v, t), thin = h < LANE; // round 9: a side lane is THIN once the lanes do not fit (name and waveform only)
    const lo = scene.trackFirst[t]!, hi = scene.trackFirst[t + 1]!;
    let i = firstEndingAfter(scene, lo, hi, t0);
    if (!scene.trackLive[t]) ctx.globalAlpha = 0.38; // muted, hidden, or silenced by another track's solo: faded, still editable
    // Pass 1: bodies (rounded), one path per kind in the lane: a picture lane holds video and stills (the main track) or overlays, an audio lane camera sound and music.
    const first = i;
    let last = first;
    while (last < hi && scene.start[last]! < t1) last++;
    const k0 = audio ? CK_SOUND : t === mainT ? CK_VIDEO : CK_OVERLAY, k1 = audio ? CK_MUSIC : t === mainT ? CK_PHOTO : CK_OVERLAY;
    for (let pass = 0; pass < (k0 === k1 ? 1 : 2); pass++) {
      const kind = pass === 0 ? k0 : k1;
      ctx.beginPath();
      for (i = first; i < last; i++) {
        if (k0 !== k1 && scene.clipKind[i] !== kind) continue;
        const x = timeToX(v, scene.start[i]!) + 1;
        const w = Math.max(1, (scene.end[i]! - scene.start[i]!) * v.pps - 2);
        const x0 = x < gut(v) ? gut(v) : x;
        const x1 = Math.min(W, x + w);
        if (x1 <= x0) continue;
        drawn++;
        if (sel !== null && sel[i] === 2) continue; // being dragged or trimmed: its ghost is drawn instead
        rr(ctx, x0, y + 3, x1 - x0, h - 7, R);
      }
      ctx.fillStyle = bodyOf(p, kind);
      ctx.fill();
    }
    // Pass 2: filmstrip tiles (video) or waveform bars (audio) as one path, only when readable.
    for (i = first; i < last; i++) {
      const x = timeToX(v, scene.start[i]!) + 1;
      const w = (scene.end[i]! - scene.start[i]!) * v.pps - 2;
      if (clipDetail(w) === "block") continue;
      if (sel !== null && sel[i] === 2) continue;
      const a = x < gut(v) ? gut(v) : x;
      const b = Math.min(W, x + w);
      if (media) { // real waveform / filmstrip from cached tiles (media-layer.ts), clipped to the rounded body
        ctx.save();
        ctx.beginPath(); rr(ctx, a, y + 3, b - a, h - 7, R); ctx.clip();
        if (audio) { if (scene.reversed[i]) ctx.globalAlpha = (scene.trackLive[t] ? 1 : 0.38) * 0.3; drawWaveform(ctx, media, scene, i, x, a, b, y, v, p, h); }
        else if (!thin) drawFilmstrip(ctx, media, scene, i, x, a, b, y, v, p);
        ctx.restore();
        continue;
      }
      ctx.fillStyle = tileOf(p, scene.clipKind[i]!);
      ctx.globalAlpha = (scene.trackLive[t] ? 1 : 0.38) * (audio && scene.reversed[i] ? 0.3 : 1);
      if (audio) {
        const mid = y + 3 + (h - 7) / 2;
        // Deterministic pseudo waveform (placeholder) anchored to the clip so it does not shimmer while scrolling.
        let k = Math.ceil((a - x) / BAR);
        for (let bx = x + k * BAR; bx < b; bx += BAR, k++) {
          const amp = 3 + (h < LANE ? 4 : 10) * Math.abs(Math.sin((k + i * 13) * 0.61) * Math.sin((k + i) * 0.17 + 1));
          ctx.fillRect(bx, mid - amp, 2, amp * 2);
        }
      } else if (!thin) {
        const ty = y + 3, th = h - 7;
        const k = Math.ceil((a - x) / TILE_W);
        for (let bx = x + k * TILE_W; bx + 2 < b; bx += TILE_W) ctx.fillRect(bx, ty, Math.min(TILE_W, b - bx) - 1, th);
      }
    }
    ctx.globalAlpha = scene.trackLive[t] ? 1 : 0.38;
    // Pass 3 (r14): a name chip at the top-left (a dark rounded pill, so the picture under it stays readable in every theme), plus a duration chip at the top-right
    // of wide clips. Chips are one path per lane and the labels are cached strings: nothing is allocated per frame once seen.
    ctx.font = FONT_CLIP;
    ctx.textBaseline = "top";
    const nameY = thin ? Math.round((h - 17) / 2) : 8; // a thin lane centres its name chip
    const nameMin = thin ? 40 : NAME_MIN; // audit 5 (S15): a thin lane has only the name to show, so a 3 s title at a zoomed-out 17 px/s still says its words
    ctx.beginPath();
    for (i = first; i < last; i++) {
      const x = timeToX(v, scene.start[i]!) + 1, w = (scene.end[i]! - scene.start[i]!) * v.pps - 2;
      if (w < nameMin || (sel !== null && sel[i] === 2)) continue;
      const tx = (x < gut(v) ? gut(v) : x) + labIn; // clear of the trim handle
      const xr = Math.min(W, x + w), dw0 = w >= DUR_MIN_W ? nameWidth(ctx, durLabel(scene.end[i]! - scene.start[i]!)) + 10 : 0, room = xr - tx - (dw0 > 0 && xr - 14 - dw0 > tx ? dw0 + 14 : 0) - 4; // M5F-18: the visible edge, and the length badge keeps its place: the name gives way first
      if (room > 24) rr(ctx, tx - 5, y + nameY, nameWidth(ctx, fitName(ctx, scene.name[i]!, room)) + 10, 17, 5);
      if (w >= DUR_MIN_W) { const dw = nameWidth(ctx, durLabel(scene.end[i]! - scene.start[i]!)) + 10, rx = Math.min(W, x + w) - 14; if (rx - dw > tx) rr(ctx, rx - dw + 5, y + nameY, dw, 17, 5); }
    }
    ctx.fillStyle = p.chipBg; ctx.fill();
    ctx.fillStyle = p.clipInk;
    for (i = first; i < last; i++) {
      const x = timeToX(v, scene.start[i]!) + 1, w = (scene.end[i]! - scene.start[i]!) * v.pps - 2;
      if (w < nameMin || (sel !== null && sel[i] === 2)) continue;
      const tx = (x < gut(v) ? gut(v) : x) + labIn; // clear of the trim handle
      const xr = Math.min(W, x + w), dw0 = w >= DUR_MIN_W ? nameWidth(ctx, durLabel(scene.end[i]! - scene.start[i]!)) + 10 : 0, room = xr - tx - (dw0 > 0 && xr - 14 - dw0 > tx ? dw0 + 14 : 0) - 4; // M5F-18: the visible edge, and the length badge keeps its place: the name gives way first
      if (room > 24) nameText(ctx, fitName(ctx, scene.name[i]!, room), tx, y + nameY + 3);
      if (w >= DUR_MIN_W) { const dl = durLabel(scene.end[i]! - scene.start[i]!), dw = nameWidth(ctx, dl) + 10, rx = Math.min(W, x + w) - 14; if (rx - dw > tx) ctx.fillText(dl, rx - dw + 10, y + nameY + 3); }
    }
    // Speed badge (bottom left, under the name): only clips that do not play at 1x.
    for (i = thin ? last : first; i < last; i++) { // a thin lane has no row for badges under the name
      const sn = scene.speedNum[i]!, sd = scene.speedDen[i]!;
      if (sn === sd && !scene.ramped[i]) continue;
      const x = timeToX(v, scene.start[i]!) + 1;
      const w = (scene.end[i]! - scene.start[i]!) * v.pps - 2;
      const tx = (x < gut(v) ? gut(v) : x) + labIn; // clear of the trim handle
      const room = x + w - tx - 6;
      if (room < 30 || (sel !== null && sel[i] === 2)) continue;
      const text = badgeLabel(scene, i);
      const tw = Math.min(room, nameWidth(ctx, text));
      ctx.fillStyle = p.chipBg;
      ctx.beginPath(); rr(ctx, tx - 5, y + h - 25, tw + 10, 17, 5); ctx.fill();
      ctx.fillStyle = p.clipInk;
      ctx.fillText(text, tx, y + h - 22, room);
    }
    // Effects and masks mark (lane R): "fx", "fx 3" and a half-disc for masks, after the speed badge, so a clip with a look or a key shows it
    // without opening it. Dimmed while every effect is switched off. Labels are cached strings: nothing allocated per frame once seen.
    if (!audio && !thin) {
      for (i = first; i < last; i++) {
        const n = scene.fx[i]!, mk = scene.masks[i]!, nest = scene.nested[i] === 1 ? 1 : 0;
        if (n === 0 && mk === 0 && nest === 0) continue;
        if (sel !== null && sel[i] === 2) continue;
        const x = timeToX(v, scene.start[i]!) + 1;
        const w = (scene.end[i]! - scene.start[i]!) * v.pps - 2;
        let tx = (x < gut(v) ? gut(v) : x) + labIn; // clear of the trim handle
        const sn = scene.speedNum[i]!, sd = scene.speedDen[i]!;
        if (sn !== sd || scene.ramped[i]) tx += nameWidth(ctx, badgeLabel(scene, i)) + 16; // after the speed badge
        const room = x + w - tx - 6;
        const text = nestLabel(n, mk, nest);
        const tw = nameWidth(ctx, text);
        if (room < tw) {
          // M5F-12: a clip too narrow for the "fx" chip still shows a dot (dimmed while every effect is off), centred on its bottom edge.
          if (w >= 8) {
            const cx = Math.max(x < gut(v) ? gut(v) + 3 : x + 3, x + w / 2);
            ctx.globalAlpha = n > 0 && scene.fxOn[i] === 0 && mk === 0 && !nest ? 0.5 : 1;
            ctx.fillStyle = p.bg; ctx.beginPath(); ctx.arc(cx, y + h - 13, 4.5, 0, 6.2832); ctx.fill();
            ctx.fillStyle = p.accent; ctx.beginPath(); ctx.arc(cx, y + h - 13, 3, 0, 6.2832); ctx.fill();
            ctx.globalAlpha = 1;
          }
          continue;
        }
        ctx.globalAlpha = n > 0 && scene.fxOn[i] === 0 && mk === 0 && !nest ? 0.5 : 1;
        ctx.fillStyle = p.chipBg;
        ctx.beginPath(); rr(ctx, tx - 5, y + h - 25, tw + 10, 17, 5); ctx.fill();
        ctx.fillStyle = p.clipInk;
        ctx.fillText(text, tx, y + h - 22);
        ctx.globalAlpha = 1;
      }
    }
    // Transition mark (UX-7): a bow-tie across the cut where a clip's transition in plays (as wide as the transition, at least 16 px), so it shows without opening the clip.
    if (!audio) {
      for (i = first; i < last; i++) {
        const tr = scene.transition[i]!;
        if (!(tr > 0)) continue;
        const cx = timeToX(v, scene.start[i]!) + 1;
        const half = Math.max(8, Math.min(Math.max(8, (scene.end[i]! - scene.start[i]!) * v.pps / 2), (tr * v.pps) / 2));
        if (cx + half < gut(v) || cx - half > W) continue;
        const cy = y + h / 2, bt = Math.min(11, h / 2 - 4);
        ctx.globalAlpha = 0.9;
        ctx.fillStyle = p.accent;
        ctx.beginPath(); ctx.moveTo(cx - half, cy - bt); ctx.lineTo(cx + half, cy + bt); ctx.lineTo(cx + half, cy - bt); ctx.lineTo(cx - half, cy + bt); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = p.bg; ctx.lineWidth = 1.5; ctx.stroke();
        ctx.globalAlpha = 1;
      }
    }
    // Audit 3 (O19): a small button on each bare cut of the main track (CapCut's square between two clips): a tap opens the Transition tab there.
    if (!audio && t === mainT && ui.joins) {
      const cy = y + h / 2;
      eachJoin(scene, v, sel, ui.joins === 2, W, (right, x, room) => {
        if (scene.transition[right]! > 0) return;
        const s2 = joinSize(room, ui.joins === 2).draw; // its bow-tie is drawn (above) and is the same target
        ctx.fillStyle = p.chipBg;
        ctx.beginPath(); rr(ctx, x - s2 / 2, cy - s2 / 2, s2, s2, 4); ctx.fill();
        ctx.strokeStyle = p.clipInk; ctx.lineWidth = 1.5; ctx.stroke();
        const a = Math.max(3, s2 / 2 - 5);
        ctx.beginPath(); ctx.moveTo(x - a, cy - a); ctx.lineTo(x + a, cy + a); ctx.lineTo(x + a, cy - a); ctx.lineTo(x - a, cy + a); ctx.closePath(); ctx.stroke();
      });
    }
    if (audio) drawAudioLines(ctx, scene, v, W, y, h, first, last, sel, ui.audio, thin); // the volume line and the fade ramps (r16); a thin lane squeezes them in without handles (the Volume tool sets them)
    ctx.globalAlpha = 1;
    // Pass 4: a locked lane is veiled (dimmed like a muted one); selection (r14): a 3 px accent border all round and white trim handles at both ends (the grab zone is wider than the
    // drawn handle: 16 px mouse, 44 px touch, see hit.ts). One path per layer for every selected clip of the lane, so "select all" on a busy timeline costs a handful of draw calls.
    if (scene.trackLocked[t]) { ctx.globalAlpha = 0.42; ctx.fillStyle = p.bg; ctx.fillRect(gut(v), y, W - gut(v), h - 1); ctx.globalAlpha = 1; }
    // Grouped clips (T2-01): a dashed accent outline round each member, so a group reads as one at a glance (selected members also get the solid border).
    if (scene.group.length > 0) {
      let g = 0;
      ctx.beginPath();
      for (i = first; i < last; i++) {
        if (!scene.group[i] || (sel !== null && sel[i] === 2)) continue;
        const x = timeToX(v, scene.start[i]!) + 1, w = Math.max(1, (scene.end[i]! - scene.start[i]!) * v.pps - 2);
        rr(ctx, x + 0.5, y + 1.5, w - 1, h - 4, R); g++;
      }
      if (g > 0) { ctx.setLineDash([6, 4]); ctx.strokeStyle = p.accent; ctx.lineWidth = 1.5; ctx.stroke(); ctx.setLineDash([]); }
    }
    if (sel !== null) {
      let n = 0;
      ctx.beginPath();
      for (i = first; i < last; i++) {
        if (sel[i] !== 1) continue;
        const x = timeToX(v, scene.start[i]!) + 1, w = Math.max(1, (scene.end[i]! - scene.start[i]!) * v.pps - 2);
        rr(ctx, x, y + 3, w, h - 7, R); n++;
      }
      if (n > 0) {
        const handles = n <= 24; // "select all" on a busy lane: the wash and the border only
        ctx.strokeStyle = p.bg; ctx.lineWidth = 5; ctx.stroke(); // a keyline round the accent border: it stands off a pale or a busy thumbnail in every theme (no wash over the picture)
        ctx.beginPath();
        for (i = first; i < last; i++) {
          if (sel[i] !== 1) continue;
          const x = timeToX(v, scene.start[i]!) + 1, w = Math.max(1, (scene.end[i]! - scene.start[i]!) * v.pps - 2);
          rr(ctx, x + 1.5, y + 4.5, w - 3, h - 10, R - 1);
        }
        ctx.strokeStyle = p.accent; ctx.lineWidth = 3; ctx.stroke();
        if (handles) {
          // Audit 6 (N3: "the trim handle is a thin bar of about 6 px; by thumb I scrub instead"): on touch the drawn handle is 16 px, CapCut's size, so the
          // 44 px grab zone (hit.ts) has a mark a thumb can aim at; the mouse keeps 10 px.
          const hw = ui.joins === 2 ? HANDLE_W_TOUCH : HANDLE_W, minW = hw * 3;
          ctx.beginPath();
          for (i = first; i < last; i++) {
            if (sel[i] !== 1) continue;
            const x = timeToX(v, scene.start[i]!) + 1, w = (scene.end[i]! - scene.start[i]!) * v.pps - 2;
            if (w >= minW) { rr(ctx, x + 1, y + 3, hw, h - 7, 4); rr(ctx, x + w - 1 - hw, y + 3, hw, h - 7, 4); }
          }
          ctx.fillStyle = HANDLE; ctx.fill();
          ctx.beginPath();
          const gh = Math.min(18, h - 12), gy = y + (h - gh) / 2;
          for (i = first; i < last; i++) {
            if (sel[i] !== 1) continue;
            const x = timeToX(v, scene.start[i]!) + 1, w = (scene.end[i]! - scene.start[i]!) * v.pps - 2;
            if (w >= minW) { ctx.rect(x + 1 + (hw - 2) / 2, gy, 2, gh); ctx.rect(x + w - 1 - hw + (hw - 2) / 2, gy, 2, gh); }
          }
          ctx.fillStyle = GRIP; ctx.fill();
        }
        for (i = first; i < last; i++) {
          if (sel[i] !== 1 || scene.keys.size === 0) continue;
          const x = timeToX(v, scene.start[i]!) + 1, w = Math.max(1, (scene.end[i]! - scene.start[i]!) * v.pps - 2);
          const keys = w >= 60 ? scene.keys.get(i) : undefined; // keyframe diamonds on the selected clip (skipped when it is too narrow to read)
          if (!keys) continue;
          ctx.fillStyle = "#fff"; ctx.strokeStyle = p.accent; ctx.lineWidth = 1.5;
          const cy = thin ? y + h / 2 : y + h - 13, r = thin ? 4.5 : 5.5;
          for (const k of keys) {
            const kx = timeToX(v, k);
            if (kx < Math.max(gut(v), x) || kx > Math.min(W, x + w)) continue;
            ctx.beginPath(); ctx.moveTo(kx, cy - r); ctx.lineTo(kx + r, cy); ctx.lineTo(kx, cy + r); ctx.lineTo(kx - r, cy); ctx.closePath(); ctx.fill(); ctx.stroke();
          }
        }
      }
    }
    if (audio && !thin && sel !== null && !scene.trackLocked[t]) drawAudioHandles(ctx, scene, v, W, y, first, last, sel, ui.audio, FONT_CLIP); // fade handles on the top edge, over the selection border
  }

  // Gaps in the picture (r15): where no video clip plays the export is black, so the main track shows those stretches hatched, never as plain empty lane.
  const main = mainTrack(scene);
  if (main >= firstTrack && main <= lastTrack) {
    const gaps = pictureGaps(scene), y = laneY(v, main);
    let ink = false;
    for (let n = 0; n < gaps.length; n++) {
      const g = gaps[n]!;
      if (g.end <= t0 || g.start >= t1) continue;
      const x0 = Math.max(gut(v), timeToX(v, g.start)), x1 = Math.min(W, timeToX(v, g.end));
      if (x1 - x0 < 3) continue;
      if (!ink) { ctx.save(); ctx.strokeStyle = p.muted; ctx.lineWidth = 1; ctx.globalAlpha = 0.5; ink = true; }
      ctx.save(); ctx.beginPath(); ctx.rect(x0, y + 3, x1 - x0, LANE - 7); ctx.clip();
      ctx.beginPath();
      for (let hx = x0 - LANE; hx < x1; hx += 9) { ctx.moveTo(hx, y + LANE - 4); ctx.lineTo(hx + LANE, y + 3); }
      ctx.stroke(); ctx.restore();
    }
    if (ink) ctx.restore();
  }

  // Drop zone (r14): a soft invitation under the tracks while the project is thin (video and its sound, at most two tracks in use); a drop or paste still lands where it always did.
  stats.dropZone = "";
  if (scene.clipCount > 0) {
    let used = 0;
    for (let t = 0; t < scene.trackCount && used < 3; t++) if (scene.trackFirst[t] !== scene.trackFirst[t + 1]) used++;
    const zy = laneY(v, scene.trackCount) + 10 + hintBelow(), zh = Math.min(H - zy - 10 - hintFoot(), 84); // the first-run hint, when it is there, keeps its row above
    // M2.1-UX-34 (a): with the centred playhead (phone) the zone starts right of the line, so neither the line nor the empty lead before 0 cuts it.
    const zx = v.centre ? Math.max(gut(v), centreX(v)) + 12 : gut(v) + 12, zw = W - zx - 12;
    if (used <= 2 && zh >= 44 && zw >= 96) {
      stats.dropZone = `${Math.round(zx)},${Math.round(zy)},${Math.round(zw)},${Math.round(zh)}`;
      ctx.save();
      ctx.strokeStyle = p.lineStrong; ctx.globalAlpha = 0.6; ctx.lineWidth = 1; ctx.setLineDash([6, 5]);
      ctx.beginPath(); rr(ctx, zx + 0.5, zy + 0.5, zw - 1, zh - 1, 8); ctx.stroke();
      ctx.setLineDash([]); ctx.globalAlpha = 1;
      ctx.fillStyle = p.muted; ctx.font = FONT; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      const cx = zx + zw / 2, cy = zy + zh / 2;
      // M5 B0-22: nothing can be dropped on a touch-only device (no mouse that hovers): the zone says what to do there. M5 lane N (M5A-26, Michal:
      // "Tap + ... where is the +?"): the zone itself is the button there (a tap opens the picker, TimelineCanvas), with the drawn "+" like the mouse's.
      const touchOnly = typeof matchMedia === "function" && matchMedia("(hover: none) and (pointer: coarse)").matches && matchMedia("(any-hover: none)").matches;
      const [long, short] = touchOnly ? [WORDS.tapAdd, WORDS.addMedia] : [WORDS.drop, WORDS.dropShort];
      const label = ctx.measureText(long).width + 40 <= zw ? long : short;
      ctx.fillText(label, cx + 8, cy);
      {
        ctx.strokeStyle = p.muted; ctx.lineWidth = 1.5;
        const tw = ctx.measureText(label).width, px = cx - tw / 2 - 4;
        ctx.beginPath(); ctx.moveTo(px - 5, cy); ctx.lineTo(px + 5, cy); ctx.moveTo(px, cy - 5); ctx.lineTo(px, cy + 5); ctx.stroke();
      }
      ctx.restore();
    }
  }

  if (ui.smart !== null) drawSmartMarks(ctx, v, p, scene, ui.smart);

  // Drag and trim previews (drawn under the sticky gutter and ruler).
  if (ui.lane >= 0 && ui.lane < scene.trackCount) {
    ctx.save(); ctx.globalAlpha = 0.14; ctx.fillStyle = p.accent; ctx.fillRect(gut(v), laneY(v, ui.lane), v.width - gut(v), laneH(v, ui.lane) - 1); ctx.restore();
  }
  if (ui.newTrack !== 0) { // an insertion line where the new track will appear, with its name
    const ny = Math.round(ui.newTrack === 1 ? RULER - v.scrollY + 1 : laneY(v, scene.trackCount) + 1);
    ctx.save(); ctx.fillStyle = p.accent; ctx.fillRect(gut(v), ny - 1, W - gut(v), 3);
    ctx.font = FONT_HEAD; const label = WORDS.newTrack, lw = ctx.measureText(label).width + 16, lx = gut(v) + 12, ly = ui.newTrack === 1 ? ny + 3 : ny - 24;
    rr(ctx, lx, ly, lw, 21, 10.5); ctx.fill();
    ctx.fillStyle = p.accentInk; ctx.textAlign = "left"; ctx.textBaseline = "middle"; ctx.fillText(label, lx + 8, ly + 11); ctx.restore();
  }
  if (ui.ghosts !== null) {
    const many = ui.ghosts.length > 16; // dragging a big selection: plain boxes (no names, no rounding, no pictures), the cost stays flat
    // M5P-52: a faint slot stays where each carried clip was, so the person sees what moves and where it came from.
    for (let n = 0; n < ui.ghosts.length; n++) { const i = ui.ghosts[n]!; slot(ctx, v, p, scene.clipTrack[i]!, scene.start[i]!, scene.end[i]!, many); }
    for (let n = 0; n < ui.ghosts.length; n++) {
      const i = ui.ghosts[n]!;
      // A lane change gives each ghost its own row (clips of the other kind, like a linked sound, stay on their track).
      const tr = ui.ghostTracks !== null ? ui.ghostTracks[n]! : scene.clipTrack[i]!;
      const dur = scene.end[i]! - scene.start[i]!;
      const lifted = !many && ui.ghostLabel === null; // a move carries the real clip (its pictures or waveform, a shadow, 90 %); slip / slide keep their plain box
      ghost(ctx, v, p, tr, scene.start[i]! + ui.ghostDSec, scene.end[i]! + ui.ghostDSec, tr >= scene.trackCount || scene.trackKind[tr] === 1, many ? "" : ui.ghostLabel ?? `${scene.name[i]} · ${formatBadge(dur)}`, many, scene.clipKind[i]!, lifted ? media : undefined, scene, i, false, lifted);
    }
  }
  if (ui.trimClip >= 0) {
    const i = ui.trimClip;
    const a = ui.trimEnd ? scene.start[i]! : ui.trimSec, b = ui.trimEnd ? ui.trimSec : scene.end[i]!;
    ghost(ctx, v, p, scene.clipTrack[i]!, a, b, scene.trackKind[scene.clipTrack[i]!] === 1, `${scene.name[i]} · ${formatBadge(b - a)}`, false, scene.clipKind[i]!, media, scene, i);
    const L = scene.link[i]; // linked partners follow the edge by the same amount (their bodies are hidden by the selection flag 2)
    if (L) {
      const d = ui.trimSec - (ui.trimEnd ? scene.end[i]! : scene.start[i]!);
      for (let k = 0; k < scene.link.length; k++) {
        if (k === i || scene.link[k] !== L) continue;
        const ka = ui.trimEnd ? scene.start[k]! : scene.start[k]! + d, kb = ui.trimEnd ? scene.end[k]! + d : scene.end[k]!;
        if (kb > ka) ghost(ctx, v, p, scene.clipTrack[k]!, ka, kb, scene.trackKind[scene.clipTrack[k]!] === 1, `${scene.name[k]} · ${formatBadge(kb - ka)}`, false, scene.clipKind[k]!, media, scene, k);
      }
    }
    if (ui.trimRight >= 0) ghost(ctx, v, p, scene.clipTrack[ui.trimRight]!, ui.trimSec, scene.end[ui.trimRight]!, scene.trackKind[scene.clipTrack[ui.trimRight]!] === 1, "", false, scene.clipKind[ui.trimRight]!, media, scene, ui.trimRight); // a seam: the right clip follows the boundary
  }

  if (ui.press.clip >= 0 && ui.press.clip < scene.clipCount) { // r16 PHONE-10: the clip under a finger answers at once (a light wash and a keyline)
    const i = ui.press.clip, tr = scene.clipTrack[i]!, y = laneY(v, tr), lh = laneH(v, tr);
    const x = timeToX(v, scene.start[i]!) + 1, w = Math.max(1, (scene.end[i]! - scene.start[i]!) * v.pps - 2);
    const a = Math.max(x, gut(v)), b = Math.min(x + w, W);
    if (b > a) {
      ctx.save(); ctx.beginPath(); rr(ctx, a, y + 3, b - a, lh - 7, R);
      ctx.globalAlpha = 0.22; ctx.fillStyle = "#fff"; ctx.fill();
      ctx.globalAlpha = 0.9; ctx.strokeStyle = p.accent; ctx.lineWidth = 2; ctx.stroke();
      ctx.restore();
    }
  }

  if (ui.hover.clip >= 0 && ui.hover.clip < scene.clipCount) { // MB-08: a pen hovering over a clip edge: the handle it would grab lights up
    const i = ui.hover.clip, tr = scene.clipTrack[i]!, y = laneY(v, tr), lh = laneH(v, tr);
    const hx = Math.round(timeToX(v, ui.hover.end ? scene.end[i]! : scene.start[i]!));
    if (hx >= gut(v) && hx <= W) { ctx.save(); ctx.globalAlpha = 0.95; ctx.fillStyle = p.accent; ctx.fillRect(ui.hover.end ? hx - 4 : hx, y + 3, 4, lh - 7); ctx.restore(); }
  }
  if (ui.reorder !== null) drawReorder(ctx, scene, v, p, ui.reorder, media, W);
  else if (v.compact && ui.ghosts === null && ui.trimClip < 0 && ui.marquee === null && ui.selected !== null) { // B0-5: a selected clip's edge is off screen: a 44 px button at that side brings it in reach
    for (const c of trimCues(scene, v, ui.selected)) {
      const x = c.side === "right" ? W - CUE : gut(v);
      ctx.save(); ctx.globalAlpha = 0.92; ctx.fillStyle = p.surface; ctx.strokeStyle = p.accent; ctx.lineWidth = 2;
      ctx.beginPath(); rr(ctx, x + 2, c.y + 2, CUE - 4, CUE - 4, 10); ctx.fill(); ctx.stroke();
      const cx = x + CUE / 2 + (c.side === "right" ? 2 : -2), cy = c.y + CUE / 2, d = c.side === "right" ? 1 : -1;
      ctx.globalAlpha = 1; ctx.strokeStyle = p.accent; ctx.lineWidth = 3; ctx.lineCap = "round"; ctx.lineJoin = "round";
      ctx.beginPath(); ctx.moveTo(cx - 5 * d, cy - 8); ctx.lineTo(cx + 3 * d, cy); ctx.lineTo(cx - 5 * d, cy + 8); ctx.stroke();
      ctx.fillStyle = p.accent; ctx.fillRect(cx + (c.side === "right" ? 7 : -9), cy - 8, 2, 16);
      ctx.restore();
    }
  }

  if (ui.guideSec !== null) {
    const gx = Math.round(timeToX(v, ui.guideSec)) + 0.5;
    if (gx >= gut(v) && gx <= v.width) {
      ctx.strokeStyle = p.accent;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.moveTo(gx, RULER); ctx.lineTo(gx, v.height); ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  if (ui.cue.t0 >= 0) { // commit cue: two hairlines open away from the edit and fade (a ripple / gap close: a soft band), so the eye lands on what changed
    const k = Math.min(1, (performance.now() - ui.cue.t0) / CUE_MS);
    const cx = timeToX(v, ui.cue.sec);
    if (k < 1 && cx >= gut(v) - 20 && cx <= v.width + 20) {
      const fade = (1 - k) * (1 - k);
      ctx.fillStyle = p.accent;
      if (ui.cue.kind === "ripple" || ui.cue.kind === "gap") {
        ctx.globalAlpha = 0.32 * fade;
        ctx.fillRect(Math.round(cx - 14), RULER, 28, v.height - RULER);
      } else {
        const d = 2 + 12 * (1 - fade); // the lines drift apart: the cut "opens"
        ctx.globalAlpha = 0.16 * fade;
        ctx.fillRect(Math.round(cx - d), RULER, Math.round(d * 2), v.height - RULER);
        ctx.globalAlpha = 0.95 * fade;
        ctx.fillRect(Math.round(cx - d - 1), RULER, 2, v.height - RULER);
        ctx.fillRect(Math.round(cx + d - 1), RULER, 2, v.height - RULER);
      }
      ctx.globalAlpha = 1;
    }
  }

  // Gutter (sticky) with the track headers.
  ctx.fillStyle = p.surface;
  ctx.fillRect(0, RULER, gut(v), H - RULER);
  ctx.fillStyle = p.lineStrong;
  ctx.fillRect(gut(v) - 1, RULER, 1, H - RULER);
  ctx.fillStyle = p.line;
  for (let t = firstTrack; t <= lastTrack; t++) ctx.fillRect(0, laneY(v, t) + laneH(v, t) - 1, gut(v), 1);
  for (let t = firstTrack; t <= lastTrack; t++) header(ctx, scene, v, p, t, laneY(v, t), ui.trackDrag?.from === t);
  for (const kind of ["video", "audio"] as const) { // "+ Video" / "+ Audio" under the last header (r15): adding a track is one visible click
    const r = addTrackRect(scene, v, kind);
    if (!r || r.y > H) continue;
    ctx.strokeStyle = p.lineStrong; ctx.lineWidth = 1; ctx.setLineDash([]);
    rr(ctx, r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1, 8); ctx.stroke();
    ctx.fillStyle = p.muted; ctx.font = FONT_HEAD; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(kind === "video" ? WORDS.addVideo : WORDS.addAudio, r.x + r.w / 2, r.y + r.h / 2);
  }
  const td = ui.trackDrag;
  if (td !== null) { // reordering: a line where the track will land, the carried header under the pointer
    const ly = laneY(v, td.to + (td.to > td.from ? 1 : 0));
    ctx.fillStyle = p.accent;
    ctx.fillRect(0, ly - 1, W, 3);
    ctx.globalAlpha = 0.9;
    const fh = laneH(v, td.from), y = Math.max(RULER, Math.min(H - fh, td.y - fh / 2));
    ctx.fillStyle = p.surface; ctx.fillRect(0, y, gut(v), fh);
    header(ctx, scene, v, p, td.from, y, true);
    ctx.strokeStyle = p.accent; ctx.lineWidth = 2; ctx.strokeRect(1, y + 1, gut(v) - 2, fh - 2);
    ctx.globalAlpha = 1;
  }
  const total = contentHeight(v, scene.trackCount), viewH = H - RULER;
  if (total > viewH) { // a thin scroll thumb: there are more tracks than fit
    const th = Math.max(24, (viewH * viewH) / total), ty = RULER + (v.scrollY / (total - viewH)) * (viewH - th);
    ctx.fillStyle = p.lineStrong;
    ctx.fillRect(W - 4, ty, 3, th);
    // Audit 2 (R16, L10): "my music track vanished". More below: the foot of the lanes fades out, the way a list shows it scrolls.
    if (total - v.scrollY - viewH > 2) {
      const g = ctx.createLinearGradient(0, H - 18, 0, H);
      g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, "rgba(0,0,0,0.55)");
      ctx.fillStyle = g; ctx.fillRect(0, H - 18, W, 18);
    }
  }

  // Ruler (sticky): adaptive ticks with a hierarchy (full-height labelled ticks, a taller middle tick, short minor ticks).
  ctx.fillStyle = p.surface;
  ctx.fillRect(0, 0, W, RULER);
  ctx.fillStyle = p.line;
  ctx.fillRect(0, RULER - 1, W, 1);
  const step = tickStep(v.pps);
  const div = minorDivisions(step);
  const minor = step / div;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.font = FONT;
  ctx.strokeStyle = p.lineStrong;
  ctx.lineWidth = 1;
  ctx.globalAlpha = 0.32; // r14: quieter ticks
  ctx.beginPath();
  for (let s = Math.floor(t0 / minor) * minor; s <= t1; s += minor) {
    const x = timeToX(v, s);
    if (x < gut(v)) continue;
    if (div % 2 === 0 && Math.round(s / minor) % div === div / 2) continue; // the middle tick is drawn taller below
    ctx.moveTo(Math.round(x) + 0.5, RULER - 5);
    ctx.lineTo(Math.round(x) + 0.5, RULER - 1);
  }
  ctx.stroke();
  ctx.globalAlpha = 1;
  if (div % 2 === 0) {
    ctx.beginPath();
    for (let s = Math.floor(t0 / minor) * minor; s <= t1; s += minor) {
      const x = timeToX(v, s);
      if (x < gut(v) || Math.round(s / minor) % div !== div / 2) continue;
      ctx.moveTo(Math.round(x) + 0.5, RULER - 9);
      ctx.lineTo(Math.round(x) + 0.5, RULER - 1);
    }
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.fillStyle = p.muted;
  const phx = timeToX(v, playheadSec);
  const k0 = Math.ceil(t0 / step - 1e-9);
  let hidden = 0;
  markerCtx = ctx;
  for (let k = k0; k * step <= t1; k++) {
    const s = k * step;
    const x = timeToX(v, s);
    if (x < gut(v)) continue;
    ctx.moveTo(Math.round(x) + 0.5, 0);
    ctx.lineTo(Math.round(x) + 0.5, RULER);
    if (x + 6 < phx + 10 && x + 36 > phx - 10) continue; // the playhead's head sits on this label: leave it out rather than print under the head
    if (scene.markers.length > 0 && rulerLabelUnderMarker(scene, v, x + 4, x + 36, markerWidthOf)) { hidden++; continue; } // r17 A-12: a marker's flag or name sits here
    ctx.fillText(label(s, step, Math.max(1, Math.round(TICKS_PER_SECOND / scene.frameTicks))), x + 6, 9);
  }
  ctx.stroke();
  ctx.fillStyle = p.surface;
  ctx.fillRect(0, 0, gut(v), RULER);
  ctx.fillStyle = p.lineStrong;
  ctx.fillRect(gut(v) - 1, 0, 1, RULER);

  if (ui.marquee !== null) {
    const m = ui.marquee;
    ctx.fillStyle = p.accent;
    ctx.globalAlpha = 0.18;
    ctx.fillRect(Math.min(m.x0, m.x1), Math.min(m.y0, m.y1), Math.abs(m.x1 - m.x0), Math.abs(m.y1 - m.y0));
    ctx.globalAlpha = 1;
    ctx.strokeStyle = p.accent;
    ctx.lineWidth = 1;
    ctx.strokeRect(Math.min(m.x0, m.x1) + 0.5, Math.min(m.y0, m.y1) + 0.5, Math.abs(m.x1 - m.x0), Math.abs(m.y1 - m.y0));
  }

  // In/out range and markers (M2-046): outside the range the lanes are dimmed, the ruler carries the range band and each marker's flag (a diamond for a chapter).
  ctx.save();
  ctx.beginPath(); ctx.rect(gut(v), 0, W - gut(v), H); ctx.clip();
  if (scene.range) {
    const rx0 = timeToX(v, scene.range.start / TICKS_PER_SECOND), rx1 = timeToX(v, scene.range.end / TICKS_PER_SECOND);
    ctx.fillStyle = p.bg; ctx.globalAlpha = 0.5;
    ctx.fillRect(gut(v), RULER, Math.max(0, rx0 - gut(v)), H - RULER);
    ctx.fillRect(Math.max(rx1, gut(v)), RULER, Math.max(0, W - Math.max(rx1, gut(v))), H - RULER);
    ctx.fillStyle = p.accent; ctx.globalAlpha = scene.loop ? 0.6 : 0.4;
    ctx.fillRect(rx0, RULER - 9, rx1 - rx0, 7);
    ctx.globalAlpha = 1;
    ctx.fillRect(rx0 - 1, 0, 2, RULER); ctx.fillRect(rx1 - 1, 0, 2, RULER);
    if (scene.loop) { ctx.strokeStyle = p.accent; ctx.setLineDash([4, 3]); ctx.strokeRect(rx0 + 0.5, RULER - 8.5, Math.max(0, rx1 - rx0 - 1), 6); ctx.setLineDash([]); }
  }
  let lastMarkerX = -1e9;
  for (let k = 0; k < scene.markers.length; k++) {
    const m = scene.markers[k]!;
    const dragged = ui.markerDrag?.id === m.id;
    const x = Math.round(timeToX(v, dragged ? ui.markerDrag!.sec : m.sec)) + 0.5;
    if (x < gut(v) - 12 || x > W + 12) continue;
    if (!dragged && x - lastMarkerX < 4) continue; // zoomed far out: markers closer than 4 px collapse into the first one
    lastMarkerX = x;
    if (m.beat) { // M3 T3-03: a beat is a short tick on the ruler's foot and a faint line through the lanes; no flag, no name.
      ctx.strokeStyle = m.colour ?? BEAT_COLOUR; ctx.lineWidth = 2;
      ctx.globalAlpha = 0.18; ctx.beginPath(); ctx.moveTo(x, RULER); ctx.lineTo(x, H); ctx.stroke();
      ctx.globalAlpha = 1; ctx.beginPath(); ctx.moveTo(x, RULER - 10); ctx.lineTo(x, RULER); ctx.stroke(); ctx.lineWidth = 1;
      continue;
    }
    const col = m.colour ?? p.accent;
    ctx.fillStyle = col; ctx.strokeStyle = col;
    ctx.globalAlpha = 0.35; ctx.beginPath(); ctx.moveTo(x, RULER); ctx.lineTo(x, H); ctx.stroke(); ctx.globalAlpha = 1;
    ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(x, 4); ctx.lineTo(x, RULER); ctx.stroke(); ctx.lineWidth = 1;
    // A pennant 14 x 12 px (a chapter: a 16 px diamond), big enough to see and to aim at (UX r16, DESK-11).
    ctx.beginPath();
    if (m.chapter) { ctx.moveTo(x, 4); ctx.lineTo(x + 8, 12); ctx.lineTo(x, 20); ctx.lineTo(x - 8, 12); }
    else { ctx.moveTo(x, 4); ctx.lineTo(x + 14, 10); ctx.lineTo(x, 16); }
    ctx.closePath(); ctx.fill();
    // The name sits beside the flag when there is room: up to the next marker, shortened with an ellipsis.
    if (m.name && v.pps >= MARKER_NAME_PPS) {
      const next = scene.markers[k + 1];
      const room = Math.min(W, next ? timeToX(v, next.sec) : W) - x - (m.chapter ? 14 : 20);
      if (room >= 24) {
        ctx.fillStyle = p.fg; ctx.textBaseline = "top"; ctx.textAlign = "left"; ctx.font = FONT;
        let name = m.name;
        if (ctx.measureText(name).width > room) { while (name.length > 1 && ctx.measureText(`${name}…`).width > room) name = name.slice(0, -1); name = `${name}…`; }
        nameText(ctx, name, x + (m.chapter ? 11 : 18), 6);
      }
    }
  }
  ctx.restore();

  stats.clipsDrawn = drawn;
  stats.labelsHidden = hidden;
  stats.tracksDrawn = lastTrack - firstTrack + 1;
}

/** What the playhead layer shows besides the line: a time bubble (the timecode while scrubbing or dragging, T-06) at `sec`. */
export interface Bubble { sec: number; text: string }

export const HEAD_W = 20;
/** The playhead strip (HEAD_W css px wide, the full height of the timeline), drawn with the head centred. It is painted once and then only MOVED (a CSS transform on its own
 *  layer, so panning, zooming and playback never repaint it); it is repainted only when the height, pixel ratio or palette changes. */
export function drawPlayheadStrip(ctx: CanvasRenderingContext2D, H: number, dpr: number, p: Palette) {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, HEAD_W, H);
  const x = HEAD_W / 2;
  ctx.fillStyle = p.surface; ctx.fillRect(x - 9, 0, 18, RULER - 1); // clearance: a ruler label never shows in pieces beside the head
  ctx.fillStyle = HEAD_KEYLINE; ctx.fillRect(x - 2, 0, 4, H);
  ctx.fillStyle = p.accent; ctx.fillRect(x - 1, 0, 2, H); // r14: a 2 px line
  ctx.beginPath();
  ctx.moveTo(x - 6.5, 1.5); ctx.lineTo(x + 6.5, 1.5); ctx.lineTo(x + 6.5, 9); ctx.lineTo(x, 15.5); ctx.lineTo(x - 6.5, 9);
  ctx.closePath();
  ctx.fillStyle = p.accent; ctx.fill();
  ctx.strokeStyle = HEAD_KEYLINE; ctx.lineWidth = 1; ctx.lineJoin = "round"; ctx.stroke(); ctx.lineJoin = "miter";
}

/** The time bubble (T-06) on its own transparent layer, only while one is shown: in the ruler beside the head (or where a dragged clip or trim edge will land). Cleared first. */
export function drawBubble(ctx: CanvasRenderingContext2D, v: View, dpr: number, p: Palette, bubble: Bubble | null) {
  const W = v.width, H = v.height, g = gut(v);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  if (!bubble) return;
  ctx.save();
  ctx.beginPath(); ctx.rect(g, 0, W - g, H); ctx.clip();
  ctx.font = '600 11px Inter, system-ui, sans-serif'; ctx.textAlign = "left"; ctx.textBaseline = "middle";
  const bx = timeToX(v, bubble.sec), tw = ctx.measureText(bubble.text).width, bw = tw + 14;
  const left = bx + 12 + bw <= W - 2 ? bx + 12 : bx - 12 - bw; // flips to the left of the head near the right edge
  const lx = Math.max(g + 2, left);
  ctx.fillStyle = p.fg;
  ctx.beginPath(); rr(ctx, lx, 4, bw, 20, 6); ctx.fill();
  ctx.fillStyle = p.bg;
  ctx.fillText(bubble.text, lx + 7, 14.5);
  ctx.restore();
}

const slotView: View = { pps: 1, scrollX: 0, scrollY: 0, width: 0, height: 0 };
/** The collapsed main track while a clip is carried to a new place (B0-15): equal slots across the lane, the carried one lifted under the finger, a dashed slot where it will land. */
function drawReorder(ctx: CanvasRenderingContext2D, scene: Scene, v: View, p: Palette, r: NonNullable<Overlay["reorder"]>, media: MediaLayer | undefined, W: number) {
  const y = laneY(v, r.track), h = laneH(v, r.track), s = slotLayout(v, r.clips.length, r.off ?? 0);
  ctx.save();
  ctx.beginPath(); ctx.rect(gut(v), y, W - gut(v), h); ctx.clip();
  ctx.fillStyle = p.bg; ctx.fillRect(gut(v), y, W - gut(v), h - 1);
  const order = r.clips.filter((_, k) => k !== r.from); order.splice(r.to, 0, r.clips[r.from]!);
  Object.assign(slotView, { gutter: v.gutter, width: W, height: v.height, scrollY: v.scrollY, lanes: v.lanes, compact: v.compact });
  for (let k = 0; k < order.length; k++) {
    const i = order[k]!, x = s.x0 + k * s.w, dur = Math.max(0.001, scene.end[i]! - scene.start[i]!);
    if (k === r.to) { // where the carried clip will land
      ctx.strokeStyle = p.accent; ctx.lineWidth = 2; ctx.setLineDash([5, 4]); ctx.beginPath(); rr(ctx, x + 1.5, y + 4, s.w - 3, h - 9, R); ctx.stroke(); ctx.setLineDash([]);
      continue;
    }
    slotView.pps = (s.w - 2) / dur; slotView.scrollX = gut(v) + scene.start[i]! * slotView.pps - x;
    ghost(ctx, slotView, p, r.track, scene.start[i]!, scene.end[i]!, false, "", s.w < 40, scene.clipKind[i]!, media, scene, i, true);
    ctx.globalAlpha = 1;
    if (media && s.w >= 40 && scene.clipKind[i] !== CK_SOUND && scene.clipKind[i] !== CK_MUSIC) { // M5A-9: a picture per tile (its first frame), and the name where it fits
      ctx.save(); ctx.beginPath(); rr(ctx, x + 2, y + 4, s.w - 4, h - 9, R - 1); ctx.clip();
      const shown = drawPoster(ctx, media, scene, i, x + 2, x + s.w - 2, y);
      ctx.restore();
      if (shown && s.w >= 72) { ctx.font = FONT_CLIP; ctx.textAlign = "left"; ctx.textBaseline = "top"; const text = fitName(ctx, scene.name[i]!, s.w - 22); ctx.fillStyle = p.chipBg; ctx.beginPath(); rr(ctx, x + 6, y + 8, nameWidth(ctx, text) + 10, 17, 5); ctx.fill(); ctx.fillStyle = p.clipInk; nameText(ctx, text, x + 11, y + 10.5); }
    }
  }
  const lead = r.clips[r.from]!, lw = Math.max(s.w, 56), lx = Math.max(gut(v), Math.min(W - lw, r.x - lw / 2));
  slotView.pps = (lw - 2) / Math.max(0.001, scene.end[lead]! - scene.start[lead]!); slotView.scrollX = gut(v) + scene.start[lead]! * slotView.pps - lx;
  ghost(ctx, slotView, p, r.track, scene.start[lead]!, scene.end[lead]!, false, "", false, scene.clipKind[lead]!, media, scene, lead);
  ctx.globalAlpha = 1;
  ctx.restore();
}

/**
 * Lane AQ round 2: the scene changes and quiet parts found on a clip, before Apply. Quiet parts: a dark wash with light diagonal hatching over
 * the clip's body (what would go); scene changes: a light line with a dark edge across the clip (reads on any picture), with a small notch on top.
 */
function drawSmartMarks(ctx: CanvasRenderingContext2D, v: View, p: Palette, scene: Scene, m: SmartMarks) {
  const g = gut(v);
  ctx.save();
  ctx.beginPath(); ctx.rect(g, RULER, v.width - g, v.height - RULER); ctx.clip();
  for (const id of m.clips) {
    const i = scene.id.indexOf(id);
    if (i < 0) continue;
    const tr = scene.clipTrack[i]!, y = laneY(v, tr) + 3, h = laneH(v, tr) - 7;
    if (y + h < RULER || y > v.height) continue;
    const s = scene.start[i]!, e = scene.end[i]!;
    for (const q of m.quiet) {
      const a = Math.max(s, q.start), b = Math.min(e, q.end);
      if (b <= a) continue;
      const x0 = timeToX(v, a), x1 = timeToX(v, b);
      if (x1 < g || x0 > v.width) continue;
      ctx.save();
      ctx.beginPath(); ctx.rect(x0, y, x1 - x0, h); ctx.clip();
      ctx.fillStyle = "rgba(0,0,0,0.55)"; ctx.fillRect(x0, y, x1 - x0, h);
      ctx.strokeStyle = "rgba(255,255,255,0.32)"; ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (let x = x0 - h; x < x1; x += 7) { ctx.moveTo(x, y + h); ctx.lineTo(x + h, y); }
      ctx.stroke();
      ctx.fillStyle = "rgba(255,255,255,0.85)"; ctx.fillRect(x0, y, 1.5, h); ctx.fillRect(x1 - 1.5, y, 1.5, h);
      ctx.restore();
    }
    for (const c of m.cuts) {
      if (c <= s || c >= e) continue;
      const x = Math.round(timeToX(v, c));
      if (x < g - 4 || x > v.width + 4) continue;
      ctx.fillStyle = "rgba(0,0,0,0.6)"; ctx.fillRect(x - 2, y, 4, h);
      ctx.fillStyle = p.accent; ctx.fillRect(x - 1, y, 2, h);
      ctx.beginPath(); ctx.moveTo(x - 5, y); ctx.lineTo(x + 5, y); ctx.lineTo(x, y + 6); ctx.closePath(); ctx.fill();
    }
  }
  ctx.restore();
}

/** M5P-52: the faint place a carried clip left (a dashed outline on a light wash), drawn under the ghosts. */
function slot(ctx: CanvasRenderingContext2D, v: View, p: Palette, track: number, startSec: number, endSec: number, plain: boolean) {
  const x = timeToX(v, startSec) + 1, w = Math.max(2, (endSec - startSec) * v.pps - 2);
  if (x + w < gut(v) || x > v.width) return;
  const y = laneY(v, track), h = laneH(v, track);
  ctx.save();
  ctx.globalAlpha = 0.35; ctx.fillStyle = p.line;
  if (plain) { ctx.fillRect(x, y + 3, w, h - 7); ctx.restore(); return; }
  ctx.beginPath(); rr(ctx, x, y + 3, w, h - 7, R); ctx.fill();
  ctx.globalAlpha = 0.8; ctx.strokeStyle = p.lineStrong; ctx.lineWidth = 1; ctx.setLineDash([4, 3]);
  ctx.beginPath(); rr(ctx, x + 0.5, y + 3.5, w - 1, h - 8, R); ctx.stroke();
  ctx.restore();
}

/** A translucent copy of a clip at its previewed position. `lift` (M5P-52, a move): the real clip is carried, its pictures or waveform moving with it,
 *  at 90 % with a soft shadow, instead of an empty outlined box. */
function ghost(ctx: CanvasRenderingContext2D, v: View, p: Palette, track: number, startSec: number, endSec: number, audio: boolean, name = "", plain = false, kind = -1, media?: MediaLayer, scene?: Scene, ci = -1, quiet = false, lift = false) {
  const x = timeToX(v, startSec) + 1, w = Math.max(2, (endSec - startSec) * v.pps - 2);
  if (x + w < gut(v) || x > v.width) return;
  const y = laneY(v, track), h = laneH(v, track), thin = h < LANE;
  if (plain) {
    ctx.globalAlpha = 0.85; ctx.fillStyle = kind >= 0 ? bodyOf(p, kind) : audio ? p.audioBody : p.videoBody; ctx.fillRect(x, y + 3, w, h - 7);
    ctx.globalAlpha = 1; ctx.strokeStyle = p.accent; ctx.lineWidth = 2; ctx.strokeRect(x + 1, y + 4, w - 2, h - 9);
    return;
  }
  ctx.globalAlpha = lift ? 0.9 : 0.85;
  ctx.fillStyle = kind >= 0 ? bodyOf(p, kind) : audio ? p.audioBody : p.videoBody;
  if (lift) { ctx.save(); ctx.shadowColor = "rgba(0,0,0,0.45)"; ctx.shadowBlur = 10; ctx.shadowOffsetY = 3; }
  ctx.beginPath(); rr(ctx, x, y + 3, w, h - 7, R); ctx.fill();
  if (lift) ctx.restore();
  ctx.globalAlpha = 1;
  if (media && scene && ci >= 0 && w > 28) { // a trim keeps the clip's thumbnails or waveform under the moving edge (they stay where they are; the body grows or shrinks around them); a lifted clip carries them along
    const a = Math.max(x, gut(v)), b = Math.min(x + w, v.width), ox = lift ? x : timeToX(v, scene.start[ci]!) + 1;
    if (b > a) {
      ctx.save(); ctx.beginPath(); rr(ctx, a, y + 3, b - a, h - 7, R); ctx.clip();
      if (lift) ctx.globalAlpha = 0.9;
      const sound = scene.trackKind[scene.clipTrack[ci]!] === 1; // the clip's own kind: a picture carried to the new-track row still shows its pictures
      if (sound) drawWaveform(ctx, media, scene, ci, ox, a, b, y, v, p, h); else if (!thin) drawFilmstrip(ctx, media, scene, ci, ox, a, b, y, v, p);
      ctx.restore();
    }
  }
  ctx.strokeStyle = quiet ? p.lineStrong : p.accent; // quiet: a clip that only sits in a strip (the reorder slots) keeps a neutral keyline
  ctx.lineWidth = 2;
  ctx.beginPath(); rr(ctx, x + 1, y + 4, w - 2, h - 9, R - 1); ctx.stroke();
  // The name (and length) ride along, so what is being carried stays readable.
  const tx = Math.max(x, gut(v)) + 7, room = x + w - tx - 6;
  if (name && room > 24) {
    ctx.font = FONT_CLIP; ctx.textAlign = "left"; ctx.textBaseline = "top";
    const text = fitName(ctx, name, room);
    const ny = y + (thin ? Math.round((h - 17) / 2) : 7);
    ctx.fillStyle = p.chipBg; ctx.beginPath(); rr(ctx, tx - 5, ny, nameWidth(ctx, text) + 10, 17, 5); ctx.fill();
    ctx.fillStyle = p.clipInk; nameText(ctx, text, tx, ny + 2.5);
  }
}

const BADGE = ["V", "A"];
const badgeOf = (scene: Scene, t: number) => (scene.trackText[t] === 1 ? "T" : BADGE[scene.trackKind[t]!]!); // M5P-24: a title track says T
/** One track header in the lane whose top is `y`. Wide (mouse): ONE row, centred in the lane: kind chip, name, then the switches right aligned (borderless, filled when on).
 *  Compact (touch): chip and name, then small indicators of the switches that are on; the whole header is one target. */
function header(ctx: CanvasRenderingContext2D, scene: Scene, v: View, p: Palette, t: number, y: number, lifted: boolean) {
  const audio = scene.trackKind[t] === 1;
  const live = scene.trackLive[t] === 1;
  const h = laneH(v, t);
  if (lifted) { ctx.fillStyle = p.line; ctx.fillRect(0, y, gut(v) - 1, h - 1); }
  if (v.compact) { compactHeader(ctx, scene, v, p, t, y, audio, live, h); return; }
  const cy = y + (h - 1) / 2; // one-row headers sit on the lane's middle line
  const rowY = v.compact ? y + 19.5 : cy;
  // Kind chip: video takes the accent, audio its own green.
  const music = scene.trackMusic[t] === 1;
  ctx.fillStyle = music ? p.musicStrip : audio ? p.audioStrip : p.videoStrip;
  ctx.globalAlpha = live ? 1 : 0.5;
  ctx.beginPath(); rr(ctx, 8, rowY - 8, 16, 16, 4); ctx.fill();
  ctx.fillStyle = p.bg;
  if (music) { // a music lane wears a note, so it is not taken for the camera's own sound ("A")
    ctx.beginPath(); ctx.ellipse(14.2, rowY + 3.2, 2.7, 2.1, -0.4, 0, Math.PI * 2); ctx.fill();
    ctx.fillRect(16.4, rowY - 5.2, 1.4, 8.4);
    ctx.beginPath(); ctx.moveTo(17.8, rowY - 5.2); ctx.quadraticCurveTo(21, rowY - 3.6, 20.4, rowY - 0.4); ctx.lineTo(19.2, rowY - 1.6); ctx.quadraticCurveTo(19.6, rowY - 3, 17.8, rowY - 3.4); ctx.closePath(); ctx.fill();
  } else {
    ctx.font = '700 10px Inter, system-ui, sans-serif';
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(badgeOf(scene, t), 16, rowY + 0.5);
  }
  ctx.globalAlpha = 1;
  // Name.
  ctx.fillStyle = live ? p.fg : p.muted;
  ctx.font = FONT_HEAD;
  ctx.textAlign = "left";
  if (v.compact) {
    nameText(ctx, scene.trackName[t]!, 30, rowY, gut(v) - 48);
    // A small chevron: the whole header opens the track menu.
    const cx = gut(v) - 12;
    ctx.strokeStyle = p.muted; ctx.lineWidth = 1.5; ctx.lineCap = "round"; ctx.lineJoin = "round";
    ctx.beginPath(); ctx.moveTo(cx - 3.5, rowY - 1.8); ctx.lineTo(cx, rowY + 1.8); ctx.lineTo(cx + 3.5, rowY - 1.8); ctx.stroke();
    ctx.lineCap = "butt"; ctx.lineJoin = "miter";
    let x = IND.x0;
    for (const part of TOGGLES) {
      if (!state(scene, t, part)) continue; // (a video track that still carries an old mute shows it, so it is not invisible)
      if (x + IND.size > gut(v) - 2) break;
      glyph(ctx, p, part, x, y + IND.y, IND.size, true, part === "mute" ? p.danger : part === "solo" ? p.accent : p.fg); // the switch is ON: shown in its own colour, 16 px
      x += IND.size + IND.gap;
    }
    return;
  }
  const first = switchX(TOGGLES.length - togglesFor(scene.trackKind[t]!).length, gut(v));
  nameText(ctx, scene.trackName[t]!, 30, rowY, Math.max(20, first - 30 - 4));
  for (const part of togglesFor(scene.trackKind[t]!)) {
    const on = state(scene, t, part), x = switchX(TOGGLES.indexOf(part), gut(v)), by = y + swTop(h);
    if (on) { ctx.fillStyle = part === "mute" ? p.danger : part === "solo" ? p.accent : p.fg; ctx.beginPath(); rr(ctx, x, by, SW.w, SW.h, 6); ctx.fill(); }
    glyph(ctx, p, part, x + (SW.w - 16) / 2, by + (SW.h - 16) / 2, 16, on);
  }
}

/** The compact (touch) header in a 44 px column (editing polish EP-14: it was 60 px, 17 % of a 360 px phone for "V1˅"): the track's name in its kind's
 *  colour as one pill (a music lane: the note), a small chevron under it (the whole header opens the track menu), and a dot per switch that is on. */
function compactHeader(ctx: CanvasRenderingContext2D, scene: Scene, v: View, p: Palette, t: number, y: number, audio: boolean, live: boolean, h: number) {
  const g = gut(v), music = scene.trackMusic[t] === 1, mid = (g - 1) / 2, thin = h < LANE, rowY = thin ? y + (h - 1) / 2 : y + 19.5; // a thin lane (round 9): the pill alone, centred
  ctx.globalAlpha = live ? 1 : 0.5;
  ctx.fillStyle = music ? p.musicStrip : audio ? p.audioStrip : p.videoStrip;
  const w = Math.min(g - 8, 30);
  ctx.beginPath(); rr(ctx, mid - w / 2, rowY - 9, w, 18, 5); ctx.fill();
  ctx.fillStyle = p.bg;
  if (music) {
    const nx = mid - 2;
    ctx.beginPath(); ctx.ellipse(nx - 1.8, rowY + 3.2, 2.7, 2.1, -0.4, 0, Math.PI * 2); ctx.fill();
    ctx.fillRect(nx + 0.4, rowY - 5.2, 1.4, 8.4);
    ctx.beginPath(); ctx.moveTo(nx + 1.8, rowY - 5.2); ctx.quadraticCurveTo(nx + 5, rowY - 3.6, nx + 4.4, rowY - 0.4); ctx.lineTo(nx + 3.2, rowY - 1.6); ctx.quadraticCurveTo(nx + 3.6, rowY - 3, nx + 1.8, rowY - 3.4); ctx.closePath(); ctx.fill();
  } else {
    ctx.font = '700 10px Inter, system-ui, sans-serif';
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    nameText(ctx, scene.trackName[t]!, mid, rowY + 0.5, w - 4);
  }
  ctx.globalAlpha = 1;
  if (thin) return; // no room for the chevron or the switch dots; a muted or hidden lane still shows faded
  const cy = y + 35;
  ctx.strokeStyle = p.muted; ctx.lineWidth = 1.5; ctx.lineCap = "round"; ctx.lineJoin = "round";
  ctx.beginPath(); ctx.moveTo(mid - 3.5, cy - 1.8); ctx.lineTo(mid, cy + 1.8); ctx.lineTo(mid + 3.5, cy - 1.8); ctx.stroke();
  ctx.lineCap = "butt"; ctx.lineJoin = "miter";
  const on = TOGGLES.filter((part) => state(scene, t, part));
  const size = 10, gap = 2, total = on.length * size + Math.max(0, on.length - 1) * gap;
  let x = mid - total / 2;
  for (const part of on) { glyph(ctx, p, part, x, y + 44, size, true, part === "mute" ? p.danger : part === "solo" ? p.accent : p.fg); x += size + gap; }
}

const state = (s: Scene, t: number, part: Toggle): boolean => (part === "mute" ? s.trackMuted[t] : part === "solo" ? s.trackSolo[t] : part === "lock" ? s.trackLocked[t] : s.trackHidden[t]) === 1;

/** The glyph of a switch in a size x size box at (x, y): M and S letters, a padlock, an eye. `on` draws it dark on the filled button. */
function glyph(ctx: CanvasRenderingContext2D, p: Palette, part: Toggle, x: number, y: number, size: number, on: boolean, tint?: string) {
  const ink = tint ?? (on ? p.bg : p.muted);
  ctx.fillStyle = ink; ctx.strokeStyle = ink; ctx.lineWidth = size > 12 ? 1.5 : 1.2;
  if (part === "mute" || part === "solo") {
    ctx.font = `700 ${Math.round(size * 0.85)}px Inter, system-ui, sans-serif`;
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(part === "mute" ? "M" : "S", x + size / 2, y + size / 2 + 0.5);
  } else if (part === "lock") {
    const bw = size * 0.7, bh = size * 0.5, bx = x + (size - bw) / 2, by = y + size - bh - 1;
    ctx.fillRect(bx, by, bw, bh);
    ctx.beginPath(); ctx.arc(x + size / 2, by, bw * 0.3, Math.PI, 0); ctx.stroke();
  } else {
    const cx = x + size / 2, cy = y + size / 2, rx = size / 2 - 0.5;
    ctx.beginPath(); ctx.ellipse(cx, cy, rx, size * 0.28, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy, size * 0.14, 0, Math.PI * 2); ctx.fill();
    if (on) { ctx.beginPath(); ctx.moveTo(x + 1, y + size - 1); ctx.lineTo(x + size - 1, y + 1); ctx.stroke(); } // hidden: struck through
  }
}
