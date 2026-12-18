/**
 * Blank space on the timeline (M5 lane AG, Eshel after APK 3: "how would a user have a blank empty space between, before or after their videos?").
 * A blank is a real clip: a plain black picture ("Blank.png", made on the device) put on the main track. Being a clip, it can be trimmed, moved,
 * deleted and exported (black frames, no sound) like any photo, and it stays when Magnetic closes gaps. Pure planning; the picture itself is made
 * and imported by the media bin (`useMediaBin.addBlank`). `docs/features/timeline-ops.md` "Blank space".
 */
import type { Op } from "@app/engine-client";
import { mainTrack } from "./ripple";
import { TICKS_PER_SECOND, type Scene } from "./scene";

/** How long a new blank is (CapCut's black clip is 3 s; 2 s is a pause, not a scene, and one drag of its end makes it longer). */
export const BLANK_SECONDS = 2;
/** The blank picture's file name in the media bin. One per project and colour is reused by every later blank. */
export const BLANK_FILE = "Blank.png";

/** The colours a blank can take (the Details swatches); black first, the default. Each colour is its own picture in the bin ("Blank blue.png"). */
export const BLANK_COLOURS = [
  { id: "black", hex: "#000000" }, { id: "white", hex: "#ffffff" }, { id: "grey", hex: "#6b7280" }, { id: "red", hex: "#ef4444" },
  { id: "yellow", hex: "#facc15" }, { id: "green", hex: "#22c55e" }, { id: "blue", hex: "#3b82f6" }, { id: "purple", hex: "#a855f7" }, { id: "pink", hex: "#ec4899" },
] as const;
export type BlankColour = (typeof BLANK_COLOURS)[number]["id"];
/** The bin name of a blank of `colour`. */
export const blankFileName = (colour: BlankColour): string => (colour === "black" ? BLANK_FILE : `Blank ${colour}.png`);
/** The colour of a blank picture named `name`, or null when it is not one. */
export function blankColourOf(name: string | undefined): BlankColour | null {
  if (!name) return null;
  if (name === BLANK_FILE) return "black";
  const m = /^Blank ([a-z]+)\.png$/.exec(name);
  return m && BLANK_COLOURS.some((c) => c.id === m[1]) ? (m[1] as BlankColour) : null;
}
/** Asks the app to give blank clip `clip` the colour `colour` (the Details swatches; handled by App, which owns the media bin). */
export const BLANK_COLOUR_EVENT = "overcut:blank-colour";
export interface BlankColourRequest { clip: string; colour: BlankColour }

export type BlankWhy = "noTrack" | "locked";
export interface BlankPlan {
  /** The ops (splits, moves, then the insert), one undo step with the media's own `add_media` in front. Empty when `why` is set. */
  ops: Op[];
  /** Where the blank starts (ticks). */
  at: number;
  /** The blank's clip id. */
  clip: string;
  why?: BlankWhy;
}

/**
 * Insert a blank of `len` ticks on the main track at `tick` (the playhead), as a ripple insert:
 * - the playhead is put on a whole frame and never past the end of the main track (a blank after the last clip follows it straight away);
 * - a main-track clip under the playhead is split there (with its linked sound, so the pair stays in sync), and its second half moves on;
 * - every clip that starts at or after that point moves `len` later on every unlocked track, so titles, overlays and each picture's own
 *   sound stay with their picture. Music (a sound linked to no picture) stays where it is and plays on under the blank, as Split and
 *   the In/Out cut leave it (audit 7, M1);
 * - a title or overlay that spans the point is left whole: it simply lasts over the blank.
 */
