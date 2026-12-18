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

test("effects: the category chips are one tab stop, and a saved preset can be renamed", async ({ page }) => {
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await page.getByRole("button", { name: /^Media/ }).first().click().catch(() => undefined);
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
  await page.evaluate(() => { const s = (window as unknown as { __overcutStore: { getState(): { project: { sequences: { tracks: { kind: string; clips: { id: string }[] }[] }[] } }; setSelection(s: Set<string>): void } }).__overcutStore; s.setSelection(new Set([s.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!.id])); });
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Effects" }).click().catch(async () => page.getByRole("button", { name: /^Effects/ }).first().click());
  await page.getByTestId("fx-tab-effects").click();
  // One tab stop in the chip row: exactly one chip is in the tab order.
  await expect(page.getByTestId("fx-cat-all")).toBeVisible();
  const chips = page.locator('[data-testid="fx-picker-wrap"] .fx-cats button:not(.tp-find)');
  expect(await chips.evaluateAll((els) => els.filter((e) => (e as HTMLElement).tabIndex === 0).length)).toBe(1);
  await page.getByTestId("fx-cat-all").focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("fx-cat-popular").or(page.locator('[data-testid^="fx-cat-"]:not([data-testid="fx-cat-all"])').first())).toBeFocused();
  // Add an effect, save it as a preset, rename it.
  await page.getByTestId("fx-pick-overcut.colour-temperature").click();
  await page.getByTestId("fx-save-preset").click();
  await page.getByTestId("fx-preset-name").fill("Warm");
  await page.getByTestId("fx-preset-ok").click();
  await expect(page.getByTestId("fx-preset-Warm")).toBeVisible();
  await page.getByTestId("fx-preset-Warm").getByTestId("preset-rename").click();
  await page.getByTestId("preset-rename-field").fill("Sunny");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("fx-preset-Sunny")).toBeVisible();
  await expect(page.getByTestId("fx-preset-Warm")).toHaveCount(0);
  const b = (await page.getByTestId("fx-preset-Sunny").getByTestId("preset-rename").boundingBox())!;
  expect(b.height).toBeGreaterThanOrEqual(43.5);
});

test("the keyframe diamond says what it did in an effect (FT5-9)", async ({ page }) => {
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await page.getByRole("button", { name: /^Media/ }).first().click().catch(() => undefined);
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
  await page.evaluate(() => { const s = (window as unknown as { __overcutStore: { getState(): { project: { sequences: { tracks: { kind: string; clips: { id: string }[] }[] }[] } }; setSelection(s: Set<string>): void } }).__overcutStore; s.setSelection(new Set([s.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!.id])); });
  const live = page.locator('[data-announcer="polite"]');
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Effects" }).click().catch(async () => page.getByRole("button", { name: /^Effects/ }).first().click());
  await page.getByTestId("fx-tab-effects").click();
  await page.getByTestId("fx-pick-overcut.colour-temperature").click();
  const key = page.getByTestId(/^fx-key-overcut\.colour-temperature-0$/).or(page.locator('[data-testid^="fx-key-"]').first());
  await key.first().click();
  await expect(live).toContainText("keyframe added");
  await key.first().click();
  await expect(live).toContainText("keyframe removed");
});
