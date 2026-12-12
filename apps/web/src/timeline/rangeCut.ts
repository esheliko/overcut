/**
 * Audit 6 (K2: "I set I and O around the stumble, then Delete said Nothing selected"): with nothing selected, Delete lifts the In/Out range (its
 * content goes, a gap stays) and Shift+Delete extracts it (the gap closes on every unlocked track, so picture and sound stay in sync), like
 * Premiere's Lift and Extract. Music (a sound linked to no picture) is left whole and in place. Pure: one op list = one undo step. Clips that cross an edge are split there first; locked tracks are left alone.
 */
import type { Op } from "@app/engine-client";
import type { Scene } from "./scene";

export function rangeCutOps(scene: Scene, range: { start: number; end: number }, extract: boolean, newId: () => string): Op[] {
  const a = range.start, b = range.end;
  if (!(b > a)) return [];
  const ops: Op[] = [];
  const linkA = new Map<string, string>(), linkB = new Map<string, string>();
  const fresh = (m: Map<string, string>, l: string) => { if (!m.has(l)) m.set(l, newId()); return m.get(l)!; };
  const moves: { clip: string; track: string; start: number }[] = [];
  let cut = false;
  for (let t = 0; t < scene.trackId.length; t++) {
    if (scene.trackLocked[t]) continue;
    const lo = scene.trackFirst[t]!, hi = scene.trackFirst[t + 1]!;
    for (let i = lo; i < hi; i++) {
      const s = scene.tStart[i]!, e = s + scene.tDur[i]!, l = scene.link[i]!;
      // Audit 7 (Maya M1: "the song got cut in two and jumped 1.5 s"): music, a sound tied to no picture, keeps playing through the cut, as
      // Split leaves it whole (round 5); only pictures, titles and the pictures' own sound are cut and moved.
      if (scene.trackKind[t] === 1 && !l) continue;
      if (s >= b) { if (extract) moves.push({ clip: scene.id[i]!, track: scene.trackId[t]!, start: s - (b - a) }); continue; }
      if (e <= a) continue;
      cut = true;
      let inner = scene.id[i]!;
      if (s < a) { const n = newId(); ops.push({ op: "split", clip: inner, at: a, new_id: n, ...(l ? { new_link: fresh(linkA, l) } : {}) }); inner = n; }
      if (e > b) {
        const n = newId();
        ops.push({ op: "split", clip: inner, at: b, new_id: n, ...(l ? { new_link: fresh(linkB, l) } : {}) });
        if (extract) moves.push({ clip: n, track: scene.trackId[t]!, start: a });
      }
      ops.push({ op: "delete", clip: inner });
    }
  }
  if (!cut) return [];
  moves.sort((x, y) => x.start - y.start);
  for (const m of moves) ops.push({ op: "move", clip: m.clip, track: m.track, start: m.start });
  return ops;
}
