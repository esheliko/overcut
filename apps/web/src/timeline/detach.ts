/** Detach and attach audio (T2-02, `docs/features/timeline-ops.md`). Pure: scene (+ project for new tracks) in, engine ops out. One user action = one op list = one undo step. */
import type { Op, Project } from "@app/engine-client";
import type { Scene } from "./scene";
import { planSound } from "./soundLane";

/** Why a detach or attach cannot run: an i18n key suffix (`timeline.why.<reason>`). */
export type SoundWhy = "select" | "picture" | "detached" | "pair" | "media" | "sync" | "locked";

const isPicture = (s: Scene, i: number) => s.trackKind[s.clipTrack[i]!] === 0 && s.mediaById.get(s.media[i]!)?.kind === "video";
const isSound = (s: Scene, i: number) => s.trackKind[s.clipTrack[i]!] === 1;
const locked = (s: Scene, i: number) => !!s.trackLocked[s.clipTrack[i]!];

/** The selected video pictures that have their sound linked to them (on an audio track). */
function withSound(s: Scene, i: number): boolean {
  const g = s.link[i] ? s.linkGroups.get(s.link[i]!) : undefined;
  return !!g && g.some((o) => o !== i && isSound(s, o));
}

/** An audio clip of the same media that lines up with picture `p` and overlaps it in time. */
function hasLinedUpSound(s: Scene, p: number): boolean {
  const end = s.tStart[p]! + s.tDur[p]!;
  for (let j = 0; j < s.clipCount; j++) {
    if (!isSound(s, j) || s.media[j] !== s.media[p] || s.speedNum[j] !== s.speedNum[p] || s.speedDen[j] !== s.speedDen[p]) continue;
    if (alignedStart(s, p, j) === s.tStart[j] && s.tStart[j]! < end && s.tStart[j]! + s.tDur[j]! > s.tStart[p]!) return true;
  }
  return false;
}

/**
 * Detach: every selected picture of a video stops being linked to its sound (`detach_audio`): the sound stays where it is as a clip of its own,
 * and is played once. A picture whose sound was deleted gets it back as a new sound clip at the same time on a free audio track (a new one
 * when none is free, same undo step). Pictures on locked tracks are skipped.
 */
export function detachOps(scene: Scene, project: Project | null, sel: readonly number[], newId: () => string): { ops: Op[]; why: SoundWhy | null } {
  const pics = sel.filter((i) => isPicture(scene, i));
  if (sel.length === 0) return { ops: [], why: "select" };
  if (pics.length === 0) return { ops: [], why: "picture" };
  const free = pics.filter((i) => !locked(scene, i));
  if (free.length === 0) return { ops: [], why: "locked" };
  const linked = free.filter((i) => withSound(scene, i));
  // A picture whose sound is still there, unlinked but lined up (just detached), has nothing to detach: no second copy of the sound.
  const lone = free.filter((i) => !withSound(scene, i) && !hasLinedUpSound(scene, i));
  const ops: Op[] = linked.map((i) => ({ op: "detach_audio" as const, clip: scene.id[i]! }));
  if (lone.length > 0 && project) {
    const plan = planSound(project, lone.map((i) => ({ start: scene.tStart[i]!, end: scene.tStart[i]! + scene.tDur[i]! })), newId);
    ops.unshift(...plan.ops);
    lone.forEach((i, k) => ops.push({ op: "detach_audio", clip: scene.id[i]!, sound: newId(), track: plan.tracks[k]! }));
  }
  return { ops, why: ops.length ? null : "detached" };
}

/** Where `sound` must start to line up with `pic` (the same source tick at the same timeline tick), or null when that is not a whole tick. */
export function alignedStart(scene: Scene, pic: number, sound: number): number | null {
  const n = scene.speedNum[pic]!, d = scene.speedDen[pic]!;
  const src = (scene.tSrcIn[sound]! - scene.tSrcIn[pic]!) * d;
  if (src % n !== 0) return null;
  return scene.tStart[pic]! + src / n;
}

/** A picture or sound `i` already linked to a clip of the other kind. */
const joined = (s: Scene, i: number) => !!s.link[i] && (s.linkGroups.get(s.link[i]!) ?? []).some((o) => o !== i && isSound(s, o) !== isSound(s, i));

/** The ops that line `s` up with `p` (a move on its own track when needed) and link them, or the reason it cannot. */
function joinOps(scene: Scene, p: number, s: number, link: string): { ops: Op[]; why: SoundWhy | null } {
  if (scene.media[p] !== scene.media[s] || scene.speedNum[p] !== scene.speedNum[s] || scene.speedDen[p] !== scene.speedDen[s]) return { ops: [], why: "media" };
  if (locked(scene, s)) return { ops: [], why: "locked" };
  const at = alignedStart(scene, p, s);
  if (at === null || at < 0) return { ops: [], why: "sync" };
  const ops: Op[] = [];
  if (at !== scene.tStart[s]) {
    const t = scene.clipTrack[s]!;
    const end = at + scene.tDur[s]!;
    for (let j = scene.trackFirst[t]!; j < scene.trackFirst[t + 1]!; j++) {
      if (j !== s && scene.tStart[j]! < end && scene.tStart[j]! + scene.tDur[j]! > at) return { ops: [], why: "sync" };
    }
    ops.push({ op: "move", clip: scene.id[s]!, track: scene.trackId[t]!, start: at });
  }
  ops.push({ op: "attach_audio", picture: scene.id[p]!, sound: scene.id[s]!, link });
  return { ops, why: null };
}

/**
 * Attach: a picture and a sound of the same media at the same speed. The selection is that picture and that sound, or just one of them (a
 * phone selects one clip): then its partner is the unjoined clip of the other kind from the same file that needs the smallest move to line
 * up. When the sound does not line up with the picture it is first moved into line on its own track (same undo step; refused when that
 * place is taken or before 0), then the two are linked with a new link id (`attach_audio`), so they select, move, trim and delete together.
 */
export function attachOps(scene: Scene, sel: readonly number[], link: string): { ops: Op[]; why: SoundWhy | null } {
  if (sel.length === 0) return { ops: [], why: "select" };
  const pics = sel.filter((i) => isPicture(scene, i));
  const sounds = sel.filter((i) => isSound(scene, i));
  if (sel.length === 2 && pics.length === 1 && sounds.length === 1) {
    if (scene.link[pics[0]!] && scene.link[pics[0]!] === scene.link[sounds[0]!]) return { ops: [], why: "pair" };
    return joinOps(scene, pics[0]!, sounds[0]!, link);
  }
  if (sel.length !== 1 || joined(scene, sel[0]!) || (pics.length === 0 && sounds.length === 0)) return { ops: [], why: "pair" };
  const one = sel[0]!;
  const want = pics.length ? (j: number) => isSound(scene, j) : (j: number) => isPicture(scene, j);
  let best: { ops: Op[]; why: SoundWhy | null; cost: number } | null = null;
  for (let j = 0; j < scene.clipCount; j++) {
    if (!want(j) || joined(scene, j) || scene.media[j] !== scene.media[one]) continue;
    const [p, s] = pics.length ? [one, j] : [j, one];
    const r = joinOps(scene, p, s, link);
    const at = alignedStart(scene, p, s);
    const cost = at === null ? Infinity : Math.abs(at - scene.tStart[s]!);
    if (r.why === null && (!best || cost < best.cost)) best = { ...r, cost };
  }
  return best ? { ops: best.ops, why: null } : { ops: [], why: "pair" };
}
