/** Gaps in the picture: stretches of the timeline (from 0 to the last clip end) where no video clip plays, so the export shows black there (UX r15).
 *  Pure; the canvas draws them hatched and the export dialog asks `gapSummary` for a count. Times are seconds. */
import type { Op, Project } from "@app/engine-client";
import { buildScene, TICKS_PER_SECOND, type Scene } from "./scene";

export interface Gap { start: number; end: number }

const cache = new WeakMap<Scene, Gap[]>();

/** Gaps of the picture, in seconds, in time order. A project with no video clip has no gap (a sound-only project is not black by mistake). */
export function pictureGaps(scene: Scene): Gap[] {
  const hit = cache.get(scene);
  if (hit) return hit;
  const spans: Gap[] = [];
  for (let t = 0; t < scene.trackCount; t++) {
    if (scene.trackKind[t] !== 0 || scene.trackHidden[t]) continue;
    for (let i = scene.trackFirst[t]!; i < scene.trackFirst[t + 1]!; i++) spans.push({ start: scene.start[i]!, end: scene.end[i]! });
  }
  const out: Gap[] = [];
  if (spans.length > 0) {
    spans.sort((a, b) => a.start - b.start);
    const eps = scene.frameTicks / TICKS_PER_SECOND / 2; // half a frame: float noise is not a gap
    let reach = 0;
    for (const s of spans) {
      if (s.start - reach > eps) out.push({ start: reach, end: s.start });
      if (s.end > reach) reach = s.end;
    }
    if (scene.endSec - reach > eps) out.push({ start: reach, end: scene.endSec }); // sound that outlasts the picture
  }
  cache.set(scene, out);
  return out;
}

/** What the export dialog needs: how many gaps and how many seconds of black they add up to. */
export function gapSummary(scene: Scene): { count: number; seconds: number } {
  const g = pictureGaps(scene);
  return { count: g.length, seconds: g.reduce((a, x) => a + (x.end - x.start), 0) };
}
/** The same for a project (sequence 0), for callers that hold no scene (the export dialog). */
export const projectGapSummary = (project: Project | null): { count: number; seconds: number } => gapSummary(buildScene(project));

/** The selected gap (T2-06): a stretch of black on the main track, picked by "Show first gap" (export dialog) or a tap on the hatched area. Seconds. One at a time; selecting
 *  a clip clears it and selecting it clears the clips. Delete closes it (`closeSelectedGapOps`). A tiny store, like the zoom store: read on demand, subscribed to by the canvas. */
let picked: Gap | null = null;
const subs = new Set<() => void>();
export const gapSelection = {
  get: (): Gap | null => picked,
  set(g: Gap | null) { if (g === picked || (g && picked && g.start === picked.start && g.end === picked.end)) return; picked = g; for (const f of subs) f(); },
  subscribe(cb: () => void) { subs.add(cb); return () => { subs.delete(cb); }; },
};

/** The picture gap under time `sec`, or null. */
export function gapAt(scene: Scene, sec: number): Gap | null {
  for (const g of pictureGaps(scene)) if (sec >= g.start && sec < g.end) return g;
  return null;
}

/** The selected gap if it still is one in this scene (an edit may have filled or moved it): matched by overlap, so a gap that grew or shrank stays picked. */
export function liveGap(scene: Scene, g: Gap | null): Gap | null {
  if (!g) return null;
  let best: Gap | null = null, most = 0;
  for (const x of pictureGaps(scene)) {
    const o = Math.min(x.end, g.end) - Math.max(x.start, g.start);
    if (o > most) { most = o; best = x; }
  }
  return best;
}

/** Ops that close the selected gap on track `track` (the main track): the engine's `close_gap` at the gap's middle, linked partners following (`links`), so a clip's sound
 *  stays with its picture. Empty when there is nothing to close. */
export function closeSelectedGapOps(scene: Scene, track: number, g: Gap | null): Op[] {
  const live = liveGap(scene, g);
  if (!live || track < 0 || track >= scene.trackCount || scene.trackLocked[track]) return [];
  if (live.end >= scene.endSec - 1e-9 && live.start > 0) return []; // black at the very end (sound outlasting the picture) has no clip after it to pull in
  return [{ op: "close_gap", track: scene.trackId[track]!, at: Math.round(((live.start + live.end) / 2) * TICKS_PER_SECOND), links: true }];
}
