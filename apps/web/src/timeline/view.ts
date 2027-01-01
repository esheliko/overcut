/** Viewport math for the canvas timeline: pure, no DOM. Units: CSS pixels and seconds. */
/** 10 hours across a 1500 px timeline is 0.04 px/s; 0.005 leaves room for ultrawide and phone widths alike. */
export const MIN_PPS = 0.005;
export const MAX_PPS = 1200;
/** Longest project the zoom range is built for (seconds): 10 h. */
export const MAX_SPAN_SEC = 36000;
/** Default gutter (px). The canvas widens it for track headers: `GUTTER_WIDE` with a mouse, `GUTTER_COMPACT` on a phone (view.gutter). */
export const GUTTER = 48;
export const GUTTER_WIDE = 172;
export const GUTTER_COMPACT = 44; // EP-14: was 60 (17 % of a 360 px phone); the header is the 44 px target that opens the track menu
export const RULER = 30;
/** Lane height (r14: was 52): every lane while they all fit, and the main track always. */
export const LANE = 60;
/** A side lane's height once the lanes no longer fit (editing polish round 9, the owner's pick of 2026-12-12: "Thin side lanes, like CapCut"): titles, music, sound and
 *  overlays get a short lane with the clip's name and its waveform, the main track keeps LANE, so 4 lanes fit even a 360x640 phone's timeline (139 px under the ruler) without scrolling. */
export const THIN = 26;
/** M5F-7 (lane Z): on a touch-first (compact) timeline a side lane is never under a 44 px target; when they do not fit the canvas scrolls vertically. */
export const THIN_TOUCH = 44;
export const thinFor = (compact: boolean): number => (compact ? THIN_TOUCH : THIN);
/** Whether a canvas `width` px wide gets the compact, touch-first layout (phones, and any coarse pointer). */
export const compactFor = (width: number): boolean => width < 560 || (typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches);
export const END_PAD = 96;
/** The least zoom a first import opens at on a phone (centred playhead): an 8 s clip about 190 px wide, near CapCut's opening scale (audit 3, O1). */
export const AUTO_MIN_PPS = 24;
/** A project longer than this (seconds of picture) is "long" on a phone: at AUTO_MIN_PPS a minute is already 4 screens of a 360 px phone, so a long project opens
 *  with the whole video in view (the Fit zoom) instead, and the person pinches in to work. A project they zoomed by hand keeps their zoom. */
export const LONG_SEC = 60;
/** The zoom a phone opens at (centred playhead): the Fit zoom `fit` for a long project, else never below AUTO_MIN_PPS. Pure. */
export const phoneOpenPps = (fit: number, fitSec: number): number => (fitSec > LONG_SEC ? fit : Math.max(fit, AUTO_MIN_PPS));

export interface View {
  /** Pixels per second. */
  pps: number;
  /** Scroll offsets in CSS px (>= 0). */
  scrollX: number;
  scrollY: number;
  /** Canvas size in CSS px. */
  width: number;
  height: number;
  /** Header column width in CSS px (default GUTTER) and whether headers are the compact, touch-first kind. */
  gutter?: number;
  compact?: boolean;
  /** Centre-playhead mode (phone portrait, T2-05): the playhead stays at `centreX` and the content scrolls under it. `scrollX` may then go negative (half a viewport
   *  of lead before tick 0) and is derived from the playhead except while the person scrolls, when the playhead is derived from it. */
  centre?: boolean;
  /** Lane tops in content px (0 = just under the ruler), one per track plus the end: set by `layoutLanes` once the lanes do not fit at LANE each.
   *  Absent = every lane LANE tall. Read through `laneTop` / `laneH` / `laneAt`, never as `t * LANE`. */
  lanes?: Float64Array;
}

export const gut = (v: View) => v.gutter ?? GUTTER;

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const clampPps = (pps: number) => clamp(pps, MIN_PPS, MAX_PPS);

export const timeToX = (v: View, sec: number) => gut(v) + sec * v.pps - v.scrollX;
export const xToTime = (v: View, x: number) => (x - gut(v) + v.scrollX) / v.pps;

