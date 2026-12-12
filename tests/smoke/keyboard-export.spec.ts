import { resolve } from "node:path";
import { expect, focused, openBare, pickFiles, tabTo, test } from "./keyboard-only";
import { copied, shared, stubShare } from "./share-stubs";

/**
 * M3 T1-11 / B-04 (BD-7), keyboard only (desktop 1280x800): open Export with the keyboard, the dialog starts on its first control (not the heading),
 * choose a format (Advanced, arrow keys in the chip row), switch Burn in subtitles off and on, start, save the video and the .srt sidecar.
 */
const CLIP = resolve("crates/media/tests/fixtures/flash_click.mp4");
const SRT = "1\n00:00:00,000 --> 00:00:00,800\nHello world\n";

test.skip(({ isMobile }) => isMobile, "desktop keyboard journey (the phone project has no keyboard)");

test("export: first control focused, format, burn-in, start, save video and sidecar", async ({ page }) => {
  test.setTimeout(180_000);
  await openBare(page);
  await pickFiles(page, CLIP, "ControlOrMeta+I");
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  await pickFiles(page, { name: "film.srt", mimeType: "application/x-subrip", buffer: Buffer.from(SRT, "utf8") }, "ControlOrMeta+I");
  await expect(page.locator("#tl-summary")).toContainText("2 clips");

  // Focus is in the cue's words now: Shift+Tab back to the top bar's Export button.
  await tabTo(page, page.getByTestId("export-open"), 60, "Shift+Tab");
  await page.keyboard.press("Enter");
  const dialog = page.getByTestId("export-dialog");
  await expect(dialog).toBeVisible();
  // Opens on its first control, not the heading (BD-7).
  await expect(page.getByTestId("export-kind-video")).toBeFocused();
  // Few Tabs to the Export button (was 8 from the heading). EP-19: the size and frame-rate rows are on the first screen now, one Tab stop each.
  const go = page.getByTestId("export-go");
  await expect(go).toBeEnabled({ timeout: 20_000 });
  expect(await tabTo(page, go, 10)).toBeLessThanOrEqual(8);

  // Format: open Advanced, arrows move the choice in the Format row (a radio group, one Tab stop).
  const adv = page.getByTestId("export-adv").locator("summary");
  await tabTo(page, adv, 10, "Shift+Tab");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("export-adv")).toHaveAttribute("open", "");
  const formats = page.getByTestId("export-format");
  await tabTo(page, formats.getByRole("radio", { checked: true }), 20);
  const f0 = await formats.getAttribute("data-value");
  const n = await formats.getByRole("radio").count();
  if (n > 1) {
    await page.keyboard.press("ArrowRight");
    await expect(formats).not.toHaveAttribute("data-value", f0 ?? "");
    await page.keyboard.press("ArrowLeft");
    await expect(formats).toHaveAttribute("data-value", f0 ?? "");
  }

  // Burn in subtitles: a switch, Space flips it.
  const burn = page.getByTestId("export-burn");
  await tabTo(page, burn, 30, "Shift+Tab");
  await expect(burn).toBeChecked();
  await page.keyboard.press("Space");
  await expect(burn).not.toBeChecked();
  await page.keyboard.press("Space");
  await expect(burn).toBeChecked();

  // Start, then save the video and the sidecar with Enter.
  await tabTo(page, go, 30);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("export-done")).toBeVisible({ timeout: 120_000 });
  expect(await focused(dialog)).toBe(true); // focus stays in the dialog (its heading)
  await tabTo(page, page.getByTestId("export-save"), 20);
  const [video] = await Promise.all([page.waitForEvent("download"), page.keyboard.press("Enter")]);
  expect(video.suggestedFilename()).toMatch(/\.(mp4|webm|mov)$/);
  await tabTo(page, page.getByTestId("export-sidecar-srt"), 20);
  const [side] = await Promise.all([page.waitForEvent("download"), page.keyboard.press("Enter")]);
  expect(side.suggestedFilename()).toMatch(/\.srt$/);
  // Esc closes the dialog and focus goes back to the Export button.
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("export-open")).toBeFocused();
});

/** M3 T2-07 (AU-12), keyboard only: choose "Sound only", move through the audio formats with the arrow keys, export and save the sound. */
test("export: Sound only with the keyboard, format by arrows, save the audio file", async ({ page }) => {
  test.setTimeout(120_000);
  await openBare(page);
  await pickFiles(page, CLIP, "ControlOrMeta+I");
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  await tabTo(page, page.getByTestId("export-open"), 60, "Shift+Tab");
  await page.keyboard.press("Enter");
  const dialog = page.getByTestId("export-dialog");
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId("export-kind-video")).toBeFocused();
  await tabTo(page, page.getByTestId("export-kind-audio"), 4);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("export-audio")).toBeVisible({ timeout: 20_000 });
  const formats = page.getByTestId("export-audio-format");
  await tabTo(page, formats.getByRole("radio", { checked: true }), 10);
  const f0 = await formats.getAttribute("data-value");
  await page.keyboard.press("ArrowRight");
  await expect(formats).not.toHaveAttribute("data-value", f0 ?? "");
  const go = page.getByTestId("export-go");
  await tabTo(page, go, 20);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("export-done")).toBeVisible({ timeout: 60_000 });
  await tabTo(page, page.getByTestId("export-save"), 20);
  const [file] = await Promise.all([page.waitForEvent("download"), page.keyboard.press("Enter")]);
  expect(file.suggestedFilename()).toMatch(/\.(wav|flac|opus|m4a)$/);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

/** M3 T3-06 (EX-08), keyboard only: a still frame as PNG, then Copy and Share on the done card with Tab and Enter (share sheet and clipboard stubbed). */
test("export: a PNG still, then Copy and Share from the done card with the keyboard", async ({ page }) => {
  test.setTimeout(120_000);
  await stubShare(page);
  await openBare(page);
  await pickFiles(page, CLIP, "ControlOrMeta+I");
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  await tabTo(page, page.getByTestId("export-open"), 60, "Shift+Tab");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("export-dialog")).toBeVisible();
  await tabTo(page, page.getByTestId("export-kind-image"), 4);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("export-image")).toBeVisible({ timeout: 20_000 });
  const types = page.getByTestId("export-image-type");
  await tabTo(page, types.getByRole("radio", { checked: true }), 10);
  await page.keyboard.press("ArrowRight"); // Animated -> Still frame
  await expect(page.getByTestId("export-image-type-still")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("export-image-format")).toHaveAttribute("data-value", "still-png");
  await tabTo(page, page.getByTestId("export-go"), 20);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("export-done")).toBeVisible({ timeout: 60_000 });
  await tabTo(page, page.getByTestId("export-copy"), 10);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("export-note")).toHaveText("Copied. Paste it into a chat or a document.");
  expect((await copied(page))[0]).toMatchObject({ types: ["image/png"], type: "image/png" });
  await tabTo(page, page.getByTestId("export-share"), 10, "Shift+Tab");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("export-note")).toHaveText("Shared.");
  expect((await shared(page))[0]).toMatchObject({ type: "image/png", name: expect.stringMatching(/\.png$/) });
});
