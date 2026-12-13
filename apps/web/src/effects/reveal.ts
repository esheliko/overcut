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
 * transition, where both pictures show. A look never moves a playhead already over the clip (the person chose that frame). A transition
 * always does (M4 sim 8, owner: "transitions seem to be doing nothing"): it starts AT the cut, so a playhead anywhere else on the clip, even
 * on the cut itself, showed none of it; the paused picture now shows the blend the moment one is picked or changed.
 */
export function revealFrame(clip: Pick<Clip, "start" | "duration" | "transition">, frame: number, rate: Rational, what: "look" | "transition"): number | null {
  const pf = perFrame(rate);
  const first = Math.ceil(clip.start / pf - 1e-9);
  const last = Math.max(first, Math.ceil((clip.start + clip.duration) / pf - 1e-9) - 1);
  if (what === "transition" && clip.transition) return transitionMidFrame(clip, rate);
  if (frame >= first && frame <= last) return null;
  const into = what === "transition" ? (clip.transition?.duration ?? 0) / 2 : (clip.transition?.duration ?? 0);
  return Math.min(last, Math.max(first, Math.round((clip.start + into) / pf)));
}

/** The frame half way through `clip`'s transition in (clamped inside the clip), or its first frame (the cut) when it has none. */
export function transitionMidFrame(clip: Pick<Clip, "start" | "duration" | "transition">, rate: Rational): number {
  const pf = perFrame(rate);
  const first = Math.ceil(clip.start / pf - 1e-9);
  const last = Math.max(first, Math.ceil((clip.start + clip.duration) / pf - 1e-9) - 1);
  return Math.min(last, Math.max(first, Math.round((clip.start + (clip.transition?.duration ?? 0) / 2) / pf)));
}
