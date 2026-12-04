import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/**
 * T1-10 (UX-08) guided first edit, `docs/features/onboarding.md`. Automated browsers never see the guide unless they opt in with
 * `localStorage["overcut.guide"] = "on"` (every other smoke test keeps its first screen); `done` / `skipped` win over the opt-in.
 */
const OPT_IN = () => { if (!localStorage.getItem("overcut.guide")) localStorage.setItem("overcut.guide", "on"); };

async function ready(page: Page) {
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
}

/** The card is on screen, inside the viewport, not over the ring around its target, and the page does not scroll sideways. */
async function placed(page: Page, step: string) {
  const guide = page.getByTestId("guide");
  await expect(guide).toHaveAttribute("data-step", step);
  await expect(guide).toBeVisible();
  await expect.poll(async () => page.evaluate(() => {
    const c = document.querySelector('[data-testid="guide"]')!.getBoundingClientRect();
    const ring = document.querySelector('[data-testid="guide-ring"]')?.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const inView = c.left >= 0 && c.right <= vw && c.top >= 0 && c.bottom <= innerHeight;
    const clear = !ring || c.right <= ring.left || ring.right <= c.left || c.bottom <= ring.top || ring.bottom <= c.top;
    const noScroll = document.documentElement.scrollWidth <= vw;
    return `${inView}/${clear}/${!!ring}/${noScroll}`;
  }), { timeout: 5_000 }).toBe("true/true/true/true");
}

async function axeClean(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined))));
  const r = await new AxeBuilder({ page }).include('[data-testid="guide"]').withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
}

/** To the projects home once the first-start project has settled. A press in the first second after start is taken back (the start-up open
 *  lands after it; reported to the M3 ledger as a finding, not fixed here), so the test waits that second out. */
async function toHome(page: Page) {
  await expect(page.getByTestId("save-state")).toHaveAttribute("data-state", "saved", { timeout: 20_000 });
  await page.waitForTimeout(1_500);
  await page.getByTestId("topbar-projects").click();
  await expect(page.getByTestId("projects-home")).toBeVisible();
}

/** Keyboard only: from the focused card, Tab to Next and press Enter. */
async function nextByKeyboard(page: Page) {
  await expect(page.getByTestId("guide")).toBeFocused();
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Tab");
    if (await page.getByTestId("guide-next").evaluate((el) => el === document.activeElement)) break;
  }
  await expect(page.getByTestId("guide-next")).toBeFocused();
  await page.keyboard.press("Enter");
}

