/**
 * The 60-second guided first edit (M3 T1-10, UX-08; `docs/features/onboarding.md`). Pure: what step the guide is on, when a step is done,
 * whether it may start, and where its card goes so it never covers the control it points at. The view is `Guide.tsx`.
 */
import type { Project } from "@app/engine-client";

/** `done` / `skipped`: never shown again. `on`: shown even under automation (the smoke spec's opt-in; see `mayStart`). */
export const GUIDE_KEY = "overcut.guide";
/** Set by the projects home's "Try the sample": the next empty project that opens loads the sample media. Session only. */
export const SAMPLE_PENDING_KEY = "overcut.sample.pending";
/** Bundled sample media (`apps/web/public/sample/`, generated, CC0). Fetched only when asked for. */
export const SAMPLE_CLIP = "sample/sample-clip.mp4";
export const SAMPLE_MUSIC = "sample/sample-music.m4a";

export const STEPS = ["start", "trim", "music", "title", "export"] as const;
export type StepId = (typeof STEPS)[number];

const clipsOf = (p: Project | null | undefined) => (p?.sequences ?? []).flatMap((s) => s.tracks.flatMap((t) => t.clips.map((c) => ({ c, t }))));

/** Nothing imported and nothing on the timeline: a project the guide may start in. */
export const isEmptyProject = (p: Project | null | undefined): boolean => !!p && p.media.length === 0 && clipsOf(p).length === 0;

/** Every media clip's id and length: a trim or a split changes one that was there. */
export const lengths = (p: Project | null | undefined): Map<string, number> => new Map(clipsOf(p).filter(({ c }) => !c.text).map(({ c }) => [c.id, c.duration]));

/** Music: a sound clip that is not the linked sound of a picture clip (an imported audio file). */
export const musicClips = (p: Project | null | undefined) => clipsOf(p).filter(({ c, t }) => t.kind === "audio" && !c.link && !c.text).map(({ c }) => c);

export interface StepFacts {
  hasVideo: boolean;
  /** A clip that was there when the step began is now shorter. */
  shortened: boolean;
  music: boolean;
  musicLowered: boolean;
  title: boolean;
}

export function facts(p: Project | null | undefined, before: Map<string, number>): StepFacts {
  const all = clipsOf(p);
  const now = lengths(p);
  const music = musicClips(p);
  return {
    hasVideo: all.some(({ t, c }) => t.kind === "video" && !c.text),
    shortened: [...now].some(([id, d]) => { const was = before.get(id); return was !== undefined && d < was; }),
    music: music.length > 0,
    musicLowered: music.some((c) => (c.audio?.volume ?? 1) < 1),
    title: all.some(({ c }) => !!c.text),
  };
}

/** Whether the step's action happened (the guide then moves on by itself). The export step ends on the Export button, in the view. */
export function stepDone(step: StepId, f: StepFacts): boolean {
  switch (step) {
    case "start": return f.hasVideo;
    case "trim": return f.shortened;
    case "music": return f.musicLowered;
    case "title": return f.title;
    case "export": return false;
  }
}

/**
 * Whether the guide starts in this project: never once done or skipped; only in an empty project; not for someone who has edited before (the
 * trim hint was shown); and not under automation unless the run opts in (`GUIDE_KEY` = `on`), so the other smoke tests keep their first screen.
 */
export function mayStart(o: { flag: string | null; trimHintSeen: boolean; automated: boolean; empty: boolean }): boolean {
  if (o.flag === "done" || o.flag === "skipped") return false;
  if (!o.empty || o.trimHintSeen) return false;
  return o.flag === "on" || !o.automated;
}

export interface Box { x: number; y: number; w: number; h: number }
const overlaps = (a: Box, b: Box): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * Where the card goes: below the target, else above, else beside it, else the screen edge farthest from it. Always inside the viewport with an
 * 8 px margin; never over the target (plus a 6 px ring) unless the screen leaves no room at all, then the card takes the side with more space.
 */
export function placeCard(target: Box | null, card: { w: number; h: number }, view: { w: number; h: number }, gap = 12): { x: number; y: number } {
  const m = 8;
  const w = Math.min(card.w, view.w - 2 * m);
  const clampX = (x: number) => Math.max(m, Math.min(view.w - m - w, x));
  const clampY = (y: number) => Math.max(m, Math.min(view.h - m - card.h, y));
  if (!target) return { x: clampX((view.w - w) / 2), y: clampY(view.h - card.h - 96) };
  const ring: Box = { x: target.x - 6, y: target.y - 6, w: target.w + 12, h: target.h + 12 };
  const cx = clampX(target.x + target.w / 2 - w / 2);
  const tries = [
    { x: cx, y: ring.y + ring.h + gap },
    { x: cx, y: ring.y - gap - card.h },
    { x: ring.x + ring.w + gap, y: clampY(target.y) },
    { x: ring.x - gap - w, y: clampY(target.y) },
    { x: cx, y: m },
    { x: cx, y: view.h - m - card.h },
  ];
  for (const p of tries) {
    const fits = p.x >= m && p.y >= m && p.x + w <= view.w - m && p.y + card.h <= view.h - m;
    if (fits && !overlaps({ x: p.x, y: p.y, w, h: card.h }, ring)) return p;
  }
  return target.y + target.h / 2 > view.h / 2 ? { x: cx, y: m } : { x: cx, y: clampY(view.h - m - card.h) };
}
