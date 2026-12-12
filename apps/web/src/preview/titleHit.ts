/** Sim8 M1 (P0): which title is under a point of the picture. Titles are drawn above the video, so a click or double-click on a title's words goes to
 *  that title, not to the video clip under it (or the one that happens to be selected). Pure: the caller gives the words' measured block. */
import type { Clip, Project } from "@app/engine-client";
import { placeLayer } from "@app/engine-client";
import { valuesOf } from "../inspector/transformModel";

/** The words' drawn block in canvas pixels (before the layer's scale), or null when it cannot be measured. */
export type BlockOf = (clip: Clip) => { width: number; height: number } | null;

/** Grace around the words, in canvas pixels per 1080 of height: a double-click just beside a short word still lands on it. */
const SLOP = 16;

/**
 * The title (a text clip with words, not a shape) whose words contain the point `(x, y)` (canvas pixels) at `now` (ticks), topmost first: a later
 * track is drawn above an earlier one. Null when the point is on no title (hidden tracks never count).
 */
export function titleAt(project: Project | null, now: number, canvas: { width: number; height: number }, x: number, y: number, blockOf: BlockOf): Clip | null {
  const seq = project?.sequences[0];
  if (!seq) return null;
  const slop = (SLOP * canvas.height) / 1080;
  for (let t = seq.tracks.length - 1; t >= 0; t--) {
    const tr = seq.tracks[t]!;
    if (tr.kind !== "text" && tr.kind !== "video") continue;
    if (tr.hidden) continue;
    for (const c of tr.clips) {
      if (!c.text || c.text.shape || !c.text.text.trim()) continue;
      if (now < c.start || now >= c.start + c.duration) continue;
      const block = blockOf(c);
      if (!block) continue;
      const tf = c.transform, v = valuesOf(tf, now - c.start);
      const p = placeLayer(
        { position: [v.position_x, v.position_y], scale: [v.scale_x, v.scale_y], rotation: v.rotation, anchor: [tf?.anchor_x?.value ?? 0, tf?.anchor_y?.value ?? 0], crop: [0, 0, 0, 0], flip: [false, false], fit: tf?.fit ?? "contain" },
        canvas,
        canvas,
      );
      // Into the layer's own (unrotated) frame, then a box test around its centred words.
      const dx = x - p.center[0], dy = y - p.center[1];
      const [s, co] = [Math.sin(p.angle), Math.cos(p.angle)];
      const lx = dx * co + dy * s, ly = -dx * s + dy * co;
      const hw = (block.width * Math.abs(p.scale[0])) / 2 + slop, hh = (block.height * Math.abs(p.scale[1])) / 2 + slop;
      if (Math.abs(lx) <= hw && Math.abs(ly) <= hh) return c;
    }
  }
  return null;
}
