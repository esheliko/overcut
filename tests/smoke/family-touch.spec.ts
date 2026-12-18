import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { tmpdir } from "node:os";
import { writeBandLoop } from "./music-fixture";

/**
 * M5 lane AJ (family touches): the first song of a project starts at 0:00 even with the playhead elsewhere, the second at the playhead (FU-30);
 * on a touch phone a plain Split keeps the selection as it was, on a mouse it selects the right piece as before (FU-31).
 */
const CLIP = resolve("crates/media/tests/fixtures/flash_click.mp4");
const SONG = resolve(tmpdir(), "aj-song.wav");

type Store = { getState(): { selection: ReadonlySet<string>; project: { media: { id: string; kind: string }[]; sequences: { tracks: { clips: { start: number; media: string }[] }[] }[] } }; setPlayhead(f: number): void };


async function boot(page: Page, phone: boolean): Promise<void> {
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  if (phone && (await page.getByRole("button", { name: "Close panel" }).isVisible())) await page.getByRole("button", { name: "Close panel" }).click();
}
const songStarts = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as { __overcutStore: Store }).__overcutStore.getState(), audio = new Set(s.project.media.filter((m) => m.kind === "audio").map((m) => m.id));
  return s.project.sequences[0]!.tracks.flatMap((t) => t.clips.filter((c) => audio.has(c.media)).map((c) => Math.round(c.start / 705_600_000 * 10) / 10)).sort((a, b) => a - b);
});

test("the first song starts at 0:00, the next one at the playhead", async ({ page }, info) => {
  test.setTimeout(90_000);
  const phone = info.project.name === "phone";
  writeBandLoop(SONG, 120, 4);
  await boot(page, phone);
  await page.evaluate(() => (window as unknown as { __overcutStore: Store }).__overcutStore.setPlayhead(60)); // 2 s
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Audio" }).click();
  else await page.getByRole("button", { name: "Audio" }).first().click();
  await page.getByTestId("audio-input").setInputFiles(SONG);
  await expect.poll(() => songStarts(page), { timeout: 20_000 }).toEqual([0]);
  await page.getByTestId("audio-input").setInputFiles(SONG);
  await expect.poll(() => songStarts(page), { timeout: 20_000 }).toEqual([0, 2]);
});

test("Split: phones keep the selection as it was, a mouse selects the right piece", async ({ page }, info) => {
  test.setTimeout(90_000);
  const phone = info.project.name === "phone";
  await boot(page, phone);
  await page.evaluate(() => (window as unknown as { __overcutStore: Store }).__overcutStore.setPlayhead(45));
  await page.keyboard.press("s");
  await page.waitForTimeout(600);
  const picked = await page.evaluate(() => (window as unknown as { __overcutStore: Store }).__overcutStore.getState().selection.size);
  if (phone) expect(picked, "nothing was picked before, nothing is picked after").toBe(0);
  else expect(picked, "the right piece is selected (pros rely on it)").toBeGreaterThan(0);
});

test("a phone on its side with nothing selected still has Split in the timeline bar (44 px)", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "landscape phone only");
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 844, height: 390 });
  await boot(page, false);
  const split = page.getByTestId("tl-split");
  await expect(split).toBeVisible();
  const box = (await split.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(43.5);
  expect(box.height).toBeGreaterThanOrEqual(43.5);
});

test("touch: a short push right of a long-pressed clip opens space before it", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "touch only");
  test.setTimeout(90_000);
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles([CLIP, CLIP, CLIP]);
  await expect(page.locator("#tl-summary")).toContainText("3 clips", { timeout: 30_000 });
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  const close = page.getByRole("button", { name: "Close panel" });
  if (await close.isVisible()) await close.click();
  const blanks = () => page.evaluate(() => (window as unknown as { __overcutStore: Store }).__overcutStore.getState().project.media.filter((m) => (m as unknown as { name: string }).name.startsWith("Blank")).length);
  const cv = page.getByTestId("timeline-canvas"), box = (await cv.boundingBox())!;
  const gut = Number(await cv.getAttribute("data-gutter")), pps = Number(await cv.getAttribute("data-pps")), sx = Number(await cv.getAttribute("data-scrollx"));
  const x = box.x + gut + 0.6 * pps - sx, y = box.y + 62;
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", xx: number) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: xx, y, id: 1 }] });
  const push = async (dist: number) => { await touch("touchStart", x); await page.waitForTimeout(800); for (let k = 1; k <= 8; k++) { await touch("touchMove", x + (dist * k) / 8); await page.waitForTimeout(40); } await touch("touchEnd", x + dist); await page.waitForTimeout(1200); };
  await push(40);
  await expect.poll(blanks, { timeout: 10_000 }).toBe(1);
});
