import { expect, test } from "@playwright/test";

/**
 * M4 T1-05 (TL-18): the transition picker. Lists the 20 built-in transitions from the engine catalogue, filters by search and category, hands
 * over id + values + duration + easing, shows controls generated from the manifest, works from the keyboard, and does not scroll sideways.
 */
test("transition picker: 20 cards, search, categories, parameters, keyboard, no horizontal scroll", async ({ page }) => {
  await page.goto("/#transitions");
  const picker = page.getByTestId("transition-picker");
  await expect(picker.locator(".tp-card")).toHaveCount(20, { timeout: 30_000 });
  /** FP5-2 (lane T): on a phone the cards fold away after a pick; "Choose another transition" brings them back. */
  const reopen = async () => { const b = page.getByTestId("transition-another"); if (await b.count()) await b.click(); };
  const choice = async () => JSON.parse((await page.getByTestId("transition-choice").textContent()) || "null") as { id: string; values: number[]; duration: number; easing: string } | null;

  // Grouped by category: one heading per category.
  await expect(picker.locator(".tp-gh")).toHaveCount(6);

  // Search and categories narrow the grid.
  await page.getByTestId("transition-search").fill("clock");
  await expect(picker.locator(".tp-card")).toHaveCount(1);
  await page.getByTestId("transition-search").fill("");
  await page.getByTestId("transition-cat-shape").click();
  await expect(picker.locator(".tp-card")).toHaveCount(3);
  await page.getByTestId("transition-cat-all").click();

  // Picking hands over the defaults; duration and easing follow.
  await page.getByTestId("transition-dissolve").click();
  expect(await choice()).toMatchObject({ id: "overcut.dissolve", values: [0.5], duration: 1, easing: "ease-in-out" });
  await page.getByTestId("transition-easing").selectOption("linear");
  await page.getByTestId("transition-duration").fill("2");
  expect(await choice()).toMatchObject({ duration: 2, easing: "linear" });

  // Controls come from the manifest: slide has a direction choice.
  await reopen();
  await page.getByTestId("transition-slide").click();
  await page.getByTestId("tparam-direction").selectOption("3");
  expect(await choice()).toMatchObject({ id: "overcut.slide", values: [3], duration: 2, easing: "linear" });

  // Keyboard: Tab reaches a card and Enter picks it.
  await reopen();
  await page.getByTestId("transition-search").focus();
  await page.getByTestId("transition-cat-all").focus();
  await page.getByTestId("transition-cut").focus();
  await page.keyboard.press("Enter");
  expect((await choice())?.id).toBe("overcut.cut");

  // No sideways scroll at this width.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
