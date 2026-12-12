import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { originShift } from "./timeline-geometry";
import { stripTool } from "./phone-tools";

/** UX r15 lane B: one import rule, the overlay picker, short error cards, honest format chips, the phone shell (strip order, Back, ratio tiles) and the portrait tablet. */
const FLASH = resolve("crates/media/tests/fixtures/flash_click.mp4"); // 3 s, picture + sound
const RED = resolve("crates/media/tests/fixtures/still_red.png");
const BLUE = resolve("crates/media/tests/fixtures/still_blue_portrait.jpg");

const boot = async (page: Page, url = "/") => {
  await page.goto(url);
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await expect(page.getByTestId("preview-import").or(page.getByTestId("import-empty")).or(page.getByTestId("import-more")).first()).toBeEnabled({ timeout: 20_000 });
};
const clips = async (page: Page) => Number(/(\d+) clip/.exec((await page.locator("#tl-summary").textContent()) ?? "")?.[1] ?? 0);

test("one import rule: the first import lands on the timeline, later ones in the bin with a toast whose action adds them", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  await boot(page);
  await page.getByTestId("media-input").setInputFiles(FLASH); // empty timeline: bin AND timeline
  await expect.poll(() => clips(page)).toBeGreaterThan(0);
  const before = await clips(page);
  if (phone) await expect(page.getByTestId("panel-tool")).toBeHidden(); // it landed on the timeline: the sheet gets out of the way so the result is seen
  if (phone) await page.getByTestId("strip-media").click();
  await page.getByTestId("media-input").setInputFiles(RED); // non-empty timeline: bin only
  const toast = page.getByTestId("toast");
  await expect(toast).toContainText("Added to Media");
  expect(await clips(page)).toBe(before);
  if (phone) await expect(page.getByTestId("panel-tool")).toBeVisible(); // the sheet stays: an import into the bin never closes into nothing
  // The toast sits on the timeline's toolbar row (M2.1-UX-5: never on the picture or over a lane) and offers the one tap that places it.
  // Polled: the toast slides in (toast-in) and is placed from the timeline's measured top, so read it once it has settled.
  await expect.poll(async () => { const [tb, cv] = await Promise.all([toast.boundingBox(), page.getByTestId("timeline-canvas").boundingBox()]); return !!(tb && cv && tb.y + tb.height <= cv.y + 30 + 1); }, { timeout: 5_000 }).toBe(true);
  await page.getByTestId("toast-action").click();
  await expect.poll(() => clips(page)).toBeGreaterThan(before);
});

test("Add as overlay asks which media (a picker), never picks one silently", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  await boot(page);
  await page.getByTestId("media-input").setInputFiles([FLASH, RED, BLUE]);
  await expect.poll(() => clips(page)).toBe(3); // the video (its sound is linked) and the two stills
  const before = await clips(page);
  if (phone) { await page.getByTestId("strip-more").click(); await page.getByTestId("strip-overlay").click(); } else await page.getByTestId("tl-overlay-btn").click(); // M5 lane N: it opens from More now
  const picker = page.getByTestId("overlay-picker");
  await expect(picker).toBeVisible();
  expect(await clips(page)).toBe(before); // opening it changes nothing
  await expect(page.getByTestId("overlay-choice")).toHaveCount(3);
  await page.getByTestId("overlay-choice").first().click();
  await expect(picker).toBeHidden();
  await expect.poll(() => clips(page)).toBeGreaterThan(before);
});