/** Screen x of the fixed playhead in centre mode: the middle of the clip area (whole pixels). */
export const centreX = (v: View) => gut(v) + Math.round((v.width - gut(v)) / 2);
/** The scroll that puts time `sec` under the centre line. */
export const centreScroll = (v: View, sec: number) => sec * v.pps - (centreX(v) - gut(v));
/** The time under the centre line. */
export const centreTime = (v: View) => xToTime(v, centreX(v));
/** Whether a canvas this wide, on this kind of pointer, uses the centred playhead: phones in portrait (a touch-first screen narrower than 560 px). */
export const wantsCentre = (widthPx: number, coarse: boolean) => coarse && widthPx < 560;

export const minScrollX = (v: View) => (v.centre ? -(centreX(v) - gut(v)) : 0);
export function maxScrollX(v: View, lengthSec: number) {
  if (v.centre) return Math.max(minScrollX(v), centreScroll(v, lengthSec));
  return Math.max(0, lengthSec * v.pps + END_PAD - (v.width - gut(v)));
}
/** Top of lane `t` in content px (under the ruler, before the vertical scroll). Past the last lane it goes on at LANE per row (drop rows, the add-track row). */
export function laneTop(v: View, t: number): number {
  const l = v.lanes;
  if (!l) return t * LANE;
  const n = l.length - 1;
  return t <= 0 ? t * LANE : t >= n ? l[n]! + (t - n) * LANE : l[t]!;
}
/** Height of lane `t` in px. */
export const laneH = (v: View, t: number): number => laneTop(v, t + 1) - laneTop(v, t);
/** Screen y (canvas px) of lane `t`'s top. */
export const laneY = (v: View, t: number): number => RULER + laneTop(v, t) - v.scrollY;
/** Whether lane `t` is a thin one (no filmstrip, volume line or fade handles: those need the full height). */
export const isThin = (v: View, t: number): boolean => laneH(v, t) < LANE;
/** The row at content y `yc` (floor: negative above the first lane, >= trackCount below the last, LANE per row out there). */
export function laneAt(v: View, yc: number): number {
  const l = v.lanes;
  if (!l || yc < 0) return Math.floor(yc / LANE);
  const n = l.length - 1;
  if (yc >= l[n]!) return n + Math.floor((yc - l[n]!) / LANE);
  let t = 0;
  while (t < n - 1 && l[t + 1]! <= yc) t++;
  return t;
}
/** The row under canvas y `y`. */
export const rowAtY = (v: View, y: number): number => laneAt(v, y - RULER + v.scrollY);
/** Mutates `v`: thin side lanes when `trackCount` lanes of LANE do not fit the canvas under the ruler and there is a main track (`main`, the tall one); otherwise none.
 *  Reuses `v.lanes` when its length matches, so a frame allocates nothing. Returns whether the layout changed. */
export function layoutLanes(v: View, trackCount: number, main: number): boolean {
  const thin = main >= 0 && trackCount > 1 && trackCount * LANE > v.height - RULER;
  if (!thin) { const had = v.lanes !== undefined; v.lanes = undefined; return had; }
  let l = v.lanes, changed = false;
  if (!l || l.length !== trackCount + 1) { l = v.lanes = new Float64Array(trackCount + 1); changed = true; }
  let y = 0;
  for (let t = 0; t < trackCount; t++) {
    if (l[t] !== y) { l[t] = y; changed = true; }
    y += t === main ? LANE : thinFor(!!v.compact);
  }
  if (l[trackCount] !== y) { l[trackCount] = y; changed = true; }
  return changed;
}

/** How tall `tracks` lanes are in a canvas `canvasH` px tall, by the same rule as `layoutLanes` (for the shell around the canvas: notices, hints, the cut-off fade). */
export const lanesSpan = (tracks: number, canvasH: number, compact = false): number => (tracks > 1 && tracks * LANE > canvasH - RULER ? LANE + (tracks - 1) * thinFor(compact) : tracks * LANE);

/** The "+ Video" / "+ Audio" row under the last track (wide headers only, `addTrackRect`): 10 + 44 + 10 px. */
export const ADD_ROW = 64;
/** How tall the lanes' content is: the tracks, and the add-track row under them where it is drawn (audit 2, R19: it was cut off and out of reach). */
export const contentHeight = (v: View, trackCount: number): number => laneTop(v, trackCount) + (v.compact ? 0 : ADD_ROW);
export function maxScrollY(v: View, trackCount: number) {
  return Math.max(0, contentHeight(v, trackCount) - (v.height - RULER));
}

