/** Editor clock helpers. Positions are whole frames (integers), never floats: docs/adr/0010-time.md. */
export const FPS = 30;

const pad = (n: number) => String(n).padStart(2, "0");

/** `MM:SS:FF` for a frame count. */
export function timecode(frame: number, fps = FPS): string {
  const f = Math.max(0, Math.floor(frame));
  const s = Math.floor(f / fps);
  return `${pad(Math.floor(s / 60))}:${pad(s % 60)}:${pad(f % fps)}`;
}

/** `M:SS` ruler label for a whole second. */
export function rulerLabel(second: number): string {
  return `${Math.floor(second / 60)}:${pad(second % 60)}`;
}

/** Smallest "nice" ruler step (seconds) whose gap is at least `minGapPx` wide at `pxPerSec`. */
export function rulerStep(pxPerSec: number, minGapPx = 72): number {
  const steps = [1, 2, 5, 10, 15, 30, 60, 120];
  return steps.find((s) => s * pxPerSec >= minGapPx) ?? 120;
}

/** Frame under a pixel offset from the start of the timeline, clamped to [0, max]. */
export function frameAt(x: number, pxPerSec: number, max: number, fps = FPS): number {
  return Math.min(max, Math.max(0, Math.round((x / pxPerSec) * fps)));
}

/**
 * Frames for a typed time. Accepts `MM:SS:FF` (what `timecode` shows), `SS:FF`, `H:MM:SS:FF`, or a bare frame count; `.` and `;` work like `:`.
 * Returns null for anything else (letters, a seconds or frames field out of range, negative, fractions). Whole frames only (ADR 0010).
 */
export function parseTimecode(text: string, fps = FPS): number | null {
  const parts = text.trim().replace(/[.;]/g, ":").split(":");
  if (parts.length < 1 || parts.length > 4 || parts.some((p) => !/^\d{1,9}$/.test(p))) return null;
  const n = parts.map(Number);
  const ff = n[n.length - 1]!;
  if (n.length === 1) return ff;
  if (ff >= fps) return null;
  const ss = n[n.length - 2]!;
  if (n.length > 2 && ss >= 60) return null;
  const mm = n.length >= 3 ? n[n.length - 3]! : 0;
  if (n.length === 4 && mm >= 60) return null;
  const hh = n.length === 4 ? n[0]! : 0;
  return ((hh * 60 + mm) * 60 + ss) * fps + ff;
}

/**
 * Audit 2, R4: a plain number typed into a timing field is SECONDS ("3", "2.5", "2,5", "3 s"), the way a person means it; frames for it, rounded to the
 * nearest whole frame. Null when the text is not a plain number (a timecode with colons goes to `parseTimecode`).
 */
export function parseSeconds(text: string, fps = FPS): number | null {
  const m = /^\s*(\d{1,6})(?:[.,](\d{1,3}))?\s*(?:s|sec|secs|seconds?)?\s*$/i.exec(text);
  if (!m) return null;
  return Math.round(Number(`${m[1]}.${m[2] ?? "0"}`) * fps);
}

/** A length in seconds as a person reads it: "3 s", "2.5 s", "0.03 s" (two decimals at most, no trailing zeros). */
export function secondsLabel(frames: number, fps = FPS): string {
  return `${Math.round((Math.max(0, frames) / fps) * 100) / 100} s`;
}

/** A typed timing value: plain seconds (`parseSeconds`) or a timecode (`parseTimecode`). */
export function parseTiming(text: string, fps = FPS): number | null {
  return parseSeconds(text, fps) ?? parseTimecode(text, fps);
}

/**
 * A time typed into the player's "Go to time" field (EP-8), the way Premiere reads it. Digits fill from the right in pairs: frames, seconds,
 * minutes, hours, so "5" is frame 5, "100" is 1 s 0 frames, "1012" and "10:12" are 00:00:10:12, "10000" is 1 min. With colons (or `.`, `;`, `,`) each group is
 * one field, any size ("1:90" is 1 s 90 frames = 4 s). A field that overflows carries into the next one (90 frames at 30 fps is 3 s).
 * At most 8 digits, 4 groups; null for anything else (letters, a minus, empty). Whole frames only (ADR 0010).
 */
export function parseTypedTime(text: string, fps = FPS): number | null {
  const raw = text.trim();
  // Audit 6 (N9): "12s", "12 s", "1.5 sec" are seconds (bare digits stay timecode digit entry, Premiere's "1200" = 12 s; Daniel relies on it).
  if (/^\d+([.,]\d+)?\s*s(ec(ond)?s?)?$/i.test(raw)) return parseSeconds(raw, fps);
  if (!/^[\d:.;,]+$/.test(raw) || !/\d/.test(raw)) return null;
  const sep = /[:.;,]/.test(raw);
  let fields: number[]; // frames first
  if (sep) {
    const groups = raw.split(/[:.;,]/);
    if (groups.length > 4 || groups.some((g) => g.length > 4)) return null; // "" groups ("1::2", trailing ":") read as 0
    fields = groups.map((g) => (g === "" ? 0 : Number(g))).reverse();
  } else {
    if (raw.length > 8) return null;
    fields = [];
    for (let i = raw.length; i > 0; i -= 2) fields.push(Number(raw.slice(Math.max(0, i - 2), i)));
  }
  const [ff = 0, ss = 0, mm = 0, hh = 0] = fields;
  return ((hh * 60 + mm) * 60 + ss) * fps + ff;
}
