/** The Effects tool (M4 UX-2): which tab to show and how to open it, asked for by the palette, the rail or the phone strip. Pure; the view is `EffectsTool.tsx`. */
import type { Project } from "@app/engine-client";

export type EffectsTab = "effects" | "transition" | "colour" | "mask";
export const EFFECTS_TABS: readonly EffectsTab[] = ["effects", "transition", "colour", "mask"];

/** Asks the shell to show the Effects tool (rail panel or phone sheet) on a tab; `open` opens its picker, `focus` puts the cursor in the picker's search. */
export const EFFECTS_EVENT = "overcut:effects";
export interface EffectsRequest { tab: EffectsTab; open?: boolean; focus?: boolean }
let pending: EffectsRequest | null = null;
/** Ask for the Effects tool. The panel may not be on screen yet (a closed phone sheet), so the request also waits for it: `takeEffectsRequest`. */
export function requestEffects(r: EffectsRequest): void { pending = r; window.dispatchEvent(new CustomEvent(EFFECTS_EVENT, { detail: r })); }
/** The request nobody has shown yet (the panel took it when it mounted), once. */
export function takeEffectsRequest(): EffectsRequest | null { const r = pending; pending = null; return r; }

/**
 * The picture or title an empty Effects tool offers to select: the top one under the playhead (`frame`), else the first picture of the sequence;
 * `at` says which. Null when the sequence has none.
 */
export function clipToOffer(project: Project | null, frameTicks: number): { id: string; at: "playhead" | "first" } | null {
  const tracks = (project?.sequences[0]?.tracks ?? []).filter((t) => t.kind === "video" || t.kind === "text");
  for (let i = tracks.length - 1; i >= 0; i--) {
    const c = tracks[i]!.clips.find((c) => frameTicks >= c.start && frameTicks < c.start + c.duration);
    if (c) return { id: c.id, at: "playhead" };
  }
  let first: { id: string; start: number } | null = null;
  for (const t of tracks) for (const c of t.clips) if (t.kind === "video" && (!first || c.start < first.start)) first = { id: c.id, start: c.start };
  return first ? { id: first.id, at: "first" } : null;
}
