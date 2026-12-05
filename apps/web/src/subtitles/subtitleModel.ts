/**
 * Subtitles (M3 T1-05 TX-04, T2-06 EX-07, `docs/features/subtitles.md`): an imported `.srt` / `.vtt` becomes a subtitle track (a text track
 * with one track-wide `subtitle_style`) of cue clips, and the cues of a project go back out as a sidecar file. Pure; the unit test is
 * `tests/unit/subtitles.test.ts`.
 */
import type { Clip, Cue, Engine, Op, Project, SubtitleFormat, TextContent, Track } from "@app/engine-client";
import { NO_MEDIA } from "../text/textModel";
import { captionStyleFor, splitLongCues } from "./captionFit";

/** The look of a new subtitle track: white sans at 5.5% of the canvas height (of its short side once placed, `captionFit.ts`) with a black outline, centred, wrapping at 80% of the width, caption line breaks. */
export const SUBTITLE_STYLE: TextContent = {
  text: "",
  font: "sans",
  size: 0.055,
  colour: [255, 255, 255],
  align: "center",
  line_spacing: 1.2,
  wrap: 0.8,
  stroke: { colour: [0, 0, 0], width: 0.12 },
  // M3 T1-06: caption line breaks (at most two balanced lines of a readable length, words never cut).
  balance: true,
};
/** Where cues sit: their centre this far below the canvas centre (in canvas heights), so two lines end near the bottom safe area. */
export const SUBTITLE_Y = 0.36;

/** File names the importer takes as subtitles (by extension). */
export function isSubtitleFile(name: string): boolean {
  return /\.(srt|vtt)$/i.test(name.trim());
}

/** Splits picked or dropped files into subtitle files and everything else. */
export function splitSubtitles<S extends { file: { name: string } }>(sources: readonly S[]): { subs: S[]; rest: S[] } {
  const subs: S[] = [];
  const rest: S[] = [];
  for (const s of sources) (isSubtitleFile(s.file.name) ? subs : rest).push(s);
  return { subs, rest };
}

/** The subtitle track a clip sits on, if it is a cue. */
export function subtitleTrackOf(project: Project | null, clip: string): Track | null {
  for (const tr of project?.sequences[0]?.tracks ?? []) if (tr.subtitle_style && tr.clips.some((c) => c.id === clip)) return tr;
  return null;
}

/**
 * Cues that fit on one track: sorted by start, each ending no later than the next one starts (a cue that would then be empty is dropped).
 * Times stay exact in ticks. `adjusted` counts cues shortened or dropped.
 */
export function fitCues(cues: readonly Cue[]): { cues: Cue[]; adjusted: number } {
  const sorted = [...cues].filter((c) => c.end > c.start && c.start >= 0).sort((a, b) => a.start - b.start || a.end - b.end);
  let adjusted = cues.length - sorted.length;
  const out: Cue[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const c = sorted[i]!;
    const next = sorted[i + 1];
    const end = next && next.start < c.end ? next.start : c.end;
    if (end !== c.end) adjusted++; // shortened, or dropped when nothing is left
    if (end > c.start) out.push({ ...c, end });
  }
  return { cues: out, adjusted };
}

/** The one op that adds a subtitle track holding `cues` on top of the stack (one undo step); returns it with the new track's id. */
export function importCueOps(project: Project, cues: readonly Cue[], newId: () => string, trackName: (n: number) => string, base: TextContent = SUBTITLE_STYLE): { ops: Op[]; track: string; count: number; adjusted: number } {
  const seq = project.sequences[0]!;
  // FP-1: sized for this canvas, and a long cue split so none needs more than two lines.
  const style = captionStyleFor(base, seq.resolution);
  const fit = fitCues(splitLongCues(cues, seq.resolution));
  const n = seq.tracks.filter((tr) => tr.subtitle_style).length + 1;
  const clips: Clip[] = fit.cues.map((c) => ({
    id: newId(),
    media: NO_MEDIA,
    start: c.start,
    source_in: 0,
    duration: c.end - c.start,
    speed: { num: 1, den: 1 },
    transform: { position_y: { value: SUBTITLE_Y } },
    text: { ...style, text: c.text.slice(0, 5000) },
  }));
  const track: Track = { id: newId(), kind: "text", name: trackName(n), muted: false, locked: false, subtitle_style: { ...style, text: "" }, clips };
  return { ops: [{ op: "add_track", sequence: seq.id, track, index: seq.tracks.length }], track: track.id, count: clips.length, adjusted: fit.adjusted };
}

