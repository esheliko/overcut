import { useSyncExternalStore } from "react";
import type { Project } from "@app/engine-client";

/**
 * EP-16 before/after: while the Compare button is held, the preview shows one clip without its effects and looks (the project itself is not
 * touched: the preview Worker gets a copy). `null` = not comparing. Pure state, read by PreviewPanel and the Colour section.
 */
let comparing: string | null = null;
const subs = new Set<() => void>();
export function setCompare(clip: string | null): void {
  if (comparing === clip) return;
  comparing = clip;
  for (const f of subs) f();
}
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const useCompare = (): string | null => useSyncExternalStore(subscribe, () => comparing, () => null);

/** The project with clip `id`'s effects taken off (every other sequence, track and clip object kept, so the preview's JSON cache still holds). */
export function withoutEffects(p: Project, id: string): Project {
  let hit = false;
  const sequences = p.sequences.map((q) => {
    let qHit = false;
    const tracks = q.tracks.map((tr) => {
      const i = tr.clips.findIndex((c) => c.id === id);
      if (i < 0 || !tr.clips[i]!.effects?.length) return tr;
      qHit = true;
      const clips = tr.clips.slice();
      const bare = { ...clips[i]! };
      delete bare.effects;
      clips[i] = bare;
      return { ...tr, clips };
    });
    if (!qHit) return q;
    hit = true;
    return { ...q, tracks };
  });
  return hit ? { ...p, sequences } : p;
}
