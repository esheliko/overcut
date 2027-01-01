import { expect, test } from "@playwright/test";
import { resolve } from "node:path";

/**
 * Impatient-persona pass (2027-01-01): on a first visit over a slow connection the preview's renderer (the engine's drawing build, about 2 MB
 * compressed) arrives 10-25 s after the rest of the app, and an imported clip showed a black picture with no word why. Now the stage says
 * "Getting the picture ready…" until the renderer is up, and the usage log notes when the picture was ready.
 * The drawing build is held back here by size: it is the larger of the two engine builds (about 7.5 MB; the engine itself is about 3.3 MB).
 */
const CLIP = resolve("tests/fixtures/solid-red.mp4");
test.use({ serviceWorkers: "block" });

test("the picture says it is getting ready while the renderer loads, then shows the clip", async ({ page, context }) => {
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  let heldOne = false;
  await context.route(/app_wasm_bg-[^/]*\.wasm$/, async (route) => {
    const res = await route.fetch();
    const body = await res.body();
    if (body.length > 5_000_000) { heldOne = true; await held; }
    await route.fulfill({ response: res, body });
  });
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 30_000 });
  await page.getByTestId("preview-input").setInputFiles(CLIP);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  await expect(page.getByTestId("preview-waiting")).toBeVisible();
  await expect(page.getByTestId("preview-waiting")).toContainText("Getting the picture ready");
  expect(heldOne).toBe(true);
  release();
  await expect(page.getByTestId("preview-waiting")).toHaveCount(0, { timeout: 30_000 });
  // The usage log keeps when the picture was ready (written within 5 s).
  await expect.poll(() => page.evaluate(() => /"ready","preview-(webgpu|webgl2|gpu)",\d+/.test(localStorage.getItem("overcut.usage.visits") ?? "")), { timeout: 10_000 }).toBe(true);
});

test("a device that is already drawing never shows the note", async ({ page }) => {
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 30_000 });
  // The renderer is up before the import (nothing held): the note must not appear.
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem("overcut.renderer") !== null), { timeout: 20_000 }).toBe(true); // recordRenderer: the renderer is up
  await page.getByTestId("preview-input").setInputFiles(CLIP);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  await expect(page.getByTestId("preview-waiting")).toHaveCount(0);
});
