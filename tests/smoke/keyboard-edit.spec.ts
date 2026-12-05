import type { Page } from "@playwright/test";
import { resolve } from "node:path";
import { clipCount, expect, openBare, pickFiles, tabTo, test, tracks } from "./keyboard-only";

/**
 * M3 T1-11 / B-04, keyboard only (desktop 1280x800): skip link, import, add to timeline, select / trim / split / move / delete a clip, undo / redo,
 * play / pause / seek. No pointer call at all (keyboard-only.ts fails the test on one).
 */
const FIX = resolve("crates/media/tests/fixtures");
const playhead = (page: Page) => page.evaluate(() => (window as unknown as { __overcutStore: { getState(): { playhead: number } } }).__overcutStore.getState().playhead);

test.skip(({ isMobile }) => isMobile, "desktop keyboard journey (the phone project has no keyboard)");

test("skip link is the first Tab stop, visible on focus, and lands on the timeline (B-04)", async ({ page }) => {
  await openBare(page);
  const skip = page.getByTestId("skip-timeline");
  await page.keyboard.press("Tab");
  await expect(skip).toBeFocused();
  const box = (await skip.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0); // on screen while focused
  expect(box.height).toBeGreaterThanOrEqual(44);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("timeline-canvas")).toBeFocused(); // 1 Tab from load (acceptance: <= 3)
  // Not focused, it is off screen.
  expect(((await skip.boundingBox())?.y ?? -1) + ((await skip.boundingBox())?.height ?? 0)).toBeLessThanOrEqual(0);
});

test("import, add to the timeline, select, trim, split, move, delete, undo/redo, play/pause/seek", async ({ page }) => {
  await openBare(page);
  // Import from the media panel: focus lands on the new card, not on "Collapse Media" (B-04).
  await tabTo(page, page.getByTestId("import-empty"));
  await pickFiles(page, resolve(FIX, "flash_click.mp4"));
  const card = page.getByTestId("bin-item").first();
  await expect(card).toBeFocused({ timeout: 20_000 });
  const before = await clipCount(page);
  await page.keyboard.press("Enter"); // Enter on a card adds it to the timeline
  await expect.poll(() => clipCount(page)).toBeGreaterThan(before);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  const n0 = await clipCount(page);

  // Timeline: Alt+T, Enter picks the clip under the playhead.
  await page.keyboard.press("Alt+T");
  await expect(page.getByTestId("timeline-canvas")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("tl-selected")).toContainText("1 clip");

  // Seek: Home, then Alt+Shift+Arrow (30 frames; plain arrows move the selection while a clip is selected).
  await page.keyboard.press("Home");
  await page.keyboard.press("Alt+Shift+ArrowRight");
  await expect.poll(() => playhead(page)).toBeGreaterThan(0.5);
  // Trim the end back a frame twice, then the start forward once.
  const v1 = async () => (await tracks(page)).find((t) => t.kind === "video")!.clips[0]!;
  const d0 = (await v1()).duration;
  await page.keyboard.press("Alt+Comma");
  await page.keyboard.press("Alt+Comma");
  await expect.poll(async () => (await v1()).duration).toBeLessThan(d0);
  // Split at the playhead (1 s): one more clip per linked track.
  await page.keyboard.press("S");
  await expect.poll(() => clipCount(page)).toBeGreaterThan(n0);
  const n1 = await clipCount(page);
  // Undo / redo the split.
  await page.keyboard.press("ControlOrMeta+Z");
  await expect.poll(() => clipCount(page)).toBe(n0);
  await page.keyboard.press("ControlOrMeta+Shift+Z");
  await expect.poll(() => clipCount(page)).toBe(n1);
  // Move: select the second piece (ArrowRight with a selection), nudge it a frame later with Period.
  await page.keyboard.press("Escape");
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("tl-selected")).toContainText("1 clip");
  const lastStart = async () => Math.max(...(await tracks(page)).find((t) => t.kind === "video")!.clips.map((c) => c.start));
  const s0 = await lastStart();
  await page.keyboard.press("Period");
  await expect.poll(lastStart).toBeGreaterThan(s0);
  // Delete it.
  await page.keyboard.press("Delete");
  await expect.poll(() => clipCount(page)).toBeLessThan(n1);
  await page.keyboard.press("ControlOrMeta+Z");
  await expect.poll(() => clipCount(page)).toBe(n1);

  // Play / pause with Space, from the timeline.
  await page.keyboard.press("Home");
  await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await page.waitForTimeout(400);
  await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();
  expect(await playhead(page)).toBeGreaterThan(0);
});