test("a file that cannot be read gets a card with its whole reason and Details, and the format chips list only what imports", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  await boot(page);
  await expect(page.locator(".drop-formats")).toContainText("MP3"); // r15 C: MP3 and WAV import now, so their chips are back (the chips come from IMPORT_FORMATS, unit-checked against the importer)
  await expect(page.locator(".drop-formats")).toContainText("M4A");
  await page.getByTestId("media-input").setInputFiles({ name: "fake.mp4", mimeType: "video/mp4", buffer: Buffer.from("this is not an mp4 at all") });
  const lineCount = (loc: ReturnType<Page["locator"]>) => loc.evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)));
  if (phone) {
    // The Media sheet is closed on a phone: the refusal says it in two lines, above the tool strip, and leaves by itself.
    const note = page.getByTestId("refusal-note");
    await expect(note).toBeVisible({ timeout: 20_000 });
    await expect(note).toContainText(/Can't (read|import|open) fake\.mp4/);
    expect(await lineCount(note.locator("li"))).toBeLessThanOrEqual(2);
    const [nb, sb] = await Promise.all([note.boundingBox(), page.getByTestId("tool-strip").boundingBox()]);
    expect(nb && sb && nb.y + nb.height <= sb.y + 1).toBe(true);
    return;
  }
  const card = page.getByTestId("bin-error");
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect(card.locator(".bin-error-text")).toContainText(/Can't (read|import|open) fake\.mp4/);
  // M2.1 R-06 (lead decision): the card shows the whole refusal (what the file is and what to do), no longer clamped to two lines; never clipped.
  expect(await card.locator(".bin-error-text").evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
  await card.locator("summary").click();
  await expect(card.locator("details")).toHaveAttribute("open", "");
});

test("phone: the clip strip leads with Split and Delete, Back deselects instead of leaving the app, ratio is one tap", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "the bottom tool strip is the phone's");
  await boot(page, "/?sample");
  const strip = page.getByTestId("tool-strip");
  await expect(page.locator("#tl-summary")).toContainText("14 clips");
  const canvas = page.getByTestId("timeline-canvas");
  const box = (await canvas.boundingBox())!;
  await page.touchscreen.tap(box.x + (await originShift(page)) + 108, box.y + 56);
  await expect(strip).toHaveAttribute("data-mode", "clip");
  const ids = await strip.locator("button").evaluateAll((bs) => bs.map((b) => b.getAttribute("data-testid")));
  // M5 B0-13 (stale: Back, Split, Delete led): Split first, Delete in the first five, More, then Tools last; the seven fit without a swipe.
  expect(ids[0]).toBe("strip-split");
  expect(ids.indexOf("strip-delete")).toBeLessThan(5);
  expect(ids.slice(-2)).toEqual(["strip-more", "strip-back"]);
  const del = await page.getByTestId("strip-delete").boundingBox();
  expect(del && del.x + del.width <= 390).toBe(true); // Delete is on screen without a swipe
  const back = await page.getByTestId("strip-back").boundingBox();
  expect(back && back.x + back.width <= 390.5 && back.width >= 44 && back.height >= 44).toBe(true); // Tools is on screen too
  // System Back: deselect first, and the app is still there.
  await page.goBack();
  await expect(strip).toHaveAttribute("data-mode", "global");
  expect(page.url()).toContain("localhost");
  // Edit highlights Edit, Speed highlights Speed.
  await page.touchscreen.tap(box.x + (await originShift(page)) + 108, box.y + 56);
  await page.getByTestId("strip-more").click(); // M5 lane N (M5A-1, stale since: Speed was on the strip): Speed is More's first tool
  await page.getByTestId("strip-speed").click();
  await expect(page.getByTestId("strip-more")).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator('[data-testid="strip-edit"][aria-pressed="true"]')).toHaveCount(0); // M5 B0-13 (stale: Edit was on the clip strip): Edit is under More
  await page.getByRole("button", { name: "Close panel" }).click();
  await page.getByTestId("strip-back").click();
  // Ratio from the strip (UX r17 M2.1-UX-18: one shape row, staged like the dialog's other fields, then Apply).
  await stripTool(page, "canvas"); // M5 lane N: Canvas is under More with nothing selected
  await page.getByTestId("canvas-shape-9:16").click();
  await page.getByTestId("canvas-apply").click();
  await page.getByTestId("strip-more").click(); // M5 lane N: Canvas names the shape from More
  await expect(page.getByTestId("strip-canvas")).toHaveAccessibleName(/9:16/);
});

test("the editor is an app: no page scroll, no pull-to-refresh, an install icon", async ({ page }) => {
  await boot(page);
  const m = await page.evaluate(() => ({ over: getComputedStyle(document.documentElement).overscrollBehaviorY, h: document.documentElement.scrollHeight - innerHeight, w: document.documentElement.scrollWidth - innerWidth }));
  expect(m.over).toBe("none");
  expect(m.h).toBeLessThanOrEqual(0);
  expect(m.w).toBeLessThanOrEqual(0);
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute("href", "/icon-180.png");
  expect((await page.request.get("/icon-180.png")).ok()).toBe(true);
});

test("portrait tablet 768x1024: the empty Media drop zone fits its panel, the panels do not overlap, no page overflow", async ({ page }, info) => {
  test.skip(info.project.name === "phone", "a tablet viewport is set below");
  await page.setViewportSize({ width: 768, height: 1024 });
  await boot(page);
  // The preview's placeholder section is swapped for the real one when its chunk arrives: wait until a box can be read (a detached element has none).
  const boxOf = async (id: string) => { let b = null; await expect.poll(async () => (b = await page.getByTestId(id).boundingBox()) !== null).toBe(true); return b!; };
  const lib = await boxOf("panel-tool");
  const drop = await boxOf("import-empty");
  const stage = await boxOf("panel-preview");
  expect(drop.y + drop.height).toBeLessThanOrEqual(lib.y + lib.height + 1); // the drop zone is not cut off
  expect(lib.x + lib.width).toBeLessThanOrEqual(stage.x + 1); // Media does not sit over the preview (EP-13: beside it, no longer above it)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  // The timeline toolbar does not clip its zoom controls: the Fit button is fully inside the window.
  const fit = (await page.getByRole("button", { name: "Fit timeline to the window" }).boundingBox())!;
  expect(fit.x + fit.width).toBeLessThanOrEqual(768);
});
