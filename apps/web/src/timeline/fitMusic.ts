/** "Trim to the video" (M2.1-UX-8): sound that runs on after the last picture is cut at the picture's end, so the project ends with the video and the
 *  export has no black tail. Pure; one plan = one edit (a batch of `trim_out`s, ADR 0006), so it is one undo step. Times are ticks. */
import type { Clip, Op } from "@app/engine-client";
import { audioOp, audioOf, maxFadeTicks } from "../inspector/audioModel";
import { batchOp } from "./edit";
import { TICKS_PER_SECOND, type Scene } from "./scene";

/** Where the picture ends: the latest clip end on a shown video track, or 0 when there is no picture (a sound-only project has nothing to fit). */
export function pictureEndTicks(scene: Scene): number {
  let end = 0;
  for (let t = 0; t < scene.trackCount; t++) {
    if (scene.trackKind[t] !== 0 || scene.trackHidden[t]) continue;
    for (let i = scene.trackFirst[t]!; i < scene.trackFirst[t + 1]!; i++) end = Math.max(end, scene.tStart[i]! + scene.tDur[i]!);
  }
  return end;
}

/** What Fit fits on a phone (audit 3, O1; a desktop Fit shows the whole project): the picture, when there is one. Music running on past the video (a 30 s song under 19 s of clips) made every clip a
 *  sliver and Fit looked like it did nothing; the tail stays a scroll away, and "Trim to the video" offers to cut it. Seconds. */
export function fitSeconds(scene: Scene, lengthSec: number): number {
  const pic = pictureEndTicks(scene) / TICKS_PER_SECOND;
  return pic > 0 ? Math.min(lengthSec, pic) : lengthSec;
}

/** How far the sound runs past the picture, for the offer: whole seconds from 10 s, else rounded UP to a tenth, so a short overrun never reads
 *  "0 s" (C-04: a 1.07 s tone under a 1.02 s clip said "The sound runs 0 s past the video"). */
export function overrunLabel(seconds: number): string {
  if (seconds >= 9.95) return String(Math.round(seconds));
  return String(Math.max(0.1, Math.ceil(seconds * 10 - 1e-6) / 10));
}

/** Why the action cannot run: no picture, nothing runs past it, or every such sound is on a locked track. */
export type FitWhy = "noPicture" | "fits" | "locked";
export interface FitPlan { ops: Op[]; clips: number[]; why: FitWhy | null }

/** A sound clip (audio track) that starts before the picture ends and ends after it by at least half a frame. Linked camera sound is left alone: it trims with its picture. */
function runsOn(scene: Scene, i: number, end: number): boolean {
  if (scene.trackKind[scene.clipTrack[i]!] !== 1 || scene.link[i]) return false;
  const s = scene.tStart[i]!, e = s + scene.tDur[i]!;
  return s + scene.frameTicks <= end && e - end > scene.frameTicks / 2;
}

/** The trims that end every sound running past the picture at the picture's end. `only`: just these clips (the clip menu, a selection); null = every sound clip. */
export function fitToVideoPlan(scene: Scene, only: readonly number[] | null = null): FitPlan {
  const end = pictureEndTicks(scene);
  if (end <= 0) return { ops: [], clips: [], why: "noPicture" };
  const pool = only ?? Array.from({ length: scene.clipCount }, (_, i) => i);
  const over = pool.filter((i) => runsOn(scene, i, end));
  if (over.length === 0) return { ops: [], clips: [], why: "fits" };
  const free = over.filter((i) => !scene.trackLocked[scene.clipTrack[i]!]);
  if (free.length === 0) return { ops: [], clips: [], why: "locked" };
  return { ops: batchOp(free.map((i): Op => ({ op: "trim_out", clip: scene.id[i]!, end }))), clips: free, why: null };
}

/** What the offer remembers for a project: every clip id it has looked at, and every sound (media id) it has already been about. */
export interface OverrunMemory { ids: Set<string>; offered: Set<string> }

/**
 * Sound clips that are new in `scene` since `mem.ids` (clip ids) and run past the picture: what the one-time "Trim to the video" offer is about.
 * Sim8 D5: it is about an edit the person made, once. So it never counts
 *  - a clip while `quiet` (the project as it opened); the first import into an empty project comes in pre-marked in `mem.offered` (`media/importBatch`:
 *    the app laid that out, nobody edited yet; the export dialog still offers the fit),
 *  - the camera's own sound (its media also has a picture on the timeline: a camera file's audio often runs a little past its video),
 *  - a sound it already offered for (a split, a move or an undo makes new clip ids of the same song: the same situation, not a new one).
 * Adds every clip id to `mem.ids`, and each sound it offers for (or passes quietly) to `mem.offered`.
 */
export function newOverrun(scene: Scene, mem: OverrunMemory, quiet = false): number[] {
  const end = pictureEndTicks(scene), out: number[] = [];
  const pictures = new Set<string>();
  for (let i = 0; i < scene.clipCount; i++) if (scene.trackKind[scene.clipTrack[i]!] === 0 && scene.media[i]) pictures.add(scene.media[i]!);
  for (let i = 0; i < scene.clipCount; i++) {
    const id = scene.id[i]!, media = scene.media[i] ?? "";
    if (mem.ids.has(id)) continue;
    mem.ids.add(id);
    if (end <= 0 || !runsOn(scene, i, end) || scene.trackLocked[scene.clipTrack[i]!]) continue;
    if (pictures.has(media)) continue;
    if (media && mem.offered.has(media)) continue;
    if (media) mem.offered.add(media);
    if (!quiet) out.push(i);
  }
  return out;
}

/** The fade-out a song gets when it is cut to the video on import (BL-4, CapCut does the same): 2 s, or less on a short clip (never past half of it). */
export const IMPORT_FADE_TICKS = 2 * TICKS_PER_SECOND;

/** `fitToVideoPlan` for music that has just come in: the same trims, plus a short fade-out on each so the cut does not click. One batch = one undo step.
 *  `find` gives the project clip (its other audio settings are kept); a clip it cannot find is trimmed without the fade. */
export function importFitPlan(scene: Scene, only: readonly number[], find: (id: string) => Clip | undefined): FitPlan {
  const plan = fitToVideoPlan(scene, only);
  if (plan.ops.length === 0) return plan;
  const end = pictureEndTicks(scene), ops: Op[] = [];
  for (const i of plan.clips) {
    ops.push({ op: "trim_out", clip: scene.id[i]!, end });
    const c = find(scene.id[i]!);
    const dur = end - scene.tStart[i]!;
    if (!c) continue;
    const fade = Math.min(IMPORT_FADE_TICKS, maxFadeTicks(dur));
    if (fade <= 0 || audioOf(c).fadeOut > 0) continue; // a fade the person already set stays
    ops.push(audioOp({ ...c, duration: dur }, { ...audioOf(c), fadeOut: fade }));
  }
  return { ...plan, ops: batchOp(ops) };
}

/** A take from the Voice-over panel ("Voice-over 3.wav"): recorded on purpose at a place, so it is never cut to the video on its own. */
export const isVoiceOverName = (name: string): boolean => /^Voice-over \d+\.wav$/i.test(name);
