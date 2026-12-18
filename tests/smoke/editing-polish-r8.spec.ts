import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

/**
 * Editing polish round 8 (docs/m4/editing-polish.md), from the fourth persona walk (docs/m4/editing-polish/yael.md, marcus.md):
 * M2 a picture overlay starts earlier than where it was added; M5 a title's box drops its outline.
 */
const A_FILE = resolve("crates/media/tests/fixtures", "flash_click.mp4"); // 3 s, picture + sound
const B_FILE = resolve("crates/media/tests/fixtures", "h264_aac.mp4"); // picture + sound
const sec = (t: number) => Math.round((t / 705_600_000) * 100) / 100;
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
const tracksOf = async (page: Page) => (await project(page)).sequences[0]!.tracks as (Track & { id: string })[];


const STILL = resolve("crates/media/tests/fixtures", "still_red.png");

test("M2: a picture added as an overlay at 1 s can start at 0 (it was stuck where it was added)", async ({ page }, info) => {
  test.skip(phoneOf(info), "the same engine rule; the desktop Overlay button");
  await boot(page, false, [A_FILE]);
  await page.evaluate(() => (window as unknown as { __overcutStore: { setPlayhead(f: number): void } }).__overcutStore.setPlayhead(30));
  await page.getByTestId("media-input").setInputFiles([STILL]);
  await page.getByRole("button", { name: /^Add as overlay: still_red\.png/ }).click();
  await expect.poll(async () => (await tracksOf(page)).filter((t) => t.kind === "video").length, { timeout: 20_000 }).toBe(2);
  const pic = async () => { const vt = (await tracksOf(page)).filter((t) => t.kind === "video"); return vt.flatMap((t) => t.clips).find((c) => vt[0]!.clips.indexOf(c) < 0 || false) ?? vt[vt.length - 1]!.clips[0]!; };
  const before = await pic();
  expect(sec(before.start)).toBe(1);
  // Dragging its left edge earlier with ripple on (the default) moves its start, its end stays (it grew at the end before).
  await sel(page, [before.id]);
  const cv = page.getByTestId("timeline-canvas"), b = (await cv.boundingBox())!;
  const [g, pps, sx] = await Promise.all(["data-gutter", "data-pps", "data-scrollx"].map(async (k) => Number(await cv.getAttribute(k))));
  const x0 = b.x + g! - sx! + 1 * pps!, y0 = b.y + 30 + 30; // the overlay's row is the top one
  await page.mouse.move(x0 + 2, y0); await page.mouse.down(); await page.mouse.move(x0 - 0.5 * pps!, y0, { steps: 8 }); await page.mouse.up();
  await expect.poll(async () => sec((await tracksOf(page)).flatMap((t) => t.clips).find((c) => c.id === before.id)!.start)).toBeLessThan(0.8);
  const after = (await tracksOf(page)).flatMap((t) => t.clips).find((c) => c.id === before.id)!;
  expect(after.start + after.duration).toBe(before.start + before.duration);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await tracksOf(page)).flatMap((t) => t.clips).find((c) => c.id === before.id)!.start).toBe(before.start);
  const ok = await page.evaluate(async (id) => {
    const s = (window as unknown as { __overcutStore: { apply(ops: unknown[]): Promise<unknown> } }).__overcutStore;
    try { await s.apply([{ op: "trim_in", clip: id, start: 0 }]); return true; } catch { return false; }
  }, before.id);
  expect(ok).toBe(true);
  await expect.poll(async () => (await tracksOf(page)).flatMap((t) => t.clips).find((c) => c.id === before.id)!.start).toBe(0);
});

test("M5: a title's Box drops its outline", async ({ page }, info) => {
  test.skip(phoneOf(info), "Details on a laptop");
  await boot(page, false, [A_FILE]);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /^Text$/ }).first().click();
  await page.getByText("Add text", { exact: true }).first().click();
  const stroke = page.getByTestId("text-stroke"), box = page.getByTestId("text-box");
  await stroke.click();
  await expect(stroke).toHaveAttribute("aria-pressed", "true");
  await box.click();
  await expect(box).toHaveAttribute("aria-pressed", "true");
  await expect(stroke).toHaveAttribute("aria-pressed", "false");
});

test("M7: a picked transition card stays in view, whole and under the Duration bar, while its settings appear above the list", async ({ page }, info) => {
  test.skip(phoneOf(info), "the laptop's Details panel; the phone sheet scrolls the same list");
  await boot(page, false, [A_FILE, B_FILE]);
  await sel(page, [(await lane(page, "video"))[1]!.id]);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("overcut:command", { detail: { c: "effects", tab: "transition", open: true } })));
  const cards = page.locator(".tp-card");
  await expect.poll(async () => cards.count(), { timeout: 10_000 }).toBeGreaterThan(6);
  const card = cards.nth(5);
  await card.scrollIntoViewIfNeeded();
  const before = (await card.boundingBox())!.y;
  await card.click();
  await expect(card).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("transition-options")).toBeVisible();
  await page.waitForTimeout(300);
  // Sim 9 (N1): the picked card stays in view, whole, below the sticky Duration bar (never under it), and does not jump away: it may move a
  // little so the settings above it are not cut in half, but less than its own height.
  const after = (await card.boundingBox())!;
  const bar = (await page.getByTestId("transition-duration").boundingBox())!;
  expect(after.y).toBeGreaterThanOrEqual(bar.y + bar.height - 1);
  expect(after.y + after.height).toBeLessThanOrEqual(page.viewportSize()!.height);
  // M5F-3: the pinned name / "Apply to all cuts" row now sits above Duration in the sticky block, so the card may sit that much lower.
  const pin = (await page.getByTestId("fx-transition-pin").boundingBox())!;
  expect(Math.abs(after.y - before)).toBeLessThan(after.height + pin.height);
});
