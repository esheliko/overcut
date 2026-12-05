/**
 * Safe-area guides for the preview (M3 T3-05, PV-03). Pure geometry in fractions of the canvas (0..1), so the overlay scales with the picture.
 * The guides are drawn by the UI over the preview only: the compositor and the export never see them.
 */

export interface Box { x: number; y: number; w: number; h: number }
export interface SafeAreas {
  /** Action safe: 90% of each side (5% in from every edge). */
  action: Box;
  /** Title safe: 80% of each side (10% in from every edge). */
  title: Box;
  /** Only for a vertical canvas: where social apps usually lay their own buttons and text over a video (top bar, side buttons, caption). */
  social: { id: "top" | "side" | "caption"; box: Box }[];
}

const inset = (share: number): Box => { const m = (1 - share) / 2; return { x: m, y: m, w: share, h: share }; };

/** A canvas taller than it is wide (9:16, 4:5, …) counts as vertical. */
export const isVertical = (size: { width: number; height: number }): boolean => size.height > size.width;

/** The guides for a canvas of `size`. The social zones are the common ground of the big short-video apps (a top bar, a column of buttons on
 *  the right, the caption and account name at the bottom), not any one app's exact layout. */
export function safeAreas(size: { width: number; height: number }): SafeAreas {
  return {
    action: inset(0.9),
    title: inset(0.8),
    social: isVertical(size)
      ? [
          { id: "top", box: { x: 0, y: 0, w: 1, h: 0.1 } },
          { id: "side", box: { x: 0.84, y: 0.4, w: 0.16, h: 0.45 } },
          { id: "caption", box: { x: 0, y: 0.8, w: 0.84, h: 0.2 } },
        ]
      : [],
  };
}

const KEY = "overcut.safeAreas";
/** The Safe areas switch is a per-device convenience (not project data): remembered in local storage, off when storage is unavailable. */
export function loadSafeAreas(): boolean { try { return localStorage.getItem(KEY) === "on"; } catch { return false; } }
export function saveSafeAreas(on: boolean): void { try { if (on) localStorage.setItem(KEY, "on"); else localStorage.removeItem(KEY); } catch { /* not remembered */ } }
