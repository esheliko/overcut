import { expect, test } from "@playwright/test";
import { resolve } from "node:path";

/**
 * M5 lane AL (real home videos): messy family-phone media keep their picture the right way up everywhere a person sees it.
 * The full zoo (rotated iPhone clips, HEVC, VFR, 4K, 48 MP EXIF photos, voice notes) runs by hand: /mnt/project-files/m5/wave8/al/.
 */
const FIX = resolve("crates/media/tests/fixtures");

test("a phone clip stored on its side gets an upright card in the media bin", async ({ page }) => {
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 30_000 });
  await page.getByTestId("preview-input").setInputFiles(`${FIX}/rotated90.mp4`); // coded 160x120 with a "turn 90" flag: shown 120x160
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  const poster = page.getByTestId("bin-item").first().locator("img").first();
  await expect.poll(() => poster.evaluate((i: HTMLImageElement) => (i.complete ? i.naturalWidth / Math.max(1, i.naturalHeight) : 0)), { timeout: 20_000 }).toBeGreaterThan(0);
  // The poster is portrait like the clip, not the coded landscape frame lying on its side.
  expect(await poster.evaluate((i: HTMLImageElement) => i.naturalWidth / i.naturalHeight)).toBeCloseTo(120 / 160, 1);
});
