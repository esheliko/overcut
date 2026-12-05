/**
 * Captions that fit the picture (M3 FP-1, `docs/features/captions.md` "Fit to the canvas"): a new subtitle track's size follows the canvas'
 * short side (5.5% of it: the 16:9 look on every shape, so a 9:16 caption is not 1.8x wider than its frame), and a cue never needs more
 * than two caption lines. A longer cue is split into more cues at word boundaries, timed by its word times (auto captions) or by its share
 * of the characters (imported `.srt` / `.vtt`). The line rule is the engine's caption breaking (`app_text::layout`, M3 T1-06): at most
 * `captionChars` characters per line (CJK count two), never inside a word. Pure; the unit test is `tests/unit/caption-fit.test.ts`.
 */
import type { Cue, Resolution, TextContent, WordTime } from "@app/engine-client";

/** Caption text height as a share of the canvas' short side. */
export const CAPTION_SIZE = 0.055;
/** Ticks per millisecond. */
const MS = 705_600;
/** Most caption lines a cue may need. */
export const CAPTION_LINES = 2;

/** Mirror of `app_text::layout::caption_chars`: 42 on 16:9, 32 on a square, 24 on 9:16. */
export function captionChars(res: Resolution): number {
  const aspect = res.height > 0 ? res.width / res.height : 16 / 9;
  return Math.min(42, Math.max(24, Math.round(42 * Math.sqrt(aspect / (16 / 9)))));
}

/** The caption size (`TextContent.size`, a share of the canvas height) for a canvas: 5.5% of its short side. */
export function captionSize(res: Resolution): number {
  if (!(res.width > 0 && res.height > 0)) return CAPTION_SIZE;
  return Math.round(((CAPTION_SIZE * Math.min(res.width, res.height)) / res.height) * 10_000) / 10_000;
}

/** `style` with the caption size of this canvas. */
export function captionStyleFor<T extends TextContent>(style: T, res: Resolution): T {
  return { ...style, size: captionSize(res) };
}

const WIDE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}]/u;
const weight = (s: string): number => {
  let n = 0;
  for (const c of s) n += WIDE.test(c) ? 2 : 1;
  return n;
};

/** Units a line may break between: a word with its leading spaces, or one CJK character. Joined, they spell `text`. */
export function breakUnits(text: string): string[] {
  const out: string[] = [];
  let cur = "";
  for (const c of text) {
    const wide = WIDE.test(c);
    if (cur && (wide || (/\s/u.test(c) && /\S$/u.test(cur)) || WIDE.test(cur.slice(-1)))) {
      out.push(cur);
      cur = "";
    }
    cur += c;
  }
  if (cur) out.push(cur);
  return out;
}

/** Lines the engine's caption breaking needs for these units (greedy, as `layout`; a unit longer than a line takes a line of its own). */
export function linesFor(units: readonly string[], max: number): number {
  let lines = 0;
  let line = "";
  for (const u of units) {
    if (line && weight((line + u).trim()) > max) {
      lines++;
      line = u.trimStart();
    } else line += u;
  }
  return line.trim() ? lines + 1 : lines;
}

/** Lines a cue's text takes (each `\n` paragraph wraps on its own). */
export function cueLines(text: string, max: number): number {
  return text.split("\n").reduce((n, p) => n + Math.max(p.trim() ? 1 : 0, linesFor(breakUnits(p), max)), 0);
}

/** Cut points (unit indexes where a new piece starts) splitting `units` into pieces of at most `lines` lines each, as even as possible. */
function cuts(units: readonly string[], max: number, lines: number): number[] {
  const fits = (a: number, b: number) => linesFor(units.slice(a, b), max) <= lines;
  // Fewest pieces: greedy.
  let pieces = 0;
  for (let a = 0; a < units.length; pieces++) {
    let b = a + 1;
    while (b < units.length && fits(a, b + 1)) b++;
    a = b;
  }
  // Pieces of about the same length: each cut nearest its share of the characters that leaves the rest still fitting.
  const total = weight(units.join(""));
  const out: number[] = [];
  let a = 0;
  for (let k = 1; k < pieces; k++) {
    const left = pieces - k; // pieces after this cut
    const target = (total * k) / pieces;
    let best = -1;
    let bestCost = Infinity;
    for (let b = a + 1; b < units.length; b++) {
      if (!fits(a, b)) break;
      if (!restFits(units, b, left, fits)) continue;
      const cost = Math.abs(weight(units.slice(0, b).join("")) - target);
      if (cost < bestCost) [best, bestCost] = [b, cost];
    }
    if (best < 0) {
      // Cannot happen with a greedy piece count, but never loop: fall back to the longest piece that fits.
      best = a + 1;
      while (best < units.length && fits(a, best + 1)) best++;
    }
    out.push(best);
    a = best;
  }
  return out;
}

