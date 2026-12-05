/** Bottom-sheet detents of the phone tool panel (pure maths; the pointer handling is `SheetHandle.tsx`). */
export type Detent = "peek" | "half" | "full";
export const DETENTS: readonly Detent[] = ["peek", "half", "full"];
/** px the peek detent gives to the timeline so one whole lane shows above an Edit sheet (M2.1-UX-19); matches the 250 px block in styles.css `.workspace[data-sheet]`. */
export const LANE_ROOM = 56;
/** The smallest peek: the sheet's handle, its tabs and one 44 px value row. */
export const MIN_PEEK = 160;

/**
 * px the half and full detents leave between the top bar and the sheet (M3 W5, B-07): a 56 px picture, the stage's padding, the one-row player bar, the
 * ruler and the top 40 px of a lane, so the playhead and the clip under it stay in view at every detent (styles.css `.workspace[data-sheet="half"|"full"]`).
 */
export const KEEP_ABOVE = 200;

/**
 * Sheet heights in px for a viewport of `vh` px. The sheet never takes the whole screen: the picture and the timeline stay visible above it (the shell reflows to what is left; UX r16 PHONE-3).
 * peek (about 28 %: Edit, Speed, Crop, Text, Audio and Captions open here; the picture keeps at least 40 % of its area and one whole lane, the ruler and
 * the playhead stay in view above it, M2.1-UX-19 / M3 W5), half (about 55 %, at most between peek and full) and full (everything except the top bar,
 * the tool bar and `keep` px for the picture, the player bar, the ruler and a lane).
 */
export function detentHeights(vh: number, chrome = 56 + 68 + 12, keep = KEEP_ABOVE): Record<Detent, number> {
  const full = Math.max(260, vh - chrome - keep);
  // r16 opened at 34 % (min 200, max 300). The r17 player bar's second row (44 px) and the lane's own 60 px then no longer fit above it, so the peek gives
  // LANE_ROOM back: the picture stays as tall as before (styles.css `--pv-h` with a sheet) and the selected clip's lane shows whole.
  const peek = Math.max(MIN_PEEK, Math.min(Math.max(260, vh - chrome - 130) - 120, Math.max(200, Math.min(0.34 * vh, 300))) - LANE_ROOM);
  // Half stays at least 40 px under full: on a short phone full is close to the peek.
  const top = Math.max(full, peek + 80);
  const half = Math.min(Math.max(peek + 50, 0.55 * vh), top - 40);
  const r = Math.round; // whole pixels: a fractional sheet height made the controls inside it 43.99 px tall
  return { peek: r(peek), half: r(half), full: r(top) };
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