/** Mutates `v`: keeps scroll inside the content. */
export function clampScroll(v: View, lengthSec: number, trackCount: number) {
  v.scrollX = clamp(v.scrollX, minScrollX(v), maxScrollX(v, lengthSec));
  v.scrollY = clamp(v.scrollY, 0, maxScrollY(v, trackCount));
}

/** Mutates `v`: sets zoom so the time under screen x stays under screen x. */
export function zoomAt(v: View, pps: number, anchorX: number) {
  const t = xToTime(v, anchorX);
  v.pps = clampPps(pps);
  v.scrollX = Math.max(minScrollX(v), t * v.pps - (anchorX - gut(v)));
}

/** Mutates `v` (centre mode): a pinch or zoom keeps the time under the centre line (the playhead) where it is, whatever the fingers' midpoint. */
export function zoomCentre(v: View, pps: number) {
  const t = centreTime(v);
  v.pps = clampPps(pps);
  v.scrollX = centreScroll(v, t);
}

/** One wheel notch (a ctrl + wheel tick of ~100 px) must zoom by about this factor, however hard the wheel or trackpad flings (T-04). */
export const WHEEL_NOTCH = 1.28;
/** Zoom factor for a ctrl/cmd + wheel event of `dy` pixels: exponential in dy, clamped to one notch either way. Pinch gestures on a trackpad send small dy (ctrl set by the browser) and keep their fine control. */
export function wheelZoomFactor(dy: number, pinch: boolean): number {
  const f = Math.exp(-dy * (pinch ? 0.01 : 0.0025));
  return clamp(f, 1 / WHEEL_NOTCH, WHEEL_NOTCH);
}

/** Whether a timeline that just grew should fit itself to the width (L-06): a first clip always does, later additions only when the end moved past what is visible
 *  and the person has not set the zoom by hand. Pure; `endSec` values are the end of the last clip before and after, `visibleSec` the time at the right edge. */
export function shouldAutoFit(p: { prevClips: number; clips: number; prevEndSec: number; endSec: number; visibleEndSec: number; userZoomed: boolean }): boolean {
  if (p.clips <= p.prevClips) return false;
  if (p.prevClips === 0) return true;
  return !p.userZoomed && p.endSec > p.prevEndSec && p.endSec > p.visibleEndSec;
}

/** M5P-20: the one badge style for a length (a clip being dragged, a media card): "0:04", "0:04.3" (a tenth only under 10 s and only when not whole), "1:05", "1:02:03". */
export function formatBadge(sec: number): string {
  const t = Math.round(Math.max(0, sec) * 10) / 10, whole = Math.floor(t), tenth = Math.round((t - whole) * 10);
  const h = Math.floor(whole / 3600), m = Math.floor((whole % 3600) / 60), s = whole % 60, two = (n: number) => String(n).padStart(2, "0");
  return `${h > 0 ? `${h}:${two(m)}` : String(m)}:${two(s)}${t < 10 && tenth > 0 ? `.${tenth}` : ""}`;
}

/** A length for the inspector's Length row: "4s", "12.5s", "1:05" (seconds, one decimal under 10 s). */
export function formatDur(sec: number): string {
  const s = Math.max(0, sec);
  if (s < 10) return `${Number(s.toFixed(1))}s`;
  if (s < 60) return `${Math.round(s)}s`;
  const m = Math.floor(s / 60), r = Math.round(s % 60);
  return r === 60 ? `${m + 1}:00` : `${m}:${String(r).padStart(2, "0")}`;
}

/** Slider (0..1, logarithmic) <-> pixels per second. */
export const ppsToSlider = (pps: number) => Math.log(clampPps(pps) / MIN_PPS) / Math.log(MAX_PPS / MIN_PPS);
export const sliderToPps = (s: number) => clampPps(MIN_PPS * Math.pow(MAX_PPS / MIN_PPS, clamp(s, 0, 1)));

/** Pixels per second that fit `lengthSec` in the viewport. */
export const fitPps = (v: View, lengthSec: number) => clampPps((v.width - gut(v) - END_PAD) / Math.max(1, lengthSec));

