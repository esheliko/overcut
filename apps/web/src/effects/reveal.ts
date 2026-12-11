/**
 * "See what you change" (M4 UX rethink, `docs/m4/ux-rethink.md`): a look, an effect, a mask or a transition changed on a clip the playhead is
 * not over showed nothing in the preview, so a first-timer tapped a look and saw no change. The Effects tool now moves the playhead into the
 * clip it edits, once, when the playhead is outside it. Pure; the hook that calls it is `useReveal` in `revealHook.ts`.
 */
import type { Clip, Rational } from "@app/engine-client";

const TICKS_PER_SECOND = 705_600_000;
const perFrame = (r: Rational): number => (TICKS_PER_SECOND * r.den) / r.num;

/**
 * The frame to move the playhead to so `clip` shows its change, or null when the playhead (`frame`) is already over it.
 * `what`: "look" lands on the clip's first frame past its transition in (the clip on its own); "transition" lands half way through the
 * transition, where both pictures show. A playhead already over the clip never moves, even for a transition: the person chose that frame.
 */
export function revealFrame(clip: Pick<Clip, "start" | "duration" | "transition">, frame: number, rate: Rational, what: "look" | "transition"): number | null {
  const pf = perFrame(rate);
  const first = Math.ceil(clip.start / pf - 1e-9);
  const last = Math.max(first, Math.ceil((clip.start + clip.duration) / pf - 1e-9) - 1);
  if (frame >= first && frame <= last) return null;
  const into = what === "transition" ? (clip.transition?.duration ?? 0) / 2 : (clip.transition?.duration ?? 0);
  return Math.min(last, Math.max(first, Math.round((clip.start + into) / pf)));
}
