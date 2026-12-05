import type { Sequence } from "../model.generated";
import { frameTicks, TICKS_PER_SECOND } from "./plan";

/**
 * Chapters in an export (M3 T2-06, `docs/features/markers.md` "Chapters in the export"): every chapter marker inside the exported range, in time order,
 * with times relative to the start of the file. The same list goes into the file (MP4 `chpl`, Matroska / WebM `Chapters`, the desktop exporter) and
 * into the "Save chapters" files on the done card (WebVTT chapters, video-site text). Pure.
 */
export interface ExportChapter {
  /** Microseconds from the start of the exported file. */
  startUs: number;
  /** Where the next chapter starts, or the end of the file. */
  endUs: number;
  /** The marker's name; an unnamed chapter is "Chapter N" (its place in the list). */
  title: string;
  /** Where the marker itself sits, microseconds from the start of the file. Equals `startUs` except for the first chapter (see `exportChapters`). */
  markedUs: number;
}

/** The MP4 `chpl` box counts chapters in one byte. */
export const MAX_CHAPTERS = 255;

const ticksToUs = (ticks: number): number => Number((BigInt(Math.round(ticks)) * 2_000_000n + TICKS_PER_SECOND) / (TICKS_PER_SECOND * 2n));

/**
 * The chapters of an export of sequence frames `[startFrame, startFrame + totalFrames)`: chapter markers at or after the start and before the end, two at
 * one time keep the first (time, then id order). At most `MAX_CHAPTERS`.
 * **First at zero**: the first chapter always starts at 0 (it covers the opening before its marker). Video sites require a first chapter at 00:00, and an
 * MP4 chapter track starts at 0 anyway, so every output (the file, WebVTT, the text) says the same thing. `markedUs` keeps the marker's own time.
 */