/** Mutates `v`: scrolls the least needed to keep time `sec` (the playhead) on screen, with a margin from the edges. */
export function revealTime(v: View, sec: number, margin = 24) {
  if (v.centre) { v.scrollX = centreScroll(v, sec); return; }
  const x = timeToX(v, sec);
  if (x < gut(v)) v.scrollX = Math.max(0, sec * v.pps - margin);
  else if (x > v.width - margin) v.scrollX = gut(v) + sec * v.pps - (v.width - margin);
}

/** Mutates `v`: a zoom change keeps the playhead (or the viewport centre when it is off screen) steady, then keeps it visible. */
export function zoomKeeping(v: View, pps: number, sec: number) {
  const px = timeToX(v, sec);
  zoomAt(v, pps, px > gut(v) && px < v.width ? px : gut(v) + (v.width - gut(v)) / 2);
  revealTime(v, sec);
}

/** Exponential fling decay: velocity (px/ms) after dt ms. */
export const decayVelocity = (vel: number, dtMs: number, tauMs = 325) => vel * Math.exp(-dtMs / tauMs);

const STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600, 7200, 14400, 21600, 43200];
/** Smallest nice step (seconds) whose gap is at least `minGapPx` wide. */
export function tickStep(pps: number, minGapPx = 72): number {
  for (let i = 0; i < STEPS.length; i++) if (STEPS[i]! * pps >= minGapPx) return STEPS[i]!;
  return STEPS[STEPS.length - 1]!;
}
/** Minor ticks per labelled step: a divisor that lands on whole units (4 for 2 s / 2 min / 2 h, 3 for 15 s, 5 otherwise). */
export function minorDivisions(step: number): number {
  return step === 0.2 || step === 2 || step === 120 || step === 7200 || step === 14400 ? 4 : step === 15 || step === 21600 ? 3 : step === 30 || step === 60 || step === 1800 || step === 3600 || step === 43200 ? 6 : 5;
}
/** Ruler label for `sec` on a ruler stepping by `step`: m:ss(.f) at short scales, h:mm:ss once past an hour, h:mm when the step is a minute or more. */
export function formatTick(sec: number, step: number, fps?: number): string {
  // M5P-20: zoomed in to less than a second a step, the ruler reads like the player: MM:SS:FF in the sequence's own frames (an hour in front only past one).
  if (fps && step < 1) {
    const f = Math.round(sec * fps), s = Math.floor(f / fps), two = (n: number) => String(n).padStart(2, "0");
    return `${s >= 3600 ? `${Math.floor(s / 3600)}:` : ""}${two(Math.floor(s / 60) % 60)}:${two(s % 60)}:${two(f % fps)}`;
  }
  const whole = Math.floor(sec + 1e-9);
  const frac = sec - whole;
  const h = Math.floor(whole / 3600), m = Math.floor((whole % 3600) / 60), s = whole % 60;
  const two = (n: number) => String(n).padStart(2, "0");
  if (step >= 60 && h > 0) return `${h}:${two(m)}`;
  if (h > 0) return `${h}:${two(m)}:${two(s)}`;
  return `${m}:${two(s)}${frac > 0.001 ? "." + String(Math.round(frac * 10)) : ""}`;
}

/** Marker names and chapter diamonds are drawn only when a marker's flag has room: below this zoom they collapse to a thin line. */
export const MARKER_NAME_PPS = 20;
/** Whether clips at this zoom are wide enough to carry a filmstrip or waveform (px per second; a clip needs `TILE_MIN` px). */
export const TILE_MIN = 8, NAME_MIN = 56; // M5F-12: TILE_MIN was 28; a 2 s piece at Fit zoom (26 px) shows a cropped thumbnail
/** Clip width (px) -> what to draw: "block" (plain coloured body only), "tiles" (filmstrip / waveform), "name" (tiles and the name). */
export function clipDetail(widthPx: number): "block" | "tiles" | "name" {
  return widthPx >= NAME_MIN ? "name" : widthPx >= TILE_MIN ? "tiles" : "block";
}

/** Zoom and scroll that show [t0, t1] seconds across the timeline width (with a small margin). Null if the range is empty. */
export function viewForRange(v: View, t0: number, t1: number, margin = 24): { pps: number; scrollX: number } | null {
  const span = t1 - t0;
  if (!(span > 0)) return null;
  const pps = clampPps((v.width - gut(v) - 2 * margin) / span);
  return { pps, scrollX: Math.max(0, t0 * pps - margin) };
}
