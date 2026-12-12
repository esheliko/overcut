import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { scoreTranscript } from "../../packages/engine-client/src/speech-score";
import type { SpeechResult } from "../../packages/engine-client/src/speech";
import { ensureModel } from "./model-cache";

/**
 * M3 T1-02 auto captions (`docs/features/captions.md`), desktop and phone: with no model installed the Captions tool says so; with
 * whisper-tiny served to the app's test hook it turns an 11 s speech clip (JFK, public domain) into a subtitle track of cues with word
 * timings, through the real web path (captions Worker: mix, Rust pipeline, onnxruntime-web). The transcript must be within 15 % word error
 * rate of the reference and every matched word within 0.3 s of its hand-labelled time (`tests/fixtures/speech/jfk.json`).
 */
const CLIP = resolve("tests/fixtures/speech/jfk.wav");
const REF = JSON.parse(readFileSync(resolve("tests/fixtures/speech/jfk.json"), "utf8")) as { text: string; words: [string, number, number][] };
const MODEL = "whisper-tiny_timestamped";
/** `CAP_SHOTS=<dir>` saves screenshots of the panel (model missing, captions added) for the PR. */
const SHOTS = process.env.CAP_SHOTS;
// The served model files must reach `page.route`: requests the service worker answers never do.
test.use({ serviceWorkers: "block" });

type Doc = { sequences: { tracks: { name: string; subtitle_style?: unknown; clips: { start: number; duration: number; text?: { text: string; words?: { text: string; start: number; end: number }[] } }[] }[] }[] };

async function openCaptions(page: Page, phone: boolean): Promise<void> {
  if (phone) await page.getByTestId("strip-captions").click();
  else await page.getByRole("navigation", { name: /tools/i }).getByRole("button", { name: "Captions" }).click();
  await expect(page.getByTestId("captions-run")).toBeVisible();
}

test("auto captions turn speech into timed subtitle cues", async ({ page }, info) => {
  test.setTimeout(300_000);
  const dir = await ensureModel(MODEL);
  test.skip(!dir, "offline: the speech model could not be downloaded, so auto captions were not run");
  await page.route("**/__e2e-models/**", async (route) => {
    const name = decodeURIComponent(new URL(route.request().url()).pathname.replace(/^.*\/__e2e-models\/[^/]+\//, ""));
    try {
      const body = readFileSync(join(dir!, name));
      const range = /bytes=(\d+)-(\d+)/.exec(route.request().headers()["range"] ?? "");
      const headers = { "content-type": "application/octet-stream", "cross-origin-resource-policy": "same-origin" };
      if (range) await route.fulfill({ status: 206, body: body.subarray(Number(range[1]), Number(range[2]) + 1), headers: { ...headers, "content-range": `bytes ${range[1]}-${range[2]}/${body.length}` } });
      else await route.fulfill({ body: route.request().method() === "HEAD" ? "" : body, headers });
    } catch {
      await route.fulfill({ status: 404 });
    }
  });
  const phone = info.project.name === "phone";
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip");

  // No model installed: a clear message, nothing added, and AI models opens at the captions model (T1-11) to download it.
  await openCaptions(page, phone);
  // R8 (editing polish audit 2): the one-time download and its size are said before the tap.
  await expect(page.getByTestId("captions-download")).toContainText(/downloads the speech model once \(\d+\sMB\)/, { timeout: 30_000 });
  await page.getByTestId("captions-run").click();
  await expect(page.getByTestId("captions-download")).toHaveCount(0);
  await expect(page.getByTestId("captions-note")).toContainText("is not installed", { timeout: 30_000 });
  await expect(page.getByTestId("models-dialog").getByTestId("model-whisper-tiny_timestamped")).toBeVisible();
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `captions-missing-${info.project.name}.png`) });
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("models-dialog")).toHaveCount(0);

  // The pinned tiny model through the test hook: cues with word timings on a new subtitle track, one undo step.
  await page.evaluate(() => (window as unknown as { __overcutCaptions: { useModelsAt(b: string): void } }).__overcutCaptions.useModelsAt("/__e2e-models"));
  await page.getByTestId("captions-run").click();
  await expect(page.getByTestId("captions-progress")).toBeVisible();
  // On a phone Details (the first cue's Text tab) takes the sheet when it is done, so wait for the result, then for the note on desktop.
  await page.waitForFunction(() => !!(window as unknown as { __overcutCaptions: { last: unknown } }).__overcutCaptions.last, undefined, { timeout: 240_000 });
  if (!phone) await expect(page.getByTestId("captions-note")).toContainText("captions added");

  if (SHOTS) await page.screenshot({ path: join(SHOTS, `captions-done-${info.project.name}.png`) });
  const result = await page.evaluate(() => (window as unknown as { __overcutCaptions: { last: unknown } }).__overcutCaptions.last as SpeechResult);
  const score = scoreTranscript(result.cues, REF);
  info.annotations.push({ type: "captions", description: JSON.stringify({ stats: result.stats, wer: score.wer, maxStartError: score.maxStartError, maxEndError: score.maxEndError, matched: score.matched }) });
  console.log(`captions (${info.project.name}): ${JSON.stringify(result.stats)} WER ${(score.wer * 100).toFixed(1)} % start <= ${score.maxStartError.toFixed(2)} s end <= ${score.maxEndError.toFixed(2)} s`);
  expect(result.language).toBe("en");
  expect(score.wer).toBeLessThan(0.15);
  expect(score.matched).toBeGreaterThanOrEqual(REF.words.length * 0.85);
  expect(score.maxStartError, JSON.stringify(score.errors)).toBeLessThanOrEqual(0.3);
  expect(score.maxEndError, JSON.stringify(score.errors)).toBeLessThanOrEqual(0.3);

  const doc = await page.evaluate(async () => {
    const { session } = (window as unknown as { __overcut: { session: { editing: { project(): Promise<unknown> } } } }).__overcut;
    return (await session.editing.project()) as Doc;
  });
  const track = doc.sequences[0]!.tracks.find((t) => t.subtitle_style && t.name === "Captions 1");
  expect(track, "a Captions subtitle track").toBeTruthy();
  expect(track!.clips.length).toBe(result.cues.length);
  for (const c of track!.clips) {
    expect(c.text?.words?.map((w) => w.text).join("")).toBe(c.text?.text);
    expect(c.text!.words!.every((w) => w.start >= 0 && w.end <= c.duration)).toBe(true);
  }
  // One undo step removes the whole track.
  await page.evaluate(() => (window as unknown as { __overcutStore: { undo(): Promise<unknown> } }).__overcutStore.undo());
  const after = await page.evaluate(async () => {
    const { session } = (window as unknown as { __overcut: { session: { editing: { project(): Promise<unknown> } } } }).__overcut;
    return ((await session.editing.project()) as Doc).sequences[0]!.tracks.some((t) => t.subtitle_style);
  });
  expect(after).toBe(false);
});
