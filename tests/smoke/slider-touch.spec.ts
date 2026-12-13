import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { openFx } from "./fx-open";

/**
 * M5 lane AC, M5P-4 (M5F-4 open twice): on a phone a slider moves only on a sideways drag (no jump to the finger, a vertical swipe scrolls the sheet),
 * and one drag is one undo step. Checked on the transition Duration slider and an effect slider with real touch events (CDP).
 */
const A_FILE = resolve("crates/media/tests/fixtures", "flash_click.mp4");
const B_FILE = resolve("crates/media/tests/fixtures", "h264_aac.mp4");
type Hook = { __overcutStore: { getState(): { project: { sequences: { tracks: { kind: string; clips: { id: string }[] }[] }[] } | null }; setSelection(s: Set<string>): void } };

async function swipe(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, steps = 8): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const pt = (x: number, y: number) => [{ x, y, id: 1 }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pt(from.x, from.y) });
  for (let i = 1; i <= steps; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: pt(from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps) });
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

test("M5P-4: the transition Duration slider ignores a vertical swipe and a tap, and a sideways drag is one undo step", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "touch");
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles([A_FILE, B_FILE]);
  await expect.poll(() => page.evaluate(() => (window as unknown as Hook).__overcutStore.getState().project?.sequences[0]?.tracks.filter((t) => t.kind === "video").flatMap((t) => t.clips).length ?? 0), { timeout: 30_000 }).toBe(2);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  const close = page.getByRole("button", { name: "Close panel" }).first();
  if (await close.isVisible()) await close.click({ timeout: 5_000 }).catch(() => undefined);
  await page.evaluate(() => {
    const s = (window as unknown as Hook).__overcutStore;
    const clips = s.getState().project!.sequences[0]!.tracks.filter((t) => t.kind === "video").flatMap((t) => t.clips);
    s.setSelection(new Set([clips[1]!.id]));
    window.dispatchEvent(new CustomEvent("overcut:command", { detail: { c: "effects", tab: "transition", open: true } }));
  });
  const cards = page.locator(".tp-card");
  await expect.poll(() => cards.count(), { timeout: 10_000 }).toBeGreaterThan(6);
  await cards.nth(1).tap();
  const dur = page.getByTestId("transition-duration");
  await expect(dur).toBeVisible();
  const before = await dur.inputValue();
  const box = (await dur.boundingBox())!;
  const mid = { x: box.x + box.width * 0.5, y: box.y + box.height / 2 };

  // a tap on the track far from the thumb does not jump the value
  await swipe(page, { x: box.x + box.width * 0.9, y: mid.y }, { x: box.x + box.width * 0.9, y: mid.y }, 1);
  expect(await dur.inputValue(), "a tap does not jump").toBe(before);
  // a near-vertical swipe that starts on the slider scrolls, never edits
  await swipe(page, { x: mid.x, y: mid.y }, { x: mid.x + 6, y: mid.y - 70 });
  expect(await dur.inputValue(), "a vertical swipe does not edit").toBe(before);
  await swipe(page, { x: mid.x, y: mid.y }, { x: mid.x, y: mid.y + 70 });
  expect(await dur.inputValue(), "a straight vertical swipe does not jump it to the finger").toBe(before);

  // a sideways drag moves it from where it is, and one Undo brings the old value back (the transition stays; a clip pair this short caps it at 1 s, so the drag goes shorter)
  await swipe(page, { x: mid.x, y: mid.y }, { x: mid.x - 60, y: mid.y + 4 });
  await expect.poll(() => dur.inputValue()).not.toBe(before);
  const current = page.getByTestId("fx-transition-current");
  await expect(current).not.toContainText(`${Number(before).toFixed(1)} s`);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Control+z");
  await expect(current).toContainText(`${Number(before).toFixed(1)} s`); // the drag was one step: Undo gives back the old length and keeps the transition
});

test("M5P-4: an effect slider ignores a vertical swipe and a tap, a sideways drag is one undo step", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "touch");
  const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4");
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  await page.evaluate(() => {
    const s = (window as unknown as Hook).__overcutStore;
    s.setSelection(new Set([s.getState().project!.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!.id]));
  });
  await openFx(page, "effects");
  await page.getByTestId("fx-add").click();
  await page.getByTestId("fx-pick-overcut.vignette").click();
  const slider = page.locator("[data-testid^=fx-slider-]").first();
  const before = await slider.inputValue();
  // a vertical swipe scrolls the sheet, so the slider is measured again before every gesture
  const at = async () => { await slider.scrollIntoViewIfNeeded(); await page.waitForTimeout(250); const b = (await slider.boundingBox())!; return { b, mid: { x: b.x + b.width * 0.5, y: b.y + b.height / 2 } }; };
  let { b, mid } = await at();
  await swipe(page, { x: b.x + b.width * 0.9, y: mid.y }, { x: b.x + b.width * 0.9, y: mid.y }, 1);
  expect(await slider.inputValue(), "a tap does not jump").toBe(before);
  await swipe(page, mid, { x: mid.x + 5, y: mid.y - 80 });
  expect(await slider.inputValue(), "a vertical swipe starting on the slider does not edit").toBe(before);
  ({ b, mid } = await at());
  await swipe(page, mid, { x: mid.x, y: mid.y + 60 });
  expect(await slider.inputValue(), "a straight swipe does not jump to the finger").toBe(before);
  ({ b, mid } = await at());
  void b;
  await swipe(page, mid, { x: mid.x - 50, y: mid.y + 3 });
  await expect.poll(() => slider.inputValue()).not.toBe(before);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Control+z");
  await expect.poll(() => slider.inputValue()).toBe(before); // one drag, one undo step
});
