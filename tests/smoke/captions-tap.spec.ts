import { expect, test } from "@playwright/test";
import { resolve } from "node:path";

/**
 * C3-3 (`docs/features/captions.md` edge cases), phone only, 390x844 and 360x640: a tap on the Captions strip right after an import (without waiting
 * for the "1 file imported" announcement) opens the Captions sheet every time, and the sheet is still open once the import has finished.
 * Before, the end of the import closed whatever sheet was open (meant for the Media sheet), so the FTU spec had to wait for the announcement.
 */
const CLIP = resolve("tests/fixtures/speech/ftu-clip.mp4"); // a video, as in the FTU journey

for (const size of [{ width: 390, height: 844 }, { width: 360, height: 640 }]) {
  test.describe(`${size.width}x${size.height}`, () => {
    test.use({ viewport: size });
    test("a tap on Captions right after import opens the sheet", async ({ page }, info) => {
      test.skip(info.project.name !== "phone", "the bottom tool strip is the phone layout");
      await page.goto("/?e2e=bare");
      await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
      await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
      await page.getByTestId("media-input").setInputFiles(CLIP);
      await page.getByTestId("strip-captions").click(); // at once: the import is still running
      await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
      await expect(page.getByTestId("captions-run")).toBeVisible({ timeout: 5_000 });
      await expect(page.getByRole("status").filter({ hasText: "1 file imported" })).toBeAttached({ timeout: 30_000 });
      await page.waitForTimeout(500); // anything the end of the import does has happened by now
      await expect(page.getByTestId("captions-run")).toBeVisible();
    });
  });
}
