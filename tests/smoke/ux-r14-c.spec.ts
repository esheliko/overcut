import { expect, test } from "@playwright/test";
import { resolve } from "node:path";
import { originShift } from "./timeline-geometry";
import { stripTool } from "./phone-tools"; // M5 B0-13: Edit, Crop, Replace, Extend, Detach, Group and Keyframe open from the strip's More

/** UX r14 lane C: Details sections (slider + number, one undo per drag, per-section reset), the media bin's grid / list view and "On timeline" pill, the export dialog's preview frame and merged presets. */
const FLASH = resolve("crates/media/tests/fixtures/flash_click.mp4");
const UNDO = /^Undo( (?!recovery).+)?$/;

test("details sections: slider + number, a drag is one undo step, per-section reset, collapse", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  await page.goto("/");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 20_000 });
  const tools = page.getByRole("navigation", { name: "Tools" });
  if (phone) await tools.getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(FLASH);
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true");

  // Nothing selected: the project summary, never an empty column.
  if (!phone) await expect(page.getByTestId("insp-project-info")).toBeVisible();

  const box = (await page.getByTestId("timeline-canvas").boundingBox())!;
  const dg = await originShift(page);
  if (phone) await page.touchscreen.tap(box.x + dg + 68, box.y + 56);
  else await page.mouse.click(box.x + dg + 68, box.y + 56);
  if (phone) await stripTool(page, "edit");

  const opacity = page.getByTestId("insp-opacity");
  const slider = page.getByTestId("insp-slider-opacity");
  await expect(opacity).toHaveValue("100");
  await expect(slider).toBeVisible();
  // The section's reset appears only once something differs.
  await expect(page.getByTestId("insp-secreset-transform")).toBeDisabled();

  if (phone) {
    // Touch: a vertical swipe that starts on the slider scrolls the panel and edits nothing (owner report); a sideways drag moves the value, one undo step.
    await slider.scrollIntoViewIfNeeded();
    const b = (await slider.boundingBox())!;
    const cdp = await page.context().newCDPSession(page);
    const swipe = async (x0: number, y0: number, x1: number, y1: number) => {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: x0, y: y0 }] });
      for (let i = 1; i <= 10; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x0 + ((x1 - x0) * i) / 10, y: y0 + ((y1 - y0) * i) / 10 }] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    };
    const cy = b.y + b.height / 2;
    await swipe(b.x + b.width * 0.3, cy, b.x + b.width * 0.3 + 6, cy - 120);
    await expect(opacity).toHaveValue("100");
    await slider.scrollIntoViewIfNeeded();
    const c = (await slider.boundingBox())!;
    await swipe(c.x + c.width * 0.8, c.y + c.height / 2, c.x + c.width * 0.3, c.y + c.height / 2 + 3);
    await cdp.detach();
  } else {
    // A real pointer drag along the slider: many input events, one undo step.
    await slider.scrollIntoViewIfNeeded();
    const b = (await slider.boundingBox())!;
    await page.mouse.move(b.x + b.width - 4, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width * 0.5, b.y + b.height / 2, { steps: 12 });
    await page.mouse.move(b.x + b.width * 0.25, b.y + b.height / 2, { steps: 12 });
    await page.mouse.up();
  }
  await expect(opacity).not.toHaveValue("100");
  await expect(page.getByTestId("insp-secreset-transform")).toBeEnabled();

  // One undo returns the whole drag.
  if (phone) await page.getByRole("button", { name: "Close panel" }).click();
  await page.getByRole("button", { name: UNDO }).click();
  if (phone) await stripTool(page, "edit");
  await expect(opacity).toHaveValue("100");

  // Typing in the number moves the slider; the section reset puts both back.
  await opacity.fill("40");
  await expect(slider).toHaveValue("40");
  await page.getByTestId("insp-secreset-transform").click();
  await expect(opacity).toHaveValue("100");

  // Sections collapse and the choice is kept.
  const transform = page.getByTestId("insp-sec-transform").getByRole("button", { name: "Transform" });
  await expect(transform).toHaveAttribute("aria-expanded", "true");
  await transform.click();
  await expect(transform).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByTestId("insp-position_x")).toHaveCount(0);
  await transform.click();
  await expect(page.getByTestId("insp-position_x")).toBeVisible();
});

test("media bin: grid and list view, the On timeline pill", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  await page.goto("/");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  const tools = page.getByRole("navigation", { name: "Tools" });
  if (phone) await tools.getByRole("button", { name: "Media" }).click();
  // The empty state names the formats it takes.
  await expect(page.getByTestId("import-empty")).toContainText("MP4");
  await page.getByTestId("media-input").setInputFiles(FLASH);
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
  if (phone) await tools.getByRole("button", { name: "Media" }).click();
  await expect(page.getByTestId("bin-item")).toHaveCount(1);
  await expect(page.getByTestId("bin-on-timeline")).toBeVisible();
  await expect(page.getByTestId("bin-on-timeline")).toContainText("On the timeline");
  const toggle = page.getByTestId("bin-view-toggle"); // pressed = list
  if (phone) { // M5 B0-10 (stale: every size opened on the grid): a phone opens on the list, whole names; the grid is one tap away
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await toggle.click();
  }
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  const gridH = (await page.getByTestId("bin-item").boundingBox())!.height;
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".bin-list[data-view='list']")).toBeVisible();
  const listH = (await page.getByTestId("bin-item").boundingBox())!.height;
  expect(listH).toBeLessThan(gridH);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await toggle.click();
  await expect(page.locator(".bin-list[data-view='grid']")).toBeVisible();
});

test("export dialog: preview frame, prominent size, merged presets, Export always visible", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  await page.goto("/");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(FLASH);
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true");
  await page.getByTestId("export-open").click();
  await expect(page.getByTestId("export-frame")).toBeVisible();
  await expect(page.getByTestId("export-estimate")).toContainText(/Up to about .* (MB|KB)/);
  // Presets that give the same file are one tile; the tile names the others, and every preset is still reachable.
  const tiles = await page.locator(".export-chip-choice").count();
  expect(tiles).toBeGreaterThan(1);
  const same = page.getByTestId("export-same-original");
  if (tiles < 8) await expect(same).toBeVisible();
  // The primary button is on screen without scrolling.
  const go = page.getByTestId("export-go");
  await expect(go).toBeInViewport({ ratio: 1 });
});
