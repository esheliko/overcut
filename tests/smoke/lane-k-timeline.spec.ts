import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { originShift } from "./timeline-geometry";

/** M5 lane K: "Move earlier / Move later" in the timeline's More list (one tap, one undo step) and one volume for every selected sound. Needs a build with the engine. */
const FIX = resolve("crates/media/tests/fixtures");

async function twoClips(page: Page) {
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.getByTestId("media-input").setInputFiles([resolve(FIX, "h264_aac.mp4"), resolve(FIX, "flash_click.mp4")]);
  await expect(page.locator("#tl-summary")).toContainText("2 clips", { timeout: 30_000 });
}

async function undo(page: Page) {
  if (page.viewportSize()!.width < 720) await page.getByTestId("pb-undo-btn").click(); else await page.keyboard.press("Control+z");
}

async function pickFirst(page: Page) {
  const cv = page.getByTestId("timeline-canvas");
  const box = (await cv.boundingBox())!;
  const x = box.x + 48 + (await originShift(page)) + 30, y = box.y + 56; // 30 px into the first clip
  if (page.viewportSize()!.width < 720) await page.touchscreen.tap(x, y); else await page.mouse.click(x, y);
  await expect(page.getByTestId("tl-selected")).toHaveCount(1);
}

test("More > Move later swaps the selected clip with its neighbour, is refused at the end, and one Undo puts it back", async ({ page }) => {
  await twoClips(page);
  await pickFirst(page);
  await page.getByTestId("tl-more").click();
  await expect(page.getByTestId("tl-move-earlier")).toBeDisabled();
  await page.getByTestId("tl-move-later").click();
  await page.getByTestId("tl-more").click();
  await expect(page.getByTestId("tl-move-later")).toBeDisabled();
  await expect(page.getByTestId("tl-move-earlier")).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("pb-undo-btn")).toHaveAttribute("aria-label", /Undo/); // one step: the swap
  await undo(page);
  await page.getByTestId("tl-more").click();
  await expect(page.getByTestId("tl-move-later")).toBeEnabled();
  await expect(page.getByTestId("tl-move-earlier")).toBeDisabled();
});

test("More > Volume 50% sets the level of the selected clip's sound in one undo step", async ({ page }) => {
  await twoClips(page);
  await pickFirst(page);
  await page.getByTestId("tl-more").click();
  await page.getByTestId("tl-volume-50").click();
  await expect(page.getByTestId("pb-undo-btn")).toHaveAttribute("aria-label", "Undo Volume 50%");
  await undo(page);
  await expect(page.getByTestId("pb-undo-btn")).not.toHaveAttribute("aria-label", "Undo Volume 50%"); // ONE step undid it (the import is next)
});
