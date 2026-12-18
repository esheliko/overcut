/** "Add media at playhead" / "Add as overlay on a new track" (T-01): which media item the command puts on the timeline. Pure.
 *  The clip you have selected wins (add it again, as an overlay or a second take); otherwise the newest ready card in the bin. */
import type { Project } from "@app/engine-client";

export interface BinCard { id: string; status: string; kind?: string }

/** The media id to add, or null when there is nothing to add (an empty bin). `cards` is the bin in display order, newest first. */
export function mediaToAdd(project: Project | null, selection: ReadonlySet<string>, cards: readonly BinCard[]): string | null {
  const ready = new Set(cards.filter((c) => c.status === "ready").map((c) => c.id));
  if (project && selection.size > 0) {
    for (const tr of project.sequences[0]?.tracks ?? []) for (const c of tr.clips) if (selection.has(c.id) && ready.has(c.media)) return c.media;
  }
  return cards.find((c) => c.status === "ready")?.id ?? null;
}

/**
 * M5F-20 (lane AA): "Add as overlay" with a picture clip selected on the main track puts THAT clip's media on a new track above (what a person who
 * selected a clip means), instead of opening a picker. A clip that is already an overlay, a title, a sound, several clips, or nothing selected: null
 * (the picker of the bin opens, as before). The main track is the lowest video track.
 */
export function overlaySource(project: Project | null, selection: ReadonlySet<string>, cards: readonly BinCard[]): string | null {
  const tracks = project?.sequences[0]?.tracks ?? [];
  if (selection.size === 0) return null;
  const main = tracks.find((t) => t.kind === "video");
  if (!main) return null;
  const picked = main.clips.filter((c) => selection.has(c.id));
  const others = tracks.some((t) => t !== main && t.clips.some((c) => selection.has(c.id) && !c.link));
  if (picked.length !== 1 || others) return null;
  const card = cards.find((c) => c.id === picked[0]!.media);
  return card && card.status === "ready" && card.kind !== "audio" ? card.id : null;
}
