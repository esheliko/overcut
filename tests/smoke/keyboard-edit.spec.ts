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
  await page.keyboard.press("Home"); // adding from a card leaves the playhead at the new clip's end (audit 6, K6)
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

test("FD-7: Import is at most 8 Tabs away; Alt+1..7 open the panels with focus inside; the rail is one Tab stop with arrow keys", async ({ page }) => {
  await openBare(page);
  // Skip link, Projects, the name, Commands, Theme, Menu, the rail (one stop), Import: the rail's five tools and the empty search used to add six.
  expect(await tabTo(page, page.getByTestId("import-empty"), 8)).toBeLessThanOrEqual(8);
  await pickFiles(page, resolve(FIX, "flash_click.mp4"));
  await expect(page.getByTestId("bin-item").first()).toBeFocused({ timeout: 20_000 });
  const rail = page.getByRole("navigation", { name: "Tools" });
  const inPanel = (sel: string) => page.evaluate((sel) => !!document.activeElement?.closest(sel), sel);
  // From the timeline, each key opens its panel and focus lands in it (the audit counted 60 Shift+Tabs from the timeline to the Audio rail button).
  for (const [key, name, testid] of [["Alt+2", "Audio", "audio-tool"], ["Alt+3", "Text", "text-tool"], ["Alt+4", "Captions", "captions-run"], ["Alt+5", "Audio", "panel-tool"]] as const) { // full UX pass: Audio leads with Add music; Voice-over (Alt+5) opens inside Audio, which stays pressed
    await page.keyboard.press("Alt+T");
    await expect(page.getByTestId("timeline-canvas")).toBeFocused();
    await page.keyboard.press(key);
    await expect(rail.getByRole("button", { name })).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => inPanel(`[data-testid="${testid}"], [data-testid="panel-tool"] [data-testid="${testid}"]`), `${key} puts focus in ${name}`).toBe(true);
  }
  // Effects (Alt+7, M4 UX-2): its panel opens with focus inside.
  await page.keyboard.press("Alt+T");
  await page.keyboard.press("Alt+7");
  await expect(rail.getByRole("button", { name: "Effects" })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => inPanel('[data-testid="panel-tool"]')).toBe(true);
  // Details (Alt+6) with a clip selected: focus in the docked Details column.
  await page.keyboard.press("Alt+T");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Alt+6");
  await expect.poll(() => inPanel('[data-testid="panel-inspector"]')).toBe(true);
  // Media last: with media in the bin, focus lands in its search field (a text field: Alt+T does nothing there, by design).
  await page.keyboard.press("Alt+T");
  await page.keyboard.press("Alt+1");
  await expect(rail.getByRole("button", { name: "Media" })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => inPanel('[data-testid="panel-tool"]')).toBe(true);
  await page.keyboard.press("Tab"); // out of the search field
  // The rail: one Tab stop (the open tool), arrows move, Home / End jump, Enter opens.
  await page.keyboard.press("Alt+T");
  await expect(page.getByTestId("timeline-canvas")).toBeFocused();
  await tabTo(page, rail.getByRole("button", { name: "Media" }), 80, "Shift+Tab");
  expect(await rail.getByRole("button").evaluateAll((bs) => bs.filter((b) => (b as HTMLElement).tabIndex === 0).length)).toBe(1);
  await page.keyboard.press("End");
  await expect(rail.getByRole("button", { name: "Effects" })).toBeFocused(); // M4 UX-2: Effects is the rail's last tool on a wide screen
  await page.keyboard.press("ArrowDown"); // wraps
  await expect(rail.getByRole("button", { name: "Media" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(rail.getByRole("button", { name: "Text" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(rail.getByRole("button", { name: "Text" })).toHaveAttribute("aria-pressed", "true");
  // The keys are registry commands: listed in the palette with their key.
  await page.keyboard.press("ControlOrMeta+K");
  await page.keyboard.type("open the text panel");
  await expect(page.getByTestId("palette").getByText("Alt+3")).toBeVisible();
  await page.keyboard.press("Escape");
});

test("P-03: Ctrl/Cmd+K opens the palette right after focus leaves a Details field (onto the colour well), and from a field", async ({ page }) => {
  await openBare(page);
  await pickFiles(page, resolve(FIX, "flash_click.mp4"), "ControlOrMeta+I");
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  await page.keyboard.press("Alt+3");
  await expect(page.getByTestId("text-add")).toBeFocused();
  await page.keyboard.press("Enter");
  const size = page.getByTestId("text-size");
  await tabTo(page, size, 20);
  await page.keyboard.press("Tab"); // Size's slider (editing polish O12)
  await page.keyboard.press("Tab"); // then the text's colour well, an <input type=color>: it used to swallow every global key
  expect(await page.evaluate(() => (document.activeElement as HTMLInputElement | null)?.type)).toBe("color");
  await page.keyboard.press("ControlOrMeta+K");
  await expect(page.getByTestId("palette-input")).toBeFocused();
  await page.keyboard.press("Escape");
  // From inside a text field too (the palette's chord types nothing).
  await tabTo(page, size, 20, "Shift+Tab");
  await page.keyboard.press("ControlOrMeta+K");
  await expect(page.getByTestId("palette-input")).toBeFocused();
  await page.keyboard.press("Escape");
});
