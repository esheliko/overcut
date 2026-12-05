import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { werBar } from "../../apps/web/src/diagnostics/cap";
import { serveModel, useModelsAt } from "./serve-model";

/**
 * M3 T1-11 CAP, CI-sized (docs/features/diagnostics.md "Captions check"): the /diagnostics Captions check captions the 61 s LibriSpeech
 * test-clean clip (S6 method, `tests/fixtures/speech/librispeech-60s.wav`, picked as a file and recognised by its SHA-256) with whisper-tiny
 * through the real web path. WER must be within 10 % of the published figure (7.5 % -> 8.25 %); the RTF is written to the job log (no time bar
 * in CI containers). First, with no model installed, the check offers AI models at the captions model's entry; then "Run" tries the pinned
 * download of the 10 min clip, which the app's CSP (`connect-src 'self'`) refuses: it must fail soft, point at the link, and be in the network log.
 */
const MODEL = "whisper-tiny_timestamped";
const clips = JSON.parse(readFileSync(resolve("apps/web/src/diagnostics/cap-clips.json"), "utf8")) as { ci: { file: string }; full: { file: string } };
/** `CAP_SHOTS=<dir>` saves screenshots of the panel for the PR. */
const SHOTS = process.env.CAP_SHOTS;
test.use({ serviceWorkers: "block" });

type Run = { werPct: number; rtf: number; wallSeconds: number; loadSeconds: number; speechSeconds: number; audioSeconds: number; threads: number; backend: string; text: string };

test("CAP (CI size): captions check on 60 s of LibriSpeech, WER within 10 % of whisper-tiny's published figure", async ({ page }, info) => {
  test.setTimeout(300_000);
  test.skip(!(await serveModel(page, MODEL)), "offline: the speech model could not be downloaded, so the check was not run");
  await page.goto("/diagnostics?e2e");
  const panel = page.getByTestId("cap");
  await expect(panel).toBeVisible({ timeout: 30_000 });

  // No model on this device: the check says so and opens AI models at the captions model's entry (focus stays on the dialog's heading:
  // ModelsDialog's row focus is overridden by Modal, a models-lane follow-up).
  await panel.getByTestId("cap-run").click();
  await expect(panel.getByTestId("cap-missing")).toContainText("is not installed", { timeout: 30_000 });
  const dialog = page.getByTestId("models-dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId(`model-${MODEL}`).getByTestId("model-download")).toBeVisible();
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `cap-models-${info.project.name}.png`) });
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('tr[data-initiator="user-download"]')).toHaveCount(0); // nothing fetched before a model is there

  // With the pinned model, Run asks for the 10 min clip from GitHub: refused here by the CSP, so it says so and the link is offered.
  await useModelsAt(page, "__overcutCapCheck");
  await panel.getByTestId("cap-run").click();
  await expect(panel.getByTestId("cap-error")).toContainText("could not be downloaded", { timeout: 30_000 });
  await expect(panel.getByTestId("cap-link")).toHaveAttribute("href", new RegExp(`/tests/fixtures/speech/${clips.full.file}$`));
  await expect(page.locator('tr[data-initiator="user-download"]', { hasText: clips.full.file })).toHaveCount(1);

  // The 60 s clip picked as a file: recognised by its checksum, captioned, scored.
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), panel.getByTestId("cap-pick").click()]);
  await chooser.setFiles(resolve("tests/fixtures/speech", clips.ci.file));
  await expect(panel.getByTestId("cap-progress")).toBeVisible();
  await expect(panel.getByTestId("cap-result")).toBeVisible({ timeout: 240_000 });
  const run = await page.evaluate(() => (window as unknown as { __overcutCapCheck: { last: unknown } }).__overcutCapCheck.last as Run);
  const bar = werBar(MODEL)!;
  console.log(`CAP-CI (${info.project.name}): ${run.audioSeconds.toFixed(1)} s audio, wall ${run.wallSeconds.toFixed(1)} s, load ${run.loadSeconds.toFixed(2)} s, speech ${run.speechSeconds.toFixed(1)} s, RTF ${run.rtf.toFixed(3)}, ${run.backend} x${run.threads}, WER ${run.werPct.toFixed(2)} % (bar ${bar} %)`);
  info.annotations.push({ type: "cap", description: JSON.stringify({ rtf: run.rtf, wer: run.werPct, wall: run.wallSeconds }) });
  expect(run.werPct, run.text).toBeLessThanOrEqual(bar);
  await expect(panel.getByTestId("cap-result")).toHaveAttribute("data-verdict", "info"); // pass/fail only on the 10 min clip
  await expect(panel.getByTestId("cap-wer")).toContainText("pass");

  // The report line carries the same numbers.
  const line = JSON.parse(await panel.getByTestId("cap-report").inputValue()) as { tests: { cap: { clip: string; model: string; wer_pct: number; rtf: number } } };
  expect(line.tests.cap).toMatchObject({ clip: "ci", model: MODEL, wer_pct: Math.round(run.werPct * 1000) / 1000 });
  // Readable at the phone width: no sideways scroll.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  if (SHOTS) {
    // The page scrolls inside .diag: a tall viewport shows the whole panel in one picture.
    await page.setViewportSize({ width: page.viewportSize()!.width, height: 2000 });
    await panel.screenshot({ path: join(SHOTS, `cap-done-${info.project.name}.png`) });
  }
});
