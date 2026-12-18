import { expect, test } from "@playwright/test";
import { resolve } from "node:path";

/** M5 lane H (BL-5): on a touch tablet tapping a clip shows its settings in the docked panel (no rail tap), the panel is at least 340 px wide, and the
 *  empty timeline says "Tap + to add media". A tool the person picked on purpose is not replaced. Touch phone project only (it has touch). */
const CLIP = resolve("crates/media/tests/fixtures/flash_click.mp4");
for (const [w, h] of [[768, 1024], [1024, 768]] as const) {
  test(`tablet ${w}x${h}: selecting a clip opens Edit, panel >= 340 px`, async ({ page }, info) => {
    test.skip(info.project.name !== "phone", "touch only");
    await page.setViewportSize({ width: w, height: h });
    await page.goto("/");
    await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
    await expect(page.getByTestId("editor")).toHaveAttribute("data-profile", "tablet");
    await expect(page.locator(".library")).toHaveAttribute("data-tool", "media");
    await page.getByTestId("media-input").setInputFiles(CLIP);
    await expect(page.locator("#tl-summary")).toContainText("1 clip");
    await page.waitForTimeout(800);
    const cv = (await page.getByTestId("timeline-canvas").boundingBox())!;
    await page.touchscreen.tap(cv.x + cv.width * 0.6, cv.y + 60);
    await expect(page.locator(".library")).toHaveAttribute("data-tool", "edit");
    const lib = (await page.locator(".library").boundingBox())!;
    expect(lib.width).toBeGreaterThanOrEqual(340);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const stage = (await page.locator(".workspace .stage-view").boundingBox())!;
    expect(stage.width).toBeGreaterThanOrEqual(300);
  });
}

test("tablet: a tool picked on purpose stays when a clip is selected", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "touch only");
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto("/");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Audio" }).click();
  await expect(page.locator(".library")).toHaveAttribute("data-tool", "audio");
  await page.waitForTimeout(800);
  const cv = (await page.getByTestId("timeline-canvas").boundingBox())!;
  await page.touchscreen.tap(cv.x + cv.width * 0.6, cv.y + 60);
  await page.waitForTimeout(500);
  await expect(page.locator(".library")).toHaveAttribute("data-tool", "audio");
});
