/**
 * How good a transcript is (`docs/features/captions.md`, test plan): word error rate against a reference text, and how far each word's
 * time is from a hand-labelled one. Normalisation: lowercase, punctuation dropped, whitespace collapsed (close to Whisper's English
 * normaliser for plain speech).
 */
import type { CaptionCue } from "./speech";

export const normaliseWords = (text: string): string[] =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, " ")
    .replace(/'/g, "")
    .split(/\s+/)
    .filter(Boolean);

/** Edit distance between word lists / reference length. */
export function wordErrorRate(reference: string, hypothesis: string): number {
  const r = normaliseWords(reference);
  const h = normaliseWords(hypothesis);
  let prev = Array.from({ length: h.length + 1 }, (_, j) => j);
  for (let i = 1; i <= r.length; i++) {
    const cur = [i];
    for (let j = 1; j <= h.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (r[i - 1] === h[j - 1] ? 0 : 1));
    prev = cur;
  }
  return r.length === 0 ? (h.length === 0 ? 0 : 1) : prev[h.length]! / r.length;
}

export interface TranscriptScore {
  wer: number;
  /** Reference words matched by text in order, and the largest start / end error among them (seconds). */
  matched: number;
  maxStartError: number;
  maxEndError: number;
  /** Per matched word: [word, start error, end error]. */
  errors: [string, number, number][];
}

const TICKS = 705_600_000;

/** Scores cues against a reference (`[word, start, end]` in seconds): WER, then word times by in-order matching of normalised words. */
export function scoreTranscript(cues: readonly CaptionCue[], reference: { text: string; words: readonly [string, number, number][] }): TranscriptScore {
  const hyp = cues.flatMap((c) => c.words.map((w) => ({ word: normaliseWords(w.text).join(" "), start: (c.start + w.start) / TICKS, end: (c.start + w.end) / TICKS })));
  const wer = wordErrorRate(reference.text, cues.map((c) => c.text).join(" "));
  const errors: [string, number, number][] = [];
  let j = 0;
  for (const [word, start, end] of reference.words) {
    const want = normaliseWords(word).join(" ");
    const k = hyp.findIndex((h, i) => i >= j && h.word === want);
    if (k < 0) continue;
    errors.push([word, Math.abs(hyp[k]!.start - start), Math.abs(hyp[k]!.end - end)]);
    j = k + 1;
  }
  return { wer, matched: errors.length, maxStartError: Math.max(0, ...errors.map((e) => e[1])), maxEndError: Math.max(0, ...errors.map((e) => e[2])), errors };
}
