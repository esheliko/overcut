/** The clip context menu (T-03): which rows it offers and which of them can run for the current selection. Pure; `Timeline.tsx` runs the rows through the same commands as the
 *  toolbar and the keys (split, delete, ripple delete, duplicate, unlink) and the Speed inspector's edit (speed presets). */
import { SPEED_PRESETS } from "../inspector/speedModel";
import type { SoundWhy } from "./detach";
import type { GroupWhy } from "./edit";
import type { FitWhy } from "./fitMusic";

export type ClipMenuId = "split" | "duplicate" | "delete" | "rippleDelete" | "unlink" | "detachAudio" | "attachAudio" | "group" | "ungroup" | "mute" | "replace" | "extend" | "fitToVideo" | "nest" | "openNest" | "moveEarlier" | "moveLater" | "spaceBefore" | "spaceAfter" | "beats" | "scenes" | "silence" | "beatEdit" | `speed:${number}`;
/** Why a row is unavailable: an i18n key suffix (`timeline.why.<reason>`). */
export type ClipMenuWhy = "select" | "linked" | "one" | "still" | "locked" | "silent" | "ungrouped" | "cantHop" | SoundWhy | GroupWhy | FitWhy;
export interface ClipMenuItem { id: ClipMenuId; section?: "clip" | "speed"; disabled: boolean; why?: ClipMenuWhy }

export interface ClipMenuState {
  /** Clips selected (a linked picture and sound count as one). */
  clips: number;
  /** Any selected clip is linked to a partner. */
  anyLinked: boolean;
  /** Every selected clip lies on a locked track (nothing can be edited). */
  allLocked: boolean;
  /** The selection is a still picture (speed does not apply). */
  still: boolean;
  /** The selection has a sound to mute (an audio clip, or a picture with its linked sound), and every such sound is already muted. */
  sound: boolean;
  muted: boolean;
  /** Why Detach audio / Attach audio cannot run (`detachOps` / `attachOps`), null when it can; absent = not offered. */
  detach?: SoundWhy | null;
  attach?: SoundWhy | null;
  /** Why Group cannot run (`groupOps`), null when it can; whether any selected clip is grouped (Ungroup). Absent = not offered (T2-01). */
  group?: GroupWhy | null;
  grouped?: boolean;
  /** Why "Trim to the video" cannot run for the selected sounds (`fitToVideoPlan`), null when it can; absent = no sound selected, not offered (UX r17). */
  fit?: FitWhy | null;
  /** M4 T2-03: "Make nested clip" is offered (absent = not); `open`: the selection is one nested clip ("Open nested clip"). */
  nest?: { open: boolean };
  /** A2: whether the selection can hop over its neighbour on each side (`hopStep`); absent = not offered. */
  hop?: { earlier: boolean; later: boolean };
  /** M5 lane AG: the selection is one sound on its own (music): "Detect beats" is offered, as CapCut's Beats is on a music clip. */
  beats?: boolean;
  /** M5 lane AG (a findable way to leave space with Magnetic on): the selection holds a main-track clip, so "Add space before / after" are offered. */
  space?: boolean;
  /** M5 lane AQ: the selection is one video clip ("Split into scenes") / one clip with sound ("Remove silent parts"). Absent = not offered. */
  scenes?: boolean;
  silence?: boolean;
  /** AI-12: Cut to the beat is possible (a song and two or more pictures). */
  beatEdit?: boolean;
}

export function clipMenuItems(s: ClipMenuState): ClipMenuItem[] {
  const none = s.clips === 0;
  const edit = (id: ClipMenuId, section?: "clip"): ClipMenuItem => ({ id, section, disabled: none || s.allLocked, why: none ? "select" : s.allLocked ? "locked" : undefined });
  const speedWhy: ClipMenuWhy | undefined = none ? "select" : s.clips > 1 ? "one" : s.still ? "still" : s.allLocked ? "locked" : undefined;
  return [
    edit("split", "clip"), edit("duplicate"), edit("delete"), edit("rippleDelete"),
    edit("replace"), edit("extend"), // T2-03: "Replace with…" (asks which media) and "Extend edit to playhead"
    { id: "unlink", disabled: none || !s.anyLinked, why: none ? "select" : !s.anyLinked ? "linked" : undefined },
    ...(s.detach === undefined ? [] : [{ id: "detachAudio" as const, disabled: s.detach !== null, why: s.detach ?? undefined }]),
    ...(s.attach === undefined ? [] : [{ id: "attachAudio" as const, disabled: s.attach !== null, why: s.attach ?? undefined }]),
    ...(s.group === undefined ? [] : [{ id: "group" as const, disabled: none || s.group !== null, why: none ? "select" as const : s.group ?? undefined }]),
    ...(s.grouped === undefined ? [] : [{ id: "ungroup" as const, disabled: none || !s.grouped, why: none ? "select" as const : !s.grouped ? "ungrouped" as const : undefined }]),
    ...(s.fit === undefined ? [] : [{ id: "fitToVideo" as const, disabled: s.fit !== null, why: s.fit ?? undefined }]),
    ...(s.nest === undefined ? [] : [...(s.nest.open ? [{ id: "openNest" as const, disabled: false }] : []), edit("nest")]),
    ...(s.hop === undefined ? [] : [
      { id: "moveEarlier" as const, disabled: none || s.allLocked || !s.hop.earlier, why: none ? "select" as const : s.allLocked ? "locked" as const : !s.hop.earlier ? "cantHop" as const : undefined },
      { id: "moveLater" as const, disabled: none || s.allLocked || !s.hop.later, why: none ? "select" as const : s.allLocked ? "locked" as const : !s.hop.later ? "cantHop" as const : undefined },
    ]),
    ...(s.space ? [edit("spaceBefore"), edit("spaceAfter")] : []),
    ...(s.beats ? [{ id: "beats" as const, disabled: false }] : []),
    ...(s.scenes ? [edit("scenes")] : []),
    ...(s.silence ? [edit("silence")] : []),
    ...(s.beatEdit ? [{ id: "beatEdit" as const, disabled: false }] : []),
    { id: "mute", disabled: none || !s.sound || s.allLocked, why: none ? "select" : !s.sound ? "silent" : s.allLocked ? "locked" : undefined },
    ...SPEED_PRESETS.map((x): ClipMenuItem => ({ id: `speed:${x}`, section: "speed", disabled: speedWhy !== undefined, why: speedWhy })),
  ];
}