export function exportChapters(plan: { sequence: Pick<Sequence, "markers">; fpsNum: number; fpsDen: number; startFrame: number; totalFrames: number }): ExportChapter[] {
  const start = frameTicks(plan.startFrame, plan.fpsNum, plan.fpsDen);
  const end = frameTicks(plan.startFrame + plan.totalFrames, plan.fpsNum, plan.fpsDen);
  const marks = (plan.sequence.markers ?? [])
    .filter((m) => m.kind === "chapter" && m.time >= start && m.time < end)
    .sort((a, b) => a.time - b.time || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .filter((m, i, all) => i === 0 || all[i - 1]!.time !== m.time)
    .slice(0, MAX_CHAPTERS);
  const endUs = ticksToUs(end - start);
  return marks.map((m, i) => ({
    startUs: i === 0 ? 0 : ticksToUs(m.time - start),
    endUs: i + 1 < marks.length ? ticksToUs(marks[i + 1]!.time - start) : endUs,
    title: m.name?.trim() || `Chapter ${i + 1}`,
    markedUs: ticksToUs(m.time - start),
  }));
}

/** A chapter time for video-site descriptions: `MM:SS` under an hour, `H:MM:SS` from an hour on (whole seconds, rounded down). */
export function chapterClock(us: number): string {
  const s = Math.max(0, Math.floor(us / 1_000_000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const two = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${two(m)}:${two(sec)}` : `${two(m)}:${two(sec)}`;
}

const oneLine = (s: string): string => s.replace(/\s*[\r\n]+\s*/g, " ");

/** Video-site description text: one `00:00 Title` line per chapter (the first is at 00:00, see `exportChapters`). Empty for no chapters. */
export function chaptersText(chapters: readonly ExportChapter[]): string {
  return chapters.length ? chapters.map((c) => `${chapterClock(c.startUs)} ${oneLine(c.title)}`).join("\n") + "\n" : "";
}

/** How much of the opening the first chapter took in, in microseconds: its marker is not at the start of the file (0 when it is, or for no chapters). */
export const firstChapterStretch = (chapters: readonly ExportChapter[]): number => chapters[0]?.markedUs ?? 0;

/** The rules video sites apply before they show chapters: at least 3, each at least 10 s long. False = they may ignore them. */
export const chaptersFitVideoSites = (chapters: readonly ExportChapter[]): boolean => chapters.length >= 3 && chapters.every((c) => c.endUs - c.startUs >= 10_000_000);

const vttTime = (us: number): string => {
  const ms = Math.max(0, Math.round(us / 1000));
  const h = Math.floor(ms / 3_600_000), m = Math.floor((ms % 3_600_000) / 60_000), s = Math.floor((ms % 60_000) / 1000), r = ms % 1000;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(r).padStart(3, "0")}`;
};

/** WebVTT chapters (`<track kind="chapters">`): one numbered cue per chapter from its start to the next one. A title's line breaks become spaces. */
export function chaptersVtt(chapters: readonly ExportChapter[]): string {
  const cues = chapters.map((c, i) => `${i + 1}\n${vttTime(c.startUs)} --> ${vttTime(Math.max(c.endUs, c.startUs + 1000))}\n${oneLine(c.title).replace(/-->/g, "->")}\n`);
  return cues.length ? `WEBVTT\n\n${cues.join("\n")}` : "WEBVTT\n";
}

const utf8 = new TextEncoder();

/** UTF-8 bytes of `s`, cut to at most `max` bytes on a character boundary. */
export function utf8Prefix(s: string, max: number): Uint8Array {
  const bytes = utf8.encode(s);
  if (bytes.length <= max) return bytes;
  let n = max;
  while (n > 0 && (bytes[n]! & 0xc0) === 0x80) n--; // never split a character
  return bytes.slice(0, n);
}

/**
 * The payload of a Nero `chpl` box (inside `moov/udta`; what FFmpeg, VLC and mpv read as MP4 chapters): version 1, flags 0, 4 reserved bytes, a count byte,
 * then per chapter its start in 100 ns units (u64) and a length-prefixed UTF-8 title of at most 255 bytes.
 */
export function chplPayload(chapters: readonly ExportChapter[]): Uint8Array {
  const list = chapters.slice(0, MAX_CHAPTERS);
  const titles = list.map((c) => utf8Prefix(c.title, 255));
  const out = new Uint8Array(9 + titles.reduce((n, t) => n + 9 + t.length, 0));
  const view = new DataView(out.buffer);
  out[0] = 1; // version; flags (3 bytes) and the reserved u32 stay 0
  out[8] = list.length;
  let at = 9;
  list.forEach((c, i) => {
    view.setBigUint64(at, BigInt(Math.round(c.startUs)) * 10n);
    out[at + 8] = titles[i]!.length;
    out.set(titles[i]!, at + 9);
    at += 9 + titles[i]!.length;
  });
  return out;
}

// ---- Matroska / WebM `Chapters` (EBML) ----

const ID = { chapters: 0x1043a770, edition: 0x45b9, atom: 0xb6, uid: 0x73c4, start: 0x91, end: 0x92, display: 0x80, string: 0x85, language: 0x437c } as const;

function idBytes(id: number): number[] {
  const out: number[] = [];
  for (let v = id; v > 0; v = Math.floor(v / 256)) out.unshift(v & 0xff);
  return out;
}

function sizeBytes(n: number): number[] {
  for (let len = 1; len <= 8; len++) {
    if (n < 2 ** (7 * len) - 1) {
      const out = new Array<number>(len).fill(0);
      let v = BigInt(n);
      for (let i = len - 1; i >= 0; i--) { out[i] = Number(v & 0xffn); v >>= 8n; }
      out[0]! |= 0x80 >> (len - 1);
      return out;
    }
  }
  throw new RangeError("EBML element too large");
}

function uintBytes(n: bigint): number[] {
  const out: number[] = [];
  for (let v = n; v > 0n; v >>= 8n) out.unshift(Number(v & 0xffn));
  return out.length ? out : [0];
}

const el = (id: number, body: ArrayLike<number>): number[] => [...idBytes(id), ...sizeBytes(body.length), ...Array.from(body)];

/**
 * A complete Matroska `Chapters` element (one edition, one `ChapterAtom` per chapter with uid, start, end in nanoseconds, and the title as `ChapString`,
 * language `und`). Uses only elements WebM allows. Empty for no chapters.
 */
export function matroskaChapters(chapters: readonly ExportChapter[]): Uint8Array {
  if (chapters.length === 0) return new Uint8Array(0);
  const atoms = chapters.flatMap((c, i) => el(ID.atom, [
    ...el(ID.uid, uintBytes(BigInt(i + 1))),
    ...el(ID.start, uintBytes(BigInt(Math.round(c.startUs)) * 1000n)),
    ...el(ID.end, uintBytes(BigInt(Math.round(Math.max(c.endUs, c.startUs))) * 1000n)),
    ...el(ID.display, [...el(ID.string, utf8.encode(c.title)), ...el(ID.language, utf8.encode("und"))]),
  ]));
  return Uint8Array.from(el(ID.chapters, el(ID.edition, atoms)));
}
