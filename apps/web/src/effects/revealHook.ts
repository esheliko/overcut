/** The hook side of `reveal.ts`: moves the playhead into the clip the Effects tool just changed, when it is not over it already. */
import { useCallback } from "react";
import type { Clip } from "@app/engine-client";
import { useStore } from "../store/projectStore";
import { revealFrame } from "./reveal";

export function useReveal(): (clip: Clip, what?: "look" | "transition") => void {
  const store = useStore();
  return useCallback((clip: Clip, what: "look" | "transition" = "look") => {
    const s = store.getState();
    const rate = s.project?.sequences[0]?.frame_rate;
    if (!rate) return;
    // The clip as it is now (a transition just set has its duration on the stored clip, not on the one the panel rendered with).
    const now = s.project?.sequences[0]?.tracks.flatMap((t) => t.clips).find((c) => c.id === clip.id) ?? clip;
    const to = revealFrame(now, s.playhead, rate, what);
    if (to !== null) store.setPlayhead(to);
  }, [store]);
}