test("guided first edit on the sample: five steps anchored to real controls, then an export; a second run shows no guide", async ({ page }, info) => {
  test.setTimeout(150_000);
  const phone = info.project.name === "phone";
  await page.addInitScript(OPT_IN);
  await page.addInitScript(() => { delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker; });
  await page.goto("/");
  await ready(page);
  const guide = page.getByTestId("guide");

  // 1. Start: next to the Import tile, focus on the card; the sample loads through the normal import.
  await placed(page, "start");
  await expect(guide).toBeFocused();
  await expect(guide).toHaveAccessibleName("Make your first video");
  await axeClean(page);
  await page.getByTestId("guide-action").click();
  await expect(page.locator("#tl-summary")).toContainText(/clip/, { timeout: 20_000 });

  // 2. Shorter: a real trim (keyboard: playhead forward, select all, trim the end to the playhead) moves the guide on by itself.
  await placed(page, "trim");
  await expect(guide).toBeFocused();
  const slider = page.getByRole("slider", { name: "Playhead position" });
  await slider.focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press("Shift+ArrowRight");
  await expect.poll(async () => Number(await slider.getAttribute("aria-valuenow"))).toBeGreaterThan(0);
  await page.keyboard.press("Control+a");
  await page.keyboard.press("BracketRight");

  // 3. Music: the sample bed lands on its own track and is selected; the card then points at its Volume, which is lowered.
  await placed(page, "music");
  await page.getByTestId("guide-action").click();
  await expect(guide.getByRole("heading")).toHaveText("Turn the music down", { timeout: 20_000 });
  const volume = page.locator('[data-guide="volume"]');
  await expect(volume).toBeVisible();
  await placed(page, "music");
  await volume.fill("40"); // the guide moves on as soon as the volume is below 100 %

  // 4. Title: the Text tool, then "add".
  await placed(page, "title");
  if (phone) await page.getByTestId("strip-text").click();
  else await page.getByRole("navigation", { name: /tools/i }).getByRole("button", { name: "Text" }).click();
  await page.getByTestId("text-add").click();

  // 5. Export: the card points at the Export button; pressing it ends the guide, the export runs to a saved file.
  await placed(page, "export");
  await axeClean(page);
  await page.getByTestId("export-open").click();
  await expect(guide).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("overcut.guide"))).toBe("done");
  await page.getByTestId("export-go").click();
  await expect(page.getByTestId("export-done")).toBeVisible({ timeout: 90_000 });
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-save").click()]);
  expect(download.suggestedFilename()).toMatch(/\.(mp4|webm)$/);
  await page.getByTestId("export-done-close").click();

  // Second run: a new empty project after a reload, no guide.
  await page.reload();
  await ready(page);
  await toHome(page);
  await page.getByTestId("projects-new").click();
  await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 20_000 });
  await page.waitForTimeout(500);
  await expect(guide).toHaveCount(0);
});

test("skip works from every step (Esc, Skip, close), keyboard only, and never comes back; automation without the opt-in sees no guide", async ({ browser }, info) => {
  test.setTimeout(150_000);
  const opts = { viewport: info.project.use.viewport!, hasTouch: info.project.use.hasTouch, isMobile: info.project.use.isMobile, baseURL: info.project.use.baseURL };
  {
    const ctx = await browser.newContext(opts);
    const page = await ctx.newPage();
    await page.goto("/");
    await ready(page);
    await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 20_000 });
    await page.waitForTimeout(500);
    await expect(page.getByTestId("guide")).toHaveCount(0);
    await ctx.close();
  }
  const ways = ["Escape", "guide-skip", "guide-close"] as const;
  for (let at = 0; at < 5; at++) {
    const ctx = await browser.newContext(opts);
    const page = await ctx.newPage();
    await page.addInitScript(OPT_IN);
    await page.goto("/");
    await ready(page);
    const guide = page.getByTestId("guide");
    await expect(guide).toBeVisible({ timeout: 20_000 });
    for (let i = 0; i < at; i++) await nextByKeyboard(page);
    await placed(page, ["start", "trim", "music", "title", "export"][at]!);
    await expect(guide).toBeFocused();
    const way = ways[at % ways.length]!;
    if (way === "Escape") await page.keyboard.press("Escape");
    else await page.getByTestId(way).click();
    await expect(guide).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem("overcut.guide"))).toBe("skipped");
    await page.reload();
    await ready(page);
    await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 20_000 });
    await page.waitForTimeout(500);
    await expect(guide).toHaveCount(0);
    await ctx.close();
  }
});

test("at 320 px the card fits without sideways scroll and keeps clear of the Import tile", async ({ browser }, info) => {
  test.skip(info.project.name !== "phone", "one narrow run is enough");
  const ctx = await browser.newContext({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true, baseURL: info.project.use.baseURL });
  const page = await ctx.newPage();
  await page.addInitScript(OPT_IN);
  await page.goto("/");
  await ready(page);
  await placed(page, "start");
  await ctx.close();
});

test("the projects home's Try the sample opens a new project with the sample clip", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("overcut.guide", "skipped"));
  await page.goto("/");
  await ready(page);
  await toHome(page);
  await page.getByTestId("projects-sample").click();
  await expect(page.locator("#tl-summary")).toContainText(/clip/, { timeout: 20_000 });
  await expect(page.getByTestId("guide")).toHaveCount(0);
});
