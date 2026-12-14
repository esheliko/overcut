import { expect, test } from "@playwright/test";
import { resolve } from "node:path";

/** M5P-34: typing a clip's name in the command palette lists it; Enter selects it and moves the playhead there. */
const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4");
test("palette: a clip is found by its name and picked", async ({ page }) => {
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 30_000 });
  await page.getByTestId("preview-input").setInputFiles(CLIP);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  const selected = () => page.evaluate(() => (window as unknown as { __overcutStore: { getState(): { selection: Set<string> } } }).__overcutStore.getState().selection.size);
  expect(await selected()).toBe(0);
  await page.evaluate(() => window.dispatchEvent(new Event("overcut:palette"))); // the top-bar button is in the menu on a phone
  await page.getByTestId("palette-input").fill("h264_aac");
  await expect(page.getByTestId("pal-place-0")).toContainText("h264_aac.mp4");
  await expect(page.getByTestId("pal-place-1")).toHaveCount(0); // the linked sound is not a second hit
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("palette")).toBeHidden();
  await expect.poll(selected).toBeGreaterThan(0);
});