/** The cues a sidecar file holds: every cue on the subtitle tracks that are drawn (not hidden, muted or left out by a solo), in time order. */
export function projectCues(project: Project | null): Cue[] {
  const seq = project?.sequences[0];
  if (!seq) return [];
  const solo = seq.tracks.some((tr) => (tr.kind === "video" || tr.kind === "text") && tr.solo);
  const out: Cue[] = [];
  for (const tr of seq.tracks) {
    if (!tr.subtitle_style || tr.muted || tr.hidden || (solo && !tr.solo)) continue;
    for (const c of tr.clips) if (c.text && c.text.text.trim() !== "") out.push({ start: c.start, end: c.start + c.duration, text: c.text.text });
  }
  return out.sort((a, b) => a.start - b.start || a.end - b.end);
}

/** The sidecar's file name: the video's name with the subtitle extension (`Holiday.mp4` -> `Holiday.srt`). */
export function sidecarName(videoName: string, format: "srt" | "vtt"): string {
  const base = videoName.replace(/\.[^./\\]+$/, "") || "subtitles";
  return `${base}.${format}`;
}

/** A cue's style edit on the Text tab restyles its whole track: the new track style is the edited content without its words. */
export function trackStyleOf(content: TextContent): TextContent {
  return { ...content, text: "" };
}

const TICKS = 705_600_000;
const TICKS_PER_MS = TICKS / 1000;

/** Ticks as seconds with milliseconds (`1.25` -> "1.250"); the cue time fields show this. */
export function secondsText(ticks: number): string {
  return (Math.round(ticks / TICKS_PER_MS) / 1000).toFixed(3);
}

/** Seconds typed in a cue time field (`1.25`, `1,25`, `0:01.250`, `1:02:03.5`) -> ticks to the millisecond, or null. */
export function parseSeconds(text: string): number | null {
  const parts = text.trim().replace(",", ".").split(":");
  if (parts.length > 3 || parts.some((p) => !/^\d+(\.\d*)?$/.test(p))) return null;
  const s = parts.reduce((acc, p) => acc * 60 + Number(p), 0);
  return Number.isFinite(s) ? Math.round(s * 1000) * TICKS_PER_MS : null;
}

/** The op that moves one edge of a cue to a typed time (the other edge stays), or null when the text is not a time, nothing changes or the cue
 * would end before it starts. `set_clip`, not a trim: a cue has no source, so its start may move earlier than it began. */
export function cueTimeOp(clip: Pick<Clip, "id" | "start" | "duration" | "source_in">, edge: "start" | "end", text: string): Op | null {
  const at = parseSeconds(text);
  if (at === null) return null;
  const end = clip.start + clip.duration;
  const [start, stop] = edge === "start" ? [at, end] : [clip.start, at];
  if (stop <= start || (start === clip.start && stop === end)) return null;
  return { op: "set_clip", clip: clip.id, start, source_in: clip.source_in, duration: stop - start };
}

/** The project's cues and how to write them as a file (M3 T2-06). */
export interface Sidecar {
  count: number;
  make(format: SubtitleFormat, videoName: string): Promise<File>;
}

export function makeSidecar(engine: Engine | null, cues: readonly Cue[]): Sidecar | undefined {
  if (!engine || cues.length === 0) return undefined;
  return {
    count: cues.length,
    make: async (format, videoName) => new File([await engine.subtitles.write(cues, format)], sidecarName(videoName, format), { type: format === "vtt" ? "text/vtt" : "application/x-subrip" }),
  };
}


/** The project as exported with "Burn in subtitles" off (M3 W2A-3): every subtitle track hidden, so the video is clean; titles on text tracks stay.
 * Only the export's snapshot changes (an export option, not project data); the sidecar is still made from the project as it is. */
export function withoutSubtitles(project: Project): Project {
  const hide = (s: Project["sequences"][number]) => ({ ...s, tracks: s.tracks.map((tr) => (tr.subtitle_style && !tr.hidden ? { ...tr, hidden: true } : tr)) });
  return project.sequences.some((s) => s.tracks.some((tr) => tr.subtitle_style && !tr.hidden)) ? { ...project, sequences: project.sequences.map(hide) } : project;
}
