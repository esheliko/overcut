import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

/** M5F-1: a capped export is checked when it is done; over its cap it is made again once, and a file that still does not fit is never handed over as a fit. */
const FIX = resolve("crates/media/tests/fixtures");

async function ready(page: Page, cap: number, clip = "vp9_opus.webm", size: [number, number] = [160, 120]) {
  await page.addInitScript(({ capBytes, w, h }) => {
    delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker;
    // A custom choice with a tiny cap: 10 s of 720p cannot fit it at the lowest bitrate, so the encoder's result is over the cap whatever it does.
    if (!localStorage.getItem("overcut.export")) localStorage.setItem("overcut.export", JSON.stringify({ preset: "custom", custom: { width: w, height: h, fps: null, format: "auto", quality: "high", capBytes } }));
  }, { capBytes: cap, w: size[0], h: size[1] });
  await page.goto("/");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if ((page.viewportSize()?.width ?? 0) < 720) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(clip.endsWith(".mp4") ? resolve("tests/fixtures", clip) : resolve(FIX, clip));
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
}

test("a file over its cap is made again once, then offered as too big with Make it smaller", async ({ page }) => {
  test.setTimeout(180_000);
  await ready(page, 120_000, "longgop.mp4", [1280, 720]);
  // L-15: the "making it again" line is short-lived: poll for its first sighting.
  await page.evaluate(() => {
    (window as unknown as { __refit: boolean }).__refit = false;
    const t = setInterval(() => { if (document.querySelector('[data-testid="export-refit"]')) { (window as unknown as { __refit: boolean }).__refit = true; clearInterval(t); } }, 20);
  });
  await page.getByTestId("export-open").click();
  await page.getByTestId("export-go").click();
  await expect(page.getByTestId("export-done")).toBeVisible({ timeout: 120_000 });
  expect(await page.evaluate(() => (window as unknown as { __refit: boolean }).__refit)).toBe(true);
  const over = page.getByTestId("export-over-cap");
  await expect(over).toBeVisible();
  await expect(over).toContainText("120 KB");
  const first = await page.getByTestId("export-filesize").innerText();
  await page.getByTestId("export-make-smaller").click();
  await expect(page.getByTestId("export-done")).toBeVisible({ timeout: 120_000 });
  await expect(page.getByTestId("export-over-cap")).toBeVisible(); // still over the cap, and the choice to go smaller again is offered
  expect(await page.getByTestId("export-filesize").innerText()).not.toBe(first);
});

test("a file under its cap is handed over with no warning", async ({ page }) => {
  test.setTimeout(120_000);
  await ready(page, 16_000_000);
  await page.getByTestId("export-open").click();
  await page.getByTestId("export-go").click();
  await expect(page.getByTestId("export-done")).toBeVisible({ timeout: 90_000 });
  await expect(page.getByTestId("export-over-cap")).toHaveCount(0);
});

test("at the smallest size there is no Make it smaller, only the plain words", async ({ page }) => {
  test.setTimeout(120_000);
  await ready(page, 10_000);
  await page.getByTestId("export-open").click();
  await page.getByTestId("export-go").click();
  await expect(page.getByTestId("export-over-cap")).toBeVisible({ timeout: 90_000 });
  await expect(page.getByTestId("export-make-smaller")).toHaveCount(0);
});
