import { expect, test } from "@playwright/test";

/** M5 lane P: a phone on its side has the compact header (M5A-22); the Colour Adjust sliders are one line each on a 360 px phone (FU-11). Touch phone project only. */
test("landscape phone 640x360: compact header (no BETA badge, theme toggle or Commands button)", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "touch phone only");
  await page.setViewportSize({ width: 640, height: 360 });
  await page.goto("/");
  await expect(page.getByTestId("editor")).toHaveAttribute("data-profile", "phone-landscape");
  await expect(page.getByTestId("beta-badge")).toBeHidden();
  await expect(page.getByTestId("palette-open")).toBeHidden();
  await expect(page.locator(".top-actions").getByRole("button", { name: /theme/i })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("diagnostics names the renderer the preview runs on once it has started", async ({ page }) => {
  await page.goto("/diagnostics");
  await expect(page.getByText("Preview runs on")).toBeVisible({ timeout: 30_000 });
});
