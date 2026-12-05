/** The preview / timeline split (pure parts; the draggable edge is `Splitter.tsx`). */
const KEY = "overcut.layout.timelineRow";
/** The smallest timeline that still shows a toolbar and two lanes, and the smallest preview that is still worth looking at. */
export const MIN_TIMELINE = 140;
export const MIN_PREVIEW = 160;

/** `px` kept inside what the workspace (`room` px tall, panels and gaps included) allows. Infinity gives the largest, 0 the smallest. */
export function clampTimelineRow(px: number, room: number): number {
  const max = Math.max(MIN_TIMELINE, room - MIN_PREVIEW - 12);
  return Math.round(Math.min(max, Math.max(MIN_TIMELINE, px)));
}

/** The timeline's canvas rows, in px: the ruler and one lane (timeline/draw.ts). */
const TL_RULER = 30, TL_LANE = 60;
/** Lanes the default height is made for. More lanes scroll inside the timeline; fewer leave room for the drop zone (UX r17 M2.1-UX-2). */
const FIT_LANES = 3;
/** Desktop (M3 FD-5): the lanes of a typical project with titles and subtitles. */
export const DESK_FIT_LANES = 5;
/** Desktop: the five-lane fit only takes room the preview / Details row can spare (it keeps at least this much). */
const DESK_KEEP_TOP = 450;
/**
 * The default timeline height for a workspace `room` px tall. It never depends on the track count, so adding a lane does not resize the preview
 * or Details (lanes scroll inside, as in CapCut: M2.1-UX-2).
 * - Desktop (`desk`, `chrome` = the toolbar and overview strip, measured): the toolbar, the ruler and five lanes, at least 40% of the room and at
 *   most 55%, and only while the row above keeps 450 px (M3 FD-5; was about 40%, at least three lanes, at most 50%, r16 DESK-4). Without `desk` and `chrome`: that older rule.
 * - Tablet (`chrome` = the toolbar's height, measured): exactly the toolbar, the ruler and three lanes (two lanes and the drop zone take the same
 *   height), so no empty band sits under the last lane while the Media panel above is cut off (M2.1-UX-3).
 */
export function autoTimelineRow(room: number, chrome?: number, desk = false): number {
  if (desk) {
    // M3 FD-5: a typical project (a title, a subtitle track, a picture and its sound, music) is five lanes; at 1440x900 the fifth was below the fold.
    // Still not by track count: the default fits five lanes (at most 55% of the room, at least 40%), a sixth scrolls inside.
    // Only where the row above keeps DESK_KEEP_TOP px: Details shows its whole Transform section without scrolling (UX r15, ux-r15-c.spec) and the
    // preview keeps its size. 1440x900 and up fit the five lanes; 1280x800 stays at 40% (four lanes, the fifth scrolls in).
    const need = (chrome ?? 56) + TL_RULER + DESK_FIT_LANES * TL_LANE + 4;
    return clampTimelineRow(Math.min(0.55 * room, Math.max(0.4 * room, Math.min(need, room - DESK_KEEP_TOP))), room);
  }
  if (chrome !== undefined) return clampTimelineRow(Math.min(0.5 * room, chrome + TL_RULER + FIT_LANES * TL_LANE + 4), room);
  const need = 56 + TL_RULER + 64 + FIT_LANES * TL_LANE; // toolbar, ruler, the add-track row and three lanes
  return clampTimelineRow(Math.min(0.5 * room, Math.max(0.4 * room, need)), room);
}

export function readTimelineRow(): number | null {
  try {
    const v = Number(localStorage.getItem(KEY));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch { return null; }
}

export function writeTimelineRow(px: number | null): void {
  try {
    if (px === null) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, String(Math.round(px)));
  } catch { /* storage unavailable: the size just is not remembered */ }
}

/* Phone portrait (UX r15 D7): the grab bar moves the PICTURE's height (the timeline takes what is left). The size is kept as a share of the workspace height. */
const PV_KEY = "overcut.layout.phonePreview";
/** The picture keeps at least this share of the workspace height, and the timeline at least `MIN_PHONE_TIMELINE` px (toolbar, ruler and a lane or two). */
export const MIN_PREVIEW_SHARE = 0.3;
export const MIN_PHONE_TIMELINE = 260;
/**
 * A picture (canvas) height in px kept inside what the workspace allows. `room` = workspace height; `other` = everything that is neither the preview panel nor
 * the timeline (top rows, tool strip); `chrome` = the preview panel's height minus the picture (player bar, padding). The whole preview panel keeps
 * at least `MIN_PREVIEW_SHARE` of the room, the timeline at least `MIN_PHONE_TIMELINE` px.
 */
export function clampPicture(px: number, room: number, other: number, chrome: number): number {
  const max = Math.max(72, room - other - chrome - MIN_PHONE_TIMELINE);
  const min = Math.min(max, Math.max(72, Math.round(room * MIN_PREVIEW_SHARE) - chrome));
  return Math.round(Math.min(max, Math.max(min, px)));
}
/** Three or more tracks get a smaller default picture, so the timeline shows them all. */
export const MANY_TRACKS = 3;
export function readPictureShare(): number | null {
  try {
    const v = Number(localStorage.getItem(PV_KEY));
    return Number.isFinite(v) && v > 0 && v < 1 ? v : null;
  } catch { return null; }
}
export function writePictureShare(share: number | null): void {
  try {
    if (share === null) localStorage.removeItem(PV_KEY);
    else localStorage.setItem(PV_KEY, share.toFixed(4));
  } catch { /* storage unavailable: the size just is not remembered */ }
}
