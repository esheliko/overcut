/** Pure logic of the Speed section (`docs/features/speed.md`): which clips a speed edit covers, and the ops that carry it. */
import type { Clip, Op, Project, Rational } from "@app/engine-client";

export const MIN_SPEED = 0.25;
export const MAX_SPEED = 4;
export const SPEED_PRESETS = [0.5, 1, 1.5, 2] as const;

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/** Playback speed as a number (1 = normal). */
export const speedOf = (c: Pick<Clip, "speed">): number => (c.speed ? c.speed.num / c.speed.den : 1);

/** A typed speed as the exact ratio the engine takes: rounded to two decimals, reduced; null when it is not a number in 0.25 to 4. */
export function toRational(x: number): Rational | null {
  if (!Number.isFinite(x)) return null;
  const num = Math.round(x * 100);
  if (num < MIN_SPEED * 100 || num > MAX_SPEED * 100) return null;
  const g = gcd(num, 100);
  return { num: num / g, den: 100 / g };
}

/** "1.5×", "0.25×": at most two decimals, no trailing zeros. */
export const formatSpeed = (x: number): string => `${Number(x.toFixed(2))}×`;

/** The selected clip with the clips linked to it (its picture and its sound), or null when the selection is not exactly one clip or one link. */
export function speedTarget(project: Project | null, selection: ReadonlySet<string>): { clip: Clip; group: Clip[]; still: boolean } | null {
  const seq = project?.sequences[0];
  if (!project || !seq || selection.size === 0) return null;
  const picked: Clip[] = [];
  for (const tr of seq.tracks) for (const c of tr.clips) if (selection.has(c.id)) picked.push(c);
  const first = picked[0];
  if (!first) return null;
  const link = first.link ?? null;
  if (picked.length > 1 && !(link && picked.every((c) => c.link === link))) return null;
  const group = link ? seq.tracks.flatMap((t) => t.clips).filter((c) => c.link === link) : [first];
  // a photo, an adjustment layer or a nested clip (M4 T2-03): no speed, a length
  const still = project.media.find((m) => m.id === first.media)?.kind === "image" || !!first.adjustment || !!first.nested;
  return { clip: first, group, still };
}

/** ONE linked `set_clip_speed` for the group (H-03): the engine gives the clip's linked partners the same speed and, with `ripple`, moves every later
 *  clip with its linked partners, so a speed change never pulls a later picture off its sound (one op per member rippled each track on its own). */
export const speedOps = (group: readonly Clip[], speed: Rational, ripple: boolean): Op[] =>
  group.slice(0, 1).map((c) => ({ op: "set_clip_speed", clip: c.id, speed, ripple, links: true }));

const TICKS = 705_600_000;
const tcOf = (ticks: number): string => { const sec = ticks / TICKS; return `${Math.floor(sec / 60)}:${(sec % 60).toFixed(2).padStart(5, "0")}`; };

/** The clip as the status line should read it after an edit: same fields as the timeline's own "name, track, from to" announcement, read from the project so the new span (after a speed change) is what is spoken. Null when the clip is gone. */
export function clipSpan(project: Project | null, clipId: string): { name: string; track: string; from: string; to: string } | null {
  const seq = project?.sequences[0];
  if (!project || !seq) return null;
  for (const tr of seq.tracks) {
    const c = tr.clips.find((x) => x.id === clipId);
    if (c) return { name: project.media.find((m) => m.id === c.media)?.name ?? c.media, track: tr.name, from: tcOf(c.start), to: tcOf(c.start + c.duration) };
  }
  return null;
}

// ---- T2-04: freeze frame, reverse, loop (`docs/features/speed.md`) ----

/** Hold lengths offered for a freeze frame, in seconds; the field takes 0.1 to 60. */
export const FREEZE_PRESETS = [1, 2, 3] as const;
export const MAX_HOLD_SECONDS = 60;
export const MAX_LOOPS = 20;

const isFreeze = (c: Pick<Clip, "speed">): boolean => c.speed?.num === 0;

/** Source tick the clip shows `delta` ticks into it, exactly as the engine's `Clip::source_at` (forward, mirrored when reversed, held when frozen). */
export function sourceAt(c: Pick<Clip, "source_in" | "speed" | "reverse">, delta: number): number {
  const num = c.speed?.num ?? 1;
  const den = c.speed?.den ?? 1;
  const n = delta * num;
  const off = (n - (((n % den) + den) % den)) / den;
  const fwd = c.source_in + off;
  return c.reverse ? -fwd - 1 : fwd;
}

/** What the Speed tab offers for the selection: the picture of the group (freeze and loop need one), whether it is frozen or reversed. */
export function playTarget(project: Project | null, selection: ReadonlySet<string>): { pic: Clip | null; picTrack: string | null; group: Clip[]; frozen: boolean; reversed: boolean; ramped: boolean } | null {
  const target = speedTarget(project, selection);
  const seq = project?.sequences[0];
  if (!target || !seq || target.still) return null;
  let pic: Clip | null = null;
  let picTrack: string | null = null;
  for (const tr of seq.tracks) {
    if (tr.kind !== "video") continue;
    const c = tr.clips.find((x) => target.group.some((g) => g.id === x.id));
    if (c) { pic = c; picTrack = tr.id; break; }
  }
  return { pic, picTrack, group: target.group, frozen: isFreeze(target.clip), reversed: !!target.clip.reverse, ramped: !!target.clip.ramp };
}

