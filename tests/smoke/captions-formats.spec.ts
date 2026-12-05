import { expect, test, type Browser, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { scoreTranscript } from "../../packages/engine-client/src/speech-score";
import type { SpeechResult } from "../../packages/engine-client/src/speech";
import { ensureModel } from "./model-cache";
import { serveModel, useModelsAt } from "./serve-model";

/**
 * C3-1 (`docs/features/captions.md` edge cases): auto captions hear the same words whatever the sound's format. The JFK clip as WAV (16 kHz PCM, the
 * reference run), VP9 + Opus WebM (ffmpeg writes the Opus encoder's 16 kHz input rate in the container; Opus decodes at 48 kHz: read as 16 kHz it
 * played three times too slow and came out as repeated Korean tokens), H.264 + AAC MP4, AAC M4A and MP3, each through the real web path
 * (import, Captions tool, captions Worker). Every format must give the WAV run's words exactly (WER 0 %) with every word within 0.3 s of its
 * time there, and stay within the captions smoke's bars against the hand-labelled reference. Desktop project only: the path under test has no layout.
 */
const DIR = resolve("tests/fixtures/speech");
const REF = JSON.parse(readFileSync(resolve(DIR, "jfk.json"), "utf8")) as { text: string; words: [string, number, number][] };
const MODEL = "whisper-tiny_timestamped";
const TICKS = 705_600_000;
const FORMATS = ["jfk.webm", "ftu-clip.mp4", "jfk.m4a", "jfk.mp3"];

/** Each file in a fresh browser context: a reload would reopen the autosaved project with the previous clip in it. */
async function captionsOf(browser: Browser, file: string): Promise<SpeechResult> {
  const ctx = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  try {
    return await captionsIn(page, file);
  } finally {
    await ctx.close();
  }
}

async function captionsIn(page: Page, file: string): Promise<SpeechResult> {
  if (!(await serveModel(page, MODEL))) throw new Error("the speech model went offline");
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.getByTestId("media-input").setInputFiles(resolve(DIR, file));
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
  await useModelsAt(page, "__overcutCaptions");
  await page.getByRole("navigation", { name: /tools/i }).getByRole("button", { name: "Captions" }).click();
  await page.getByTestId("captions-run").click();
  await page.waitForFunction(() => !!(window as unknown as { __overcutCaptions: { last: unknown } }).__overcutCaptions.last, undefined, { timeout: 120_000 });
  return page.evaluate(() => (window as unknown as { __overcutCaptions: { last: unknown } }).__overcutCaptions.last as SpeechResult);
}

/** A result as a reference (`scoreTranscript`'s shape): its text and its words' times in seconds. */
const asReference = (r: SpeechResult) => ({
  text: r.cues.map((c) => c.text).join(" "),
  words: r.cues.flatMap((c) => c.words.map((w) => [w.text.trim(), (c.start + w.start) / TICKS, (c.start + w.end) / TICKS] as [string, number, number])),
});

test("auto captions give the same words and times for WAV, WebM/Opus, MP4/AAC, M4A and MP3", async ({ browser }, info) => {
  test.skip(info.project.name !== "desktop", "format coverage runs once, at desktop size");
  test.setTimeout(300_000);
  test.skip(!(await ensureModel(MODEL)), "offline: the speech model could not be downloaded, so auto captions were not run");

  const wav = await captionsOf(browser, "jfk.wav");
  const base = asReference(wav);
  const own = scoreTranscript(wav.cues, REF);
  console.log(`captions jfk.wav: "${base.text}" WER ${(own.wer * 100).toFixed(1)} %`);
  expect(own.wer).toBeLessThan(0.15);

  for (const file of FORMATS) {
    const r = await captionsOf(browser, file);
    const vsWav = scoreTranscript(r.cues, base);
    const vsRef = scoreTranscript(r.cues, REF);
    const text = r.cues.map((c) => c.text).join(" ");
    console.log(`captions ${file}: "${text}" WER vs WAV ${(vsWav.wer * 100).toFixed(1)} %, times vs WAV <= ${Math.max(vsWav.maxStartError, vsWav.maxEndError).toFixed(2)} s`);
    expect(r.language, file).toBe("en");
    expect(vsWav.wer, `${file}: "${text}"`).toBe(0);
    expect(vsWav.matched, file).toBe(base.words.length);
    expect(vsWav.maxStartError, `${file} ${JSON.stringify(vsWav.errors)}`).toBeLessThanOrEqual(0.3);
    expect(vsWav.maxEndError, `${file} ${JSON.stringify(vsWav.errors)}`).toBeLessThanOrEqual(0.3);
    expect(vsRef.wer, file).toBeLessThan(0.15);
    expect(vsRef.maxStartError, `${file} ${JSON.stringify(vsRef.errors)}`).toBeLessThanOrEqual(0.3);
    expect(vsRef.maxEndError, `${file} ${JSON.stringify(vsRef.errors)}`).toBeLessThanOrEqual(0.3);
  }
});
