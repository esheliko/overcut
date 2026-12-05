/**
 * The CAP exit check (M3 T1-11, docs/features/diagnostics.md "Captions check"): a 10 min English clip (LibriSpeech test-clean, S6 method) is
 * captioned in under 3 min on the device, with a word error rate within 10 % of the model's published figure. Pure: the WER with S6's normaliser
 * (`tests/perf/s6-stt.mjs`, so in-app numbers compare with the S6 table), the bars, the verdict and the report line. Unit test:
 * `tests/unit/cap-check.test.ts`; the CI-sized run is `tests/smoke/cap-check.spec.ts`.
 */

/** Published WER on LibriSpeech test-clean (Whisper model cards, short-form, OpenAI normaliser), percent, by registry id. */
export const PUBLISHED_WER: Record<string, number> = {
  "whisper-tiny_timestamped": 7.5,
  "whisper-base_timestamped": 5.0,
  "whisper-small_timestamped": 3.4,
};

/** CAP as worded in docs/IMPLEMENTATION_PLAN.md M3: 10 min in < 3 min, WER within 10 % (relative) of the published figure. */
export const CAP = { clipSeconds: 600, maxWallSeconds: 180, werMargin: 0.1 } as const;

/** The WER bar for a model: published x 1.1, percent; null when the model has no published figure. */
export function werBar(modelId: string): number | null {
  const p = PUBLISHED_WER[modelId];
  return p === undefined ? null : Math.round(p * (1 + CAP.werMargin) * 100) / 100;
}

const ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = "_ _ twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
function numWords(n: number): string {
  if (n < 20) return ONES[n]!;
  if (n < 100) return TENS[Math.floor(n / 10)]! + (n % 10 ? " " + ONES[n % 10]! : "");
  if (n < 1000) return ONES[Math.floor(n / 100)]! + " hundred" + (n % 100 ? " " + numWords(n % 100) : "");
  if (n >= 1100 && n < 2000 && n % 100 !== 0) return numWords(Math.floor(n / 100)) + " " + numWords(n % 100); // years: 1850 -> eighteen fifty
  if (n < 1e6) return numWords(Math.floor(n / 1000)) + " thousand" + (n % 1000 ? " " + numWords(n % 1000) : "");
  return String(n);
}

/** S6's normaliser: lowercase, digits spelled out, dashes split, punctuation dropped, mr/mrs/dr/st expanded, stray apostrophes dropped. */
export function normalize(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/(\d),(\d)/g, "$1$2")
    .replace(/\d+/g, (d) => " " + numWords(Number(d)) + " ")
    .replace(/[-‐–—]/g, " ")
    .replace(/[^a-z' ]/g, " ")
    .replace(/\b(mr|mrs|dr|st)\b/g, (m) => ({ mr: "mister", mrs: "missus", dr: "doctor", st: "saint" })[m as "mr"])
    .replace(/'(?!s\b|t\b|d\b|ll\b|re\b|ve\b|m\b)/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/** Word error rate (0..1) of `hyp` against `ref` after `normalize`, and the reference length in words. */
export function wer(ref: string, hyp: string): { wer: number; refWords: number } {
  const r = normalize(ref);
  const h = normalize(hyp);
  let prev = Array.from({ length: h.length + 1 }, (_, j) => j);
  for (let i = 1; i <= r.length; i++) {
    const cur = [i];
    for (let j = 1; j <= h.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (r[i - 1] === h[j - 1] ? 0 : 1));
    prev = cur;
  }
  return { wer: r.length ? prev[h.length]! / r.length : h.length ? 1 : 0, refWords: r.length };
}

/** A clip the check knows: its reference text and how to fetch and verify it. */
export interface CapClip {
  file: string;
  seconds: number;
  utterances: number;
  speakers: number;
  bytes: number;
  sha256: string;
  text: string;
}

/** Where the clips are fetched from: the repository on GitHub (public), checked against the SHA-256 above whatever the host serves. */
export const CLIP_BASE = "https://raw.githubusercontent.com/esheliko/overcut/main/tests/fixtures/speech/";
export const clipUrl = (c: Pick<CapClip, "file">): string => CLIP_BASE + c.file;

export interface CapRun {
  model: string;
  /** Seconds of audio, and wall-clock seconds from start to captions (sound, model load, recognition). */
  audioSeconds: number;
  wallSeconds: number;
  loadSeconds: number;
  speechSeconds: number;
  rtf: number;
  /** null when the clip is not a known reference clip (a person's own file). */
  werPct: number | null;
  refWords: number | null;
  backend: string;
  threads: number;
  /** "ci" (60 s), "full" (the 10 min CAP clip) or "own" (any other file). */
  clip: "ci" | "full" | "own";
}

export interface CapVerdict {
  /** "pass"/"fail" only for the 10 min clip; "info" otherwise (a shorter clip says nothing about the 3 min bar). */
  verdict: "pass" | "fail" | "info";
  time: "pass" | "fail" | "none";
  wer: "pass" | "fail" | "none";
  werBar: number | null;
}

export function judgeCap(r: CapRun): CapVerdict {
  const bar = werBar(r.model);
  const w = r.werPct === null || bar === null ? "none" : r.werPct <= bar ? "pass" : "fail";
  const full = r.clip === "full";
  const time = full ? (r.wallSeconds < CAP.maxWallSeconds ? "pass" : "fail") : "none";
  return { verdict: full ? (time === "pass" && w === "pass" ? "pass" : "fail") : "info", time, wer: w, werBar: bar };
}

export interface CapDevice {
  ua: string;
  cores: number | null;
  memoryGb: number | null;
  crossOriginIsolated: boolean;
  webgpu: boolean;
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** The copyable line (`overcut_device_report: 1`, `tests.cap`), like the other device checks. */
export function capReport(r: CapRun, d: CapDevice, app: { name: string; version: string }): string {
  const v = judgeCap(r);
  return JSON.stringify({
    overcut_device_report: 1,
    app: `${app.name} ${app.version}`,
    device: { ua: d.ua, cores: d.cores, memory_gb: d.memoryGb, coi: d.crossOriginIsolated, webgpu: d.webgpu },
    tests: {
      cap: {
        verdict: v.verdict, clip: r.clip, model: r.model, runtime: `${r.backend} wasm x${r.threads}`,
        audio_s: r3(r.audioSeconds), wall_s: r3(r.wallSeconds), load_s: r3(r.loadSeconds), speech_s: r3(r.speechSeconds), rtf: r3(r.rtf),
        wer_pct: r.werPct === null ? null : r3(r.werPct), wer_bar_pct: v.werBar, ref_words: r.refWords, max_wall_s: CAP.maxWallSeconds,
      },
    },
  });
}
