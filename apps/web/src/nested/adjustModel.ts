/**
 * Adjustment layers (M4 T2-03, `docs/features/nested.md`): a clip with no picture of its own whose effects and masks apply to everything drawn
 * below it. Pure: the ops that add one at the playhead, and what the timeline calls such clips. The command is `useNestedCommands.ts`.
 */
import type { Clip, Op, Project, Track } from "@app/engine-client";

/** Media id of a clip without a file (`MediaId::NONE`). */
export const NO_MEDIA = "0".repeat(32);
const TICKS = 705_600_000;
/** Seconds a new adjustment layer lasts (whole frames close to it). */
export const ADJUST_SECONDS = 5;

/** Ticks of a new adjustment layer on a sequence of rate `rate`. */
export function adjustTicks(rate: { num: number; den: number }): number {
  const frame = (TICKS * rate.den) / rate.num;
  return Math.round(Math.round((ADJUST_SECONDS * rate.num) / rate.den) * frame);
}

const free = (tr: Track, start: number, end: number): boolean => tr.clips.every((c) => c.start + c.duration <= start || c.start >= end);

/**
 * Ops that add an adjustment layer over `[at, at + duration)` of the first sequence, and its id. It goes on the topmost video track when that
 * track is unlocked and free there, so it sits over every picture; otherwise on a new video track just above it (titles stay above, untouched).
 */
export function addAdjustmentOps(project: Project, at: number, duration: number, newId: () => string, trackName: (n: number) => string): { ops: Op[]; clip: string } {
  const seq = project.sequences[0]!;
  const start = Math.max(0, Math.round(at));
  const end = start + Math.max(1, Math.round(duration));
  const ops: Op[] = [];
  let top = -1;
  seq.tracks.forEach((tr, i) => { if (tr.kind === "video") top = i; });
  let track: Track | undefined = top >= 0 ? seq.tracks[top] : undefined;
  if (!track || track.locked || !free(track, start, end)) {
    const n = seq.tracks.filter((tr) => tr.kind === "video").length + 1;
    track = { id: newId(), kind: "video", name: trackName(n), muted: false, locked: false, clips: [] };
    ops.push({ op: "add_track", sequence: seq.id, track, index: top + 1 });
  }
  const clip: Clip = { id: newId(), media: NO_MEDIA, start, source_in: 0, duration: end - start, speed: { num: 1, den: 1 }, adjustment: true };
  ops.push({ op: "insert_clip", track: track.id, clip });
  return { ops, clip: clip.id };
}

/** The timeline name of a clip with no file of its own that is not a title, or null for any other clip. */
export function syntheticName(c: Clip, project: Project, t: (k: string, v?: Record<string, string>) => string): string | null {
  if (c.adjustment) return t("nested.adjust.name");
  if (c.nested) return t("nested.clip.name", { name: project.sequences.find((s) => s.id === c.nested)?.name || t("nested.clip.unnamed") });
  return null;
}

/** Names the adjustment layers and nested clips of a timeline scene (built without words) in place; returns it. */
export function nameSynthetic<S extends { id: string[]; name: string[] }>(scene: S, project: Project, t: (k: string, v?: Record<string, string>) => string): S {
  const names = new Map<string, string>();
  for (const tr of project.sequences[0]?.tracks ?? []) {
    if (tr.kind !== "video") continue;
    for (const c of tr.clips) {
      const n = syntheticName(c, project, t);
      if (n) names.set(c.id, n);
    }
  }
  if (names.size) scene.id.forEach((id, i) => { const n = names.get(id); if (n) scene.name[i] = n; });
  return scene;
}