/** ONE linked `set_clip_reverse`: the picture and its sound flip together (the sound goes silent while reversed). */
export const reverseOps = (group: readonly Clip[], reverse: boolean): Op[] =>
  group.slice(0, 1).map((c) => ({ op: "set_clip_reverse", clip: c.id, reverse, links: true }));

/**
 * Freeze frame at the playhead: split the picture and its linked sound at `at` (moved back to the nearest tick the speed reads exactly, under a
 * microsecond), then insert a speed-0 clip of `hold` ticks there showing the frame at `at`. Later clips on those tracks move later by the hold
 * together with their sound (`insert_edit`), so the sound after the hold stays in sync and the hold itself is silent. One batch = one undo step.
 * Null when the playhead is not on the picture or the clip is already a freeze frame.
 */
export function freezeOps(project: Project, pic: Clip, picTrack: string, playhead: number, hold: number, newId: () => string): Op[] | null {
  const seq = project.sequences[0];
  if (!seq || isFreeze(pic) || hold <= 0) return null;
  const den = pic.speed?.den ?? 1;
  const at = pic.start + Math.floor((playhead - pic.start) / den) * den;
  if (at < pic.start || at >= pic.start + pic.duration) return null;
  const ops: Op[] = [];
  if (at > pic.start) {
    const members = pic.link ? seq.tracks.filter((t) => !t.locked).flatMap((t) => t.clips).filter((c) => c.link === pic.link) : [pic];
    const newLink = pic.link ? newId() : undefined;
    for (const m of members) {
      if (m.start < at && m.start + m.duration > at) ops.push({ op: "split", clip: m.id, at, new_id: newId(), ...(newLink ? { new_link: newLink } : {}) });
    }
  }
  const held: Clip = { id: newId(), media: pic.media, start: at, source_in: sourceAt(pic, at - pic.start), duration: hold, speed: { num: 0, den: 1 } };
  if (pic.transform) held.transform = pic.transform;
  ops.push({ op: "insert_edit", at, clips: [{ track: picTrack, clip: held }] });
  return [{ op: "batch", ops }];
}

/** Start of sequence frame `frame` in ticks, as the preview evaluates it (floor; exact for every standard rate). */
export const frameTicks = (project: Project, frame: number): number => {
  const r = project.sequences[0]?.frame_rate ?? { num: 30, den: 1 };
  return Math.floor((frame * 705_600_000 * r.den) / r.num);
};

/**
 * "Freeze frame" as the Speed tab runs it: the store's playhead is a sequence FRAME number, `freezeOps` takes ticks (FP-1: passing the frame
 * as ticks froze a few ticks after the clip start, leaving a sliver clip that reads 0:00-0:00 and the hold at the start).
 */
export const freezeAtFrame = (project: Project, pic: Clip, picTrack: string, frame: number, hold: number, newId: () => string): Op[] | null =>
  freezeOps(project, pic, picTrack, frameTicks(project, frame), hold, newId);

/**
 * Loop: the clip (and its linked sound) repeated so it plays `times` times in all (1.5 = once more and a half). Each repeat is an `insert_edit`
 * of copies right after the previous one, so later clips move later with their sound; each repeat's picture and sound get a new link together.
 * The last part is cut to the nearest exact tick. Null when `times` is not in 1..MAX_LOOPS, adds nothing, or the members do not start together.
 */
export function loopOps(project: Project, group: readonly Clip[], times: number, newId: () => string): Op[] | null {
  const seq = project.sequences[0];
  const first = group[0];
  if (!seq || !first || !Number.isFinite(times) || times <= 1 || times > MAX_LOOPS) return null;
  const members = group.filter((c) => seq.tracks.some((t) => !t.locked && t.clips.some((x) => x.id === c.id)));
  if (members.some((c) => c.start !== first.start || c.duration !== first.duration)) return null;
  const den = Math.max(...members.map((c) => c.speed?.den ?? 1));
  const total = Math.floor((first.duration * times) / den) * den;
  const ops: Op[] = [];
  for (let at = first.start + first.duration; at < first.start + total; at += first.duration) {
    const dur = Math.min(first.duration, first.start + total - at);
    const link = members.length > 1 ? newId() : undefined;
    const clips = members.map((c) => {
      const track = seq.tracks.find((t) => t.clips.some((x) => x.id === c.id))!.id;
      const copy: Clip = { ...c, id: newId(), start: at, duration: dur };
      delete copy.group;
      if (link) copy.link = link; else delete copy.link;
      // A cut last part keeps the reversed reading direction: the mirrored window loses its far end, as a trim of the out edge does.
      return { track, clip: copy };
    });
    ops.push({ op: "insert_edit", at, clips });
  }
  return ops.length ? [{ op: "batch", ops }] : null;
}
