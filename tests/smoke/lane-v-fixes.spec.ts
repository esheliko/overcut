import { expect, test } from "@playwright/test";
import { resolve } from "node:path";
import type { Page } from "@playwright/test";

/** M5 lane V (FP5-10): a new adjustment layer that would be a sliver at the current zoom is zoomed to, so it can be seen and grabbed. */
const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4");
const cmd = (page: Page, detail: object) => page.evaluate((d) => window.dispatchEvent(new CustomEvent("overcut:command", { detail: d })), detail);

test("a new adjustment layer narrower than 90 px zooms to itself", async ({ page }) => {
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await page.getByRole("button", { name: /^Media/ }).first().click().catch(() => undefined);
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
  const cv = page.getByTestId("timeline-canvas");
  const pps = async () => Number(await cv.getAttribute("data-pps"));
  for (let i = 0; i < 30; i++) await cmd(page, { c: "zoom", how: "out" });
  await expect.poll(pps).toBeLessThan(16); // 5 s would be under 80 px
  const small = await pps();
  await cmd(page, { c: "addAdjustment" });
  await expect.poll(pps, { timeout: 5_000 }).toBeGreaterThan(small * 3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