export function blankInsertPlan(scene: Scene, tick: number, len: number, media: string, newId: () => string): BlankPlan {
  const m = mainTrack(scene);
  const clip = newId();
  if (m < 0) return { ops: [], at: 0, clip, why: "noTrack" };
  if (scene.trackLocked[m]) return { ops: [], at: 0, clip, why: "locked" };
  const ft = scene.frameTicks;
  let mainEnd = 0;
  for (let i = scene.trackFirst[m]!; i < scene.trackFirst[m + 1]!; i++) mainEnd = Math.max(mainEnd, scene.tStart[i]! + scene.tDur[i]!);
  const at = Math.max(0, Math.min(Math.round(tick / ft) * ft, mainEnd));
  const ops: Op[] = [];
  const moves: { clip: string; track: string; start: number }[] = [];
  // The main-track clip under the playhead, and with it every clip it is linked to (its own sound): split at `at`, the second halves move on.
  const splitLinks = new Map<string, string>(); // old link -> the link the second halves share
  for (let i = scene.trackFirst[m]!; i < scene.trackFirst[m + 1]!; i++) {
    const s = scene.tStart[i]!, e = s + scene.tDur[i]!;
    if (s < at && e > at && scene.link[i]) splitLinks.set(scene.link[i]!, newId());
  }
  for (let t = 0; t < scene.trackCount; t++) {
    if (scene.trackLocked[t]) continue;
    for (let i = scene.trackFirst[t]!; i < scene.trackFirst[t + 1]!; i++) {
      const s = scene.tStart[i]!, e = s + scene.tDur[i]!, l = scene.link[i]!;
      if (scene.trackKind[t] === 1 && !l) continue; // music stays put
      if (s >= at) { moves.push({ clip: scene.id[i]!, track: scene.trackId[t]!, start: s + len }); continue; }
      if (e <= at) continue;
      const partOfSplit = t === m || (l && splitLinks.has(l));
      if (!partOfSplit) continue; // a title or overlay over the point lasts over the blank
      const n = newId();
      ops.push({ op: "split", clip: scene.id[i]!, at, new_id: n, ...(l && splitLinks.has(l) ? { new_link: splitLinks.get(l)! } : {}) });
      moves.push({ clip: n, track: scene.trackId[t]!, start: at + len });
    }
  }
  // Latest first, so no clip is ever moved onto one that has not moved yet.
  moves.sort((x, y) => y.start - x.start);
  for (const mv of moves) ops.push({ op: "move", clip: mv.clip, track: mv.track, start: mv.start });
  ops.push({ op: "insert_clip", track: scene.trackId[m]!, clip: { id: clip, media, start: at, source_in: 0, duration: len } });
  return { ops, at, clip };
}

/** A blank that fills a gap of the main track exactly (the gap menu's "Fill with blank"): nothing moves. `gap` in seconds. */
export function blankFillPlan(scene: Scene, gap: { start: number; end: number }, media: string, newId: () => string): BlankPlan {
  const m = mainTrack(scene);
  const clip = newId();
  if (m < 0) return { ops: [], at: 0, clip, why: "noTrack" };
  if (scene.trackLocked[m]) return { ops: [], at: 0, clip, why: "locked" };
  const ft = scene.frameTicks;
  const at = Math.round((gap.start * TICKS_PER_SECOND) / ft) * ft, end = Math.round((gap.end * TICKS_PER_SECOND) / ft) * ft;
  if (end - at < ft) return { ops: [], at, clip, why: "noTrack" };
  return { ops: [{ op: "insert_clip", track: scene.trackId[m]!, clip: { id: clip, media, start: at, source_in: 0, duration: end - at } }], at, clip };
}

/** The blank picture: a black PNG the size of the canvas (a still that fits the canvas exactly, so no bars ever show beside it). */
export async function blankPicture(width: number, height: number, colour: BlankColour = "black"): Promise<File> {
  const w = Math.max(2, Math.min(4096, Math.round(width))), h = Math.max(2, Math.min(4096, Math.round(height)));
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const g = c.getContext("2d");
  if (g) { g.fillStyle = BLANK_COLOURS.find((c) => c.id === colour)?.hex ?? "#000000"; g.fillRect(0, 0, w, h); }
  const blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("no PNG"))), "image/png"));
  return new File([blob], blankFileName(colour), { type: "image/png" });
}
