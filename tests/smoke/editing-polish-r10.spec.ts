import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { reveal } from "./phone-tools"; // M5 B0-17: a phone sheet shows one part of a long tool at a time

/**
 * Editing polish round 10 (docs/m4/editing-polish.md), from the fifth persona audit (Dana, phone; Sam, tablet): a title too big for the picture says
 * so and offers a one-tap fit (D2), the transition picker keeps Duration in sight while the cards scroll and does not pop the phone keyboard (D4),
 * and a phone's half sheet leaves the timeline its lanes (D3).
 */
const A_FILE = resolve("crates/media/tests/fixtures", "flash_click.mp4"); // 3 s, picture + sound
const B_FILE = resolve("crates/media/tests/fixtures", "h264_aac.mp4"); // picture + sound
const phoneOf = (info: { project: { name: string } }) => info.project.name === "phone";

interface Clip { id: string; media: string; start: number; duration: number; transform?: { position_y?: { value: number } } }
interface Track { kind: string; clips: Clip[] }
type Proj = { media: { id: string; name: string }[]; sequences: { tracks: Track[] }[] };
type Hook = { __overcutStore?: { getState(): { project: Proj | null } } };
const project = async (page: Page): Promise<Proj> => (await page.evaluate(() => (window as unknown as Hook).__overcutStore?.getState().project ?? null)) ?? { media: [], sequences: [{ tracks: [] }] };
const lane = async (page: Page, kind: string) => (await project(page)).sequences[0]!.tracks.filter((t) => t.kind === kind).flatMap((t) => t.clips);

async function boot(page: Page, phone: boolean, files: string[], videos = files.length): Promise<void> {
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(files);
  await expect.poll(async () => (await lane(page, "video")).length, { timeout: 30_000 }).toBe(videos);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  const close = page.getByRole("button", { name: "Close panel" }).first();
  if (phone && (await close.isVisible())) await close.click({ timeout: 5_000 }).catch(() => undefined); // it may be closing by itself
}

const sel = (page: Page, ids: string[]) => page.evaluate((ids) => (window as unknown as { __overcutStore: { setSelection(s: Set<string>): void } }).__overcutStore.setSelection(new Set(ids)), ids);

async function addTitle(page: Page, phone: boolean): Promise<void> {
  await page.keyboard.press("Escape");
  if (phone) await page.getByTestId("strip-text").click();
  else await page.getByRole("button", { name: /^Text$/ }).first().click();
  await page.getByText("Add text", { exact: true }).first().click();
  await expect(page.getByTestId("text-words")).toBeFocused();
  await page.keyboard.type("Wonderful Lisbon");
}

test("D2: a title sized past the picture's width says so, and Fit to the picture brings it back in", async ({ page }, info) => {
  const phone = phoneOf(info);
  await boot(page, phone, [A_FILE]);
  await addTitle(page, phone);
  await expect(page.getByTestId("text-too-wide")).toHaveCount(0);
  const size = page.getByTestId("text-size");
  await reveal(size); // M5 B0-17: open its part of the phone sheet
  await size.fill("50"); // the 320x180 fixture: "Wonderful" at 50% of 180 px is about 450 px wide
  await size.press("Tab");
  const warn = page.getByTestId("text-too-wide");
  await expect(warn).toBeVisible({ timeout: 10_000 });
  await page.getByTestId("text-fit").click();
  await expect.poll(async () => Number(await size.inputValue())).toBeLessThan(50);
  await expect(warn).toHaveCount(0);
});

test("D4: after a pick, Duration stays in view while the cards scroll, and opening the picker by touch leaves the keyboard down", async ({ page }, info) => {
  const phone = phoneOf(info);
  await boot(page, phone, [A_FILE, B_FILE]);
  await sel(page, [(await lane(page, "video"))[1]!.id]);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("overcut:command", { detail: { c: "effects", tab: "transition", open: true } })));
  const cards = page.locator(".tp-card");
  await expect.poll(async () => cards.count(), { timeout: 10_000 }).toBeGreaterThan(6);
  if (phone) await expect(page.getByTestId("transition-search")).not.toBeFocused();
  await cards.nth(1).click();
  const dur = page.getByTestId("transition-duration");
  await expect(dur).toBeVisible();
  await cards.last().scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  const box = (await dur.boundingBox())!, last = (await cards.last().boundingBox())!;
  expect(box.y + box.height).toBeLessThan(last.y); // still above the bottom card, not scrolled away
  const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("[data-testid=transition-stick]") !== null, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
  expect(hit, "Duration is on top, not under the tabs or the cards").toBe(true);
});

test("D3: on a phone a half-height tool sheet hides the overview strip so the timeline keeps its lanes", async ({ page }, info) => {
  test.skip(!phoneOf(info), "the phone sheet");
  await boot(page, true, [A_FILE, B_FILE]);
  await page.keyboard.press("Escape");
  const overview = page.locator(".tl-overview");
  for (let i = 0; i < 8 && !(await overview.isVisible()); i++) { // zoomed in past the whole project: the overview strip comes up
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("overcut:command", { detail: { c: "zoom", how: "in" } })));
    await page.waitForTimeout(150);
  }
  await expect(overview).toBeVisible();
  await sel(page, [(await lane(page, "video"))[1]!.id]);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("overcut:command", { detail: { c: "effects", tab: "transition", open: true } })));
  await expect(page.locator(".workspace")).toHaveAttribute("data-sheet", /half|full/, { timeout: 10_000 });
  await expect(overview).toBeHidden();
});

test("S1 + N1: a lower third shows its words at once (the playhead steps past its slide-in) and its frame hugs the words, not the whole picture", async ({ page }, info) => {
  const phone = phoneOf(info);
  await boot(page, phone, [B_FILE]);
  await page.keyboard.press("Escape");
  if (phone) await page.getByTestId("strip-text").click();
  else await page.getByRole("button", { name: /^Text$/ }).first().click();
  const before = await page.evaluate(() => (window as unknown as { __overcutStore: { getState(): { playhead: number } } }).__overcutStore.getState().playhead);
  await page.getByTestId("text-template-lower_third").click();
  await expect.poll(async () => page.evaluate(() => (window as unknown as { __overcutStore: { getState(): { playhead: number } } }).__overcutStore.getState().playhead)).toBeGreaterThan(before);
  if (phone) await page.getByRole("button", { name: "Close panel" }).first().click().catch(() => undefined);
  const frame = page.getByTestId("transform-body");
  const pic = (await page.locator(".canvas[data-loaded]").first().boundingBox())!; // the picture
  await expect.poll(async () => (await frame.boundingBox())?.width ?? 1e9, { timeout: 10_000 }).toBeLessThan(pic.width * 0.6);
});
