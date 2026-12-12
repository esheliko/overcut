import { expect, test } from "@playwright/test";
import { resolve } from "node:path";
import { originShift } from "./timeline-geometry";
import { stripTool } from "./phone-tools"; // M5 B0-13: Edit, Crop, Replace, Extend, Detach, Group and Keyframe open from the strip's More

/** Phone: each value is one row (label | slider | number | reset | keyframe diamond); the diamond must not wrap to a line of its own. */
const FLASH = resolve("crates/media/tests/fixtures/flash_click.mp4");

test("phone: the keyframe diamond sits on the same row as its value, right after the number", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "phone only");
  await page.goto("/");
  await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 20_000 });
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(FLASH);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true");
  const box = (await page.getByTestId("timeline-canvas").boundingBox())!;
  await page.touchscreen.tap(box.x + (await originShift(page)) + 68, box.y + 56);
  await stripTool(page, "edit");
  // Poll: the sheet is still opening right after the tap.
  const offRow = async (key: string) => {
    const n = (await page.getByTestId(`insp-${key}`).boundingBox())!;
    const d = (await page.getByTestId(`insp-key-${key}`).boundingBox())!;
    return Math.abs(d.y + d.height / 2 - (n.y + n.height / 2));
  };
  // ...and right after the number and its unit (no empty reset slot between them).
  const gap = async (key: string) => {
    const n = (await page.getByTestId(`insp-${key}`).boundingBox())!;
    const d = (await page.getByTestId(`insp-key-${key}`).boundingBox())!;
    return d.x - (n.x + n.width);
  };
  for (const key of ["position_x", "position_y", "rotation", "opacity"]) await expect.poll(() => offRow(key), { message: key }).toBeLessThan(4);
  for (const key of ["position_x", "rotation", "opacity"]) expect(await gap(key), key).toBeLessThan(32);
  await page.getByTestId("insp-rotation").focus(); // a focused value rings the number box only, not the whole row
  if (process.env.SHOT) await page.waitForTimeout(800);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
});
