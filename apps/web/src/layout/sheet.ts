/** Bottom-sheet detents of the phone tool panel (pure maths; the pointer handling is `SheetHandle.tsx`). */
export type Detent = "peek" | "half" | "full";
export const DETENTS: readonly Detent[] = ["peek", "half", "full"];
/** px the peek detent gives to the timeline so one whole lane shows above an Edit sheet (M2.1-UX-19); matches the 250 px block in styles.css `.workspace[data-sheet]`. */
export const LANE_ROOM = 56;
/** The smallest peek: the sheet's handle, its tabs and one 44 px value row. */
export const MIN_PEEK = 160;

/**
 * px the half and full detents leave between the top bar and the sheet besides the picture (M3 W5, B-07): the stage's padding, the one-row player bar, the
 * ruler and the top 40 px of a lane, so the playhead and the clip under it stay in view at every detent (styles.css `.workspace[data-sheet="half"|"full"]`).
 */
export const KEEP_BESIDE_PICTURE = 144;
/** The picture's floor with a sheet open (M3 FP-3, styles.css `--pv-floor`): 160 px, or 64 % of its sheet-closed height (38dvh), i.e. 40 % of its area. */
export const pictureFloor = (vh: number): number => Math.min(160, 0.64 * 0.38 * vh);
/** What half and full leave above the sheet: the picture's floor plus the rest (was a fixed 200 px, a 56 px picture). */
export const keepAbove = (vh: number): number => KEEP_BESIDE_PICTURE + pictureFloor(vh);

/**
 * Sheet heights in px for a viewport of `vh` px. The sheet never takes the whole screen: the picture and the timeline stay visible above it (the shell reflows to what is left; UX r16 PHONE-3).
 * peek (about 28 %: Edit, Speed, Crop, Text, Audio and Captions open here; the picture keeps at least 40 % of its area and one whole lane, the ruler and
 * the playhead stay in view above it, M2.1-UX-19 / M3 W5), half (about 55 %, at most between peek and full) and full (everything except the top bar,
 * the tool bar and `keep` px for the picture, the player bar, the ruler and a lane).
 */
export function detentHeights(vh: number, chrome = 56 + 68 + 12, keep = keepAbove(vh)): Record<Detent, number> {
  // r16 opened at 34 % (min 200, max 300). The r17 player bar's second row (44 px) and the lane's own 60 px then no longer fit above it, so the peek gives
  // LANE_ROOM back: the picture stays as tall as before (styles.css `--pv-h` with a sheet) and the selected clip's lane shows whole.
  const peek = Math.max(MIN_PEEK, Math.min(Math.max(260, vh - chrome - 130) - 120, Math.max(200, Math.min(0.34 * vh, 300))) - LANE_ROOM);
  // Full never takes the picture's floor (M3 FP-3); on a short phone it is close to the peek (or the peek itself), half halfway, and the sheet scrolls.
  const top = Math.max(peek, vh - chrome - keep);
  const half = top - peek >= 90 ? Math.min(Math.max(peek + 50, 0.55 * vh), top - 40) : peek + (top - peek) / 2;
  const r = Math.round; // whole pixels: a fractional sheet height made the controls inside it 43.99 px tall
  return { peek: r(peek), half: r(half), full: r(top) };
}

/**
 * A phone tool sheet's heights (editing polish EP-12), now that it lies over the tool strip (`strip` px): peek as before plus the strip, but at least
 * 40 px under half; half = `room` (everything under the player row) less `keep`, the ruler and one lane that stay in view so the playhead and the clip can
 * still be seen, scrubbed and trimmed (the picture keeps its size); full = half plus `give`, the px the picture gives up down to its floor. With nothing measured
 * yet (`room` 0) half is the older half plus the strip.
 */
export function phoneToolHeights(vh: number, strip: number, room: number, give: number, keep = 0): Record<Detent, number> {
  const old = detentHeights(vh);
  // Half first (the picture keeps its size, the ruler and a lane stay above it); the peek is then the smaller sheet that gives the timeline more lanes.
  const half = room > 0 ? Math.max(160, room - keep) : old.half + strip;
  const peek = Math.max(120, Math.min(old.peek + strip, half - 40));
  const r = Math.round;
  return { peek: r(peek), half: r(half), full: r(Math.max(half + 40, half + give)) };
}

/** The shortest sheet that still holds a handle, a tab row and one 44 px row of controls (B0-2). */
export const MIN_FIT = 120;

/**
 * M5 B0-2: a phone tool sheet is sized to its content, like CapCut's panels. `natural` is the sheet's height with nothing scrolled away (measured by
 * `SheetHandle`); no detent is taller than that, so a short tool (Speed's presets, a mask list) leaves the timeline its lanes instead of an empty band.
 * A tall tool keeps the detents as they are (the picture's size and the lane above the sheet do not change). 0 = not measured yet.
 */
export function fitHeights(heights: Record<Detent, number>, natural: number): Record<Detent, number> {
  if (!(natural > 0)) return heights;
  const cap = Math.max(MIN_FIT, Math.ceil(natural));
  return { peek: Math.min(heights.peek, cap), half: Math.min(heights.half, cap), full: Math.min(heights.full, cap) };
}

/**
 * Where a drag that ended at height `h` with vertical velocity `v` (px per ms, positive = moving down) settles: the detent nearest to where the
 * sheet was heading (the position it would reach 180 ms later), or "close" when that is well below the peek height.
 */
export function settle(h: number, v: number, heights: Record<Detent, number>): Detent | "close" {
  const target = h - v * 180;
  if (target < heights.peek * 0.7) return "close";
  let best: Detent = "peek";
  for (const d of DETENTS) if (Math.abs(heights[d] - target) < Math.abs(heights[best] - target)) best = d;
  return best;
}

/** One step up (+1) or down (-1) the detents, or null when already at the end (down from peek closes). */
export const stepDetent = (cur: Detent, dir: 1 | -1): Detent | null => DETENTS[DETENTS.indexOf(cur) + dir] ?? null;

/**
 * The Media sheet's detents (M2.1-UX-20): it opens at a peek whose top edge sits just under the timeline's ruler, so the transport and the playhead stay
 * in view (r16 opened it at half, over both). `roomBelowRuler` is the px from the ruler's bottom edge to the sheet's bottom edge (the tool strip), measured;
 * the peek is never taller than the r16 peek (34 %) nor shorter than MIN_PEEK. Half and full are the Edit sheet's.
 */
export function mediaDetentHeights(vh: number, roomBelowRuler: number | undefined): Record<Detent, number> {
  const h = detentHeights(vh, undefined, 130); // the Media sheet lies over the shell (it does not reflow it): r16's full, 130 px for the picture
  const r16 = Math.max(200, Math.min(0.34 * vh, 300));
  const peek = Math.round(Math.max(MIN_PEEK, Math.min(r16, roomBelowRuler ?? r16)));
  return { peek, half: Math.max(h.half, peek + 40), full: Math.max(h.full, h.half + 80, peek + 80) };
}