function restFits(units: readonly string[], from: number, pieces: number, fits: (a: number, b: number) => boolean): boolean {
  let a = from;
  for (let k = 0; k < pieces && a < units.length; k++) {
    let b = a + 1;
    while (b < units.length && fits(a, b + 1)) b++;
    a = b;
  }
  return a >= units.length;
}

export interface FitCue extends Cue {
  words?: WordTime[];
}

/**
 * Splits every cue that would need more than `CAPTION_LINES` caption lines on this canvas into shorter cues covering the same time.
 * With word times (each from the cue's start, spelling the cue's text when joined) the pieces start at their first word and keep their
 * words; without, each piece gets its share of the time by characters. Cues that fit are returned as they are.
 */
export function splitLongCues<C extends FitCue>(cues: readonly C[], res: Resolution): C[] {
  const max = captionChars(res);
  const out: C[] = [];
  for (const c of cues) {
    if (cueLines(c.text, max) <= CAPTION_LINES) {
      out.push(c);
      continue;
    }
    const words = c.words && c.words.length > 0 && c.words.map((w) => w.text).join("") === c.text ? c.words : null;
    if (words) out.push(...byWords(c, words, max));
    else out.push(...byChars(c, max));
  }
  return out;
}

function byWords<C extends FitCue>(c: C, words: readonly WordTime[], max: number): C[] {
  // Units are words here (their times are what a cut can use); a CJK cue's words are characters already.
  const units = words.map((w) => w.text);
  const at = [0, ...cuts(units, max, CAPTION_LINES), units.length];
  const duration = c.end - c.start;
  const out: C[] = [];
  for (let i = 0; i + 1 < at.length; i++) {
    const [a, b] = [at[i]!, at[i + 1]!];
    const prev = out[out.length - 1];
    const from = i === 0 ? 0 : Math.min(Math.max(words[a]!.start, prev ? prev.end - c.start : 0), duration - 1);
    const start = Math.max(c.start + from, prev ? prev.end : c.start);
    const end = i + 2 === at.length ? c.end : Math.max(start + 1, Math.min(c.end - 1, c.start + words[b]!.start));
    if (end <= start) continue;
    const local = start - c.start;
    const piece = words.slice(a, b).map((w, j) => ({
      text: j === 0 ? w.text.trimStart() : w.text,
      start: Math.min(Math.max(0, w.start - local), end - start),
      end: Math.min(Math.max(0, w.end - local), end - start),
    }));
    const text = piece.map((w) => w.text).join("");
    const trimmed = text.trimEnd();
    if (trimmed !== text) piece[piece.length - 1]!.text = piece[piece.length - 1]!.text.trimEnd();
    if (!trimmed) continue;
    out.push({ ...c, start, end, text: trimmed, words: piece });
  }
  return out;
}

function byChars<C extends FitCue>(c: C, max: number): C[] {
  const units = breakUnits(c.text.replace(/\s*\n\s*/gu, " "));
  const at = [0, ...cuts(units, max, CAPTION_LINES), units.length];
  const total = Math.max(1, weight(units.join("")));
  const duration = c.end - c.start;
  const out: C[] = [];
  let done = 0;
  for (let i = 0; i + 1 < at.length; i++) {
    const part = units.slice(at[i], at[i + 1]).join("");
    const start = out.length ? out[out.length - 1]!.end : c.start;
    done += weight(part);
    const end = i + 2 === at.length ? c.end : Math.max(start + 1, c.start + Math.round((duration * done) / total / MS) * MS); // whole ms, as a sidecar writes them
    const text = part.trim();
    if (!text || end <= start) continue;
    const piece = { ...c, start, end, text };
    delete piece.words; // no word times to keep
    out.push(piece);
  }
  return out;
}
