/**
 * Auto captions into the timeline (M3 T1-02, `docs/features/captions.md`): the recognised cues become a new subtitle track (the same
 * kind an imported `.srt` makes, `docs/features/subtitles.md`) in one undo step, each cue keeping its word timings for karaoke (T1-06).
 * Pure; the unit test is `tests/unit/captions.test.ts`.
 */
import type { CaptionCue, Clip, Op, Project, Track } from "@app/engine-client";
import { captionStyleFor, splitLongCues } from "../subtitles/captionFit";
import { SUBTITLE_STYLE, SUBTITLE_Y, fitCues } from "../subtitles/subtitleModel";
import { NO_MEDIA } from "../text/textModel";

const MAX_TEXT = 5000;
const MAX_WORDS = 1000;

/** The one op that adds a captions track holding `cues` on top of the stack; with its id and its first cue. */
export function captionTrackOps(project: Project, cues: readonly CaptionCue[], newId: () => string, trackName: (n: number) => string): { ops: Op[]; track: string; first: string | null; count: number } {
  const seq = project.sequences[0]!;
  // FP-1: the size follows the canvas' short side and no cue needs more than two lines (long ones split at their word times).
  const style = captionStyleFor(SUBTITLE_STYLE, seq.resolution);
  const split = splitLongCues(cues, seq.resolution);
  const byStart = new Map(split.map((c) => [`${c.start}:${c.text}`, c]));
  const { cues: fit } = fitCues(split.map((c) => ({ start: c.start, end: c.end, text: c.text })));
  const n = seq.tracks.filter((tr) => tr.subtitle_style).length + 1;
  const clips: Clip[] = fit.map((c) => {
    const duration = c.end - c.start;
    const src = byStart.get(`${c.start}:${c.text}`);
    const text = c.text.slice(0, MAX_TEXT);
    // Word times are from the cue's start; kept only while they still spell the cue (a cut text or a shortened cue drops them).
    const words = src && text === c.text && src.words.length <= MAX_WORDS ? src.words.map((w) => ({ text: w.text, start: Math.min(w.start, duration), end: Math.min(w.end, duration) })) : undefined;
    return {
      id: newId(),
      media: NO_MEDIA,
      start: c.start,
      source_in: 0,
      duration,
      speed: { num: 1, den: 1 },
      transform: { position_y: { value: SUBTITLE_Y } },
      text: { ...style, text, ...(words && words.length > 0 ? { words } : {}) },
    };
  });
  const track: Track = { id: newId(), kind: "text", name: trackName(n), muted: false, locked: false, subtitle_style: { ...style, text: "" }, clips };
  return { ops: [{ op: "add_track", sequence: seq.id, track, index: seq.tracks.length }], track: track.id, first: clips[0]?.id ?? null, count: clips.length };
}

/** The media ids whose sound the sequence plays (every clip with a file; titles and cues have none). */
export function speechMedia(project: Project): string[] {
  const seq = project.sequences[0];
  return [...new Set(seq?.tracks.flatMap((tr) => tr.clips.filter((c) => !c.text).map((c) => c.media)) ?? [])];
}
