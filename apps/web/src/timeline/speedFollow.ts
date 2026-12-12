/** Lane L (M12): overlays and titles that sit over a clip stay over the same part of it when its speed changes. A speed change shortens or lengthens the clip
 *  (and its linked sound) but leaves a picture overlay or a title above it where it was, so it now covers the wrong moment. This reads the project before and
 *  after a speed change and plans the edit that scales those overlays' start and length by the same factor: offered, not forced (Undo takes it back). Pure. */
import type { Clip, Op, Project, Track } from "@app/engine-client";

export interface FollowPlan {
  /** The clip whose speed changed. */
  clip: string;
  /** One batch (one undo step): per overlay, a trim of its end and a move of its start. */
  ops: Op[];
  /** How many overlays and titles it moves. */
  count: number;
}

const speedKey = (c: Clip): string => `${c.speed?.num ?? 1}/${c.speed?.den ?? 1}`;

/** The overlays to scale after `before` -> `after`, or null when the change was not a speed change or nothing sits over the clip. `frame` = ticks per frame. */
export function speedFollowPlan(before: Project | null, after: Project | null, frame: number): FollowPlan | null {
  const sb = before?.sequences[0], sa = after?.sequences[0];
  if (!sb || !sa) return null;
  const was = new Map<string, { clip: Clip; track: Track }>();
  for (const t of sb.tracks) for (const c of t.clips) was.set(c.id, { clip: c, track: t });
  // The clip whose speed changed (a speed change on a clip and its linked sound reports the picture: first on a video track).
  let hit: { c0: Clip; c1: Clip; track: Track } | null = null;
  for (const t of sa.tracks) {
    if (t.kind === "audio") continue;
    for (const c1 of t.clips) {
      const w = was.get(c1.id);
      if (w && speedKey(w.clip) !== speedKey(c1) && w.clip.duration !== c1.duration && w.clip.duration > 0 && c1.duration > 0 && !w.clip.adjustment && !c1.ramp) { hit = { c0: w.clip, c1, track: t }; break; }
    }
    if (hit) break;
  }
  if (!hit) return null;
  const { c0, c1, track } = hit;
  const ratio = c1.duration / c0.duration;
  const end0 = c0.start + c0.duration;
  const ft = Math.max(1, frame);
  const onFrame = (v: number) => Math.round(v / ft) * ft;
  const ops: Op[] = [];
  let count = 0;
  for (const t of sa.tracks) {
    if (t.kind === "audio" || t.id === track.id || t.locked) continue;
    for (const x of t.clips) {
      const w = was.get(x.id);
      // Only an overlay that did not move with the speed change (a ripple moves the clips after it), sits inside the clip's old span, and is not its linked partner.
      if (!w || w.track.id !== t.id || w.clip.start !== x.start || w.clip.duration !== x.duration) continue;
      if (x.start < c0.start || x.start + x.duration > end0) continue;
      if (x.link && x.link === c1.link) continue;
      const start = Math.max(0, onFrame(c1.start + (x.start - c0.start) * ratio));
      const dur = Math.max(ft, onFrame(x.duration * ratio));
      if (start === x.start && dur === x.duration) continue;
      // Shorter: cut the end first, then move; longer: move first, then extend (so a clip never overlaps its own old self on the way).
      const trim: Op = { op: "trim_out", clip: x.id, end: start + dur };
      const move: Op = { op: "move", clip: x.id, track: t.id, start };
      if (dur <= x.duration) ops.push({ op: "trim_out", clip: x.id, end: x.start + dur }, move);
      else ops.push(move, trim);
      count++;
    }
  }
  return count > 0 ? { clip: c1.id, ops, count } : null;
}
