/** Bottom-sheet detents of the phone tool panel (pure maths; the pointer handling is `SheetHandle.tsx`). */
export type Detent = "peek" | "half" | "full";
export const DETENTS: readonly Detent[] = ["peek", "half", "full"];
/** px the peek detent gives to the timeline so one whole lane shows above an Edit sheet (M2.1-UX-19); matches the 250 px block in styles.css `.workspace[data-sheet]`. */
export const LANE_ROOM = 56;
/** The smallest peek: the sheet's handle, its tabs and one 44 px value row. */
export const MIN_PEEK = 160;

/**
 * Sheet heights in px for a viewport of `vh` px. The sheet never takes the whole screen: the picture and the timeline stay visible above it (the shell reflows to what is left; UX r16 PHONE-3).
 * peek (about 28 %: Edit, Speed and Crop open here; the picture keeps its pre-r17 size and one whole lane, the ruler and the playhead stay in view above it,
 * M2.1-UX-19), half (about 55 %) and full (everything except the top bar, the tool bar and a 130 px strip for the picture).
 */
export function detentHeights(vh: number, chrome = 56 + 68 + 12): Record<Detent, number> {
  const full = Math.max(260, vh - chrome - 130);
  // r16 opened at 34 % (min 200, max 300). The r17 player bar's second row (44 px) and the lane's own 60 px then no longer fit above it, so the peek gives
  // LANE_ROOM back: the picture stays as tall as before (styles.css `--pv-h` with a sheet) and the selected clip's lane shows whole.
  const peek = Math.max(MIN_PEEK, Math.min(full - 120, Math.max(200, Math.min(0.34 * vh, 300))) - LANE_ROOM);
  const half = Math.min(full, Math.max(peek + 50, 0.55 * vh));
  const r = Math.round; // whole pixels: a fractional sheet height made the controls inside it 43.99 px tall
  return { peek: r(peek), half: r(Math.max(half, peek + 40)), full: r(Math.max(full, half + 40)) };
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
  const h = detentHeights(vh);
  const r16 = Math.max(200, Math.min(0.34 * vh, 300));
  const peek = Math.round(Math.max(MIN_PEEK, Math.min(r16, roomBelowRuler ?? r16)));
  return { peek, half: Math.max(h.half, peek + 40), full: Math.max(h.full, h.half + 80, peek + 80) };
}
