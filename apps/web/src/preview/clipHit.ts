/** Which picture clip is under a point of the preview: a tap on a frame selects its clip in the timeline. Pure; the caller gives each media's upright size. */
import type { Clip, Project } from "@app/engine-client";
import { placeLayer } from "@app/engine-client";
import { valuesOf } from "../inspector/transformModel";

/**
 * The topmost video clip whose drawn picture (fit, scale, rotation, crop, position) contains the point `(x, y)` (canvas pixels) at `now` (ticks): a later
 * track is drawn above an earlier one, and a hidden track never counts. `pictureOf` is a media's upright size (undefined: the canvas, like the preview).
 * Adjustment layers and clips with no picture are skipped. Null when the point is on no clip.
 */
export function clipAt(project: Project | null, now: number, canvas: { width: number; height: number }, x: number, y: number, pictureOf: (media: string) => { width: number; height: number } | undefined): Clip | null {
  const seq = project?.sequences[0];
  if (!seq) return null;
  for (let t = seq.tracks.length - 1; t >= 0; t--) {
    const tr = seq.tracks[t]!;
    if (tr.kind !== "video" || tr.hidden) continue;
    for (const c of tr.clips) {
      if (c.text || now < c.start || now >= c.start + c.duration) continue;
      const display = pictureOf(c.media) ?? canvas;
      const tf = c.transform, v = valuesOf(tf, now - c.start);
      const p = placeLayer(
        { position: [v.position_x, v.position_y], scale: [v.scale_x, v.scale_y], rotation: v.rotation, anchor: [tf?.anchor_x?.value ?? 0, tf?.anchor_y?.value ?? 0], crop: [v.crop_left, v.crop_top, v.crop_right, v.crop_bottom], flip: [!!tf?.flip_h, !!tf?.flip_v], fit: tf?.fit ?? "contain" },
        display,
        canvas,
      );
      const [l, tp, r, b] = p.crop, w = display.width * p.scale[0], h = display.height * p.scale[1];
      const [s, co] = [Math.sin(p.angle), Math.cos(p.angle)];
      const [ox, oy] = [(l - r) * 0.5 * w, (tp - b) * 0.5 * h]; // crop shifts the visible box's centre along the rotated axes
      const cx = p.center[0] + ox * co - oy * s, cy = p.center[1] + ox * s + oy * co;
      const dx = x - cx, dy = y - cy;
      const lx = dx * co + dy * s, ly = -dx * s + dy * co;
      if (Math.abs(lx) <= (w * (1 - l - r)) / 2 && Math.abs(ly) <= (h * (1 - tp - b)) / 2) return c;
    }
  }
  return null;
}
