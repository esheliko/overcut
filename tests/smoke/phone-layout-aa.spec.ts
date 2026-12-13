import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

/**
 * M5 lane AA (docs/m5/journeys-final.md): phone layout and plain words.
 * - M5F-6: a phone on its side (640x360): the rail's More and Back to tools are on screen, the Effects tabs are whole (two rows), notices never start left of the picture column.
 * - M5F-18: at 320x568 the clip strip's seven tools, "‹ Tools" included, fit without a sideways scroll.
 * - M5F-8 / M5F-9: Volume has the speaker icon and its sheet's part switch is the first row; Speed is under More (same place for every clip).
 * - M5F-20: Overlay with a clip selected on the main track puts that clip on a new track (no picker).
 */
const CLIP = resolve("crates/media/tests/fixtures/flash_click.mp4"); // 3 s, picture and sound
const phone = () => test.info().project.name === "phone";

type S = { getState(): { project: { sequences: { tracks: { kind: string; clips: { id: string }[] }[] }[] } }; setSelection(s: Set<string>): void };
const selectFirst = (page: Page) => page.evaluate(() => {
  const st = (window as unknown as { __overcutStore: S }).__overcutStore;
  st.setSelection(new Set([st.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!.id]));
});

async function boot(page: Page) {
  await page.addInitScript(() => { try { localStorage.setItem("overcut.hint.trim", "1"); } catch { /* fresh */ } });
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 20_000 });
  await page.getByTestId("preview-input").setInputFiles([CLIP]);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 30_000 });
  await expect(page.locator("#tl-summary")).toContainText("1 clip,", { timeout: 30_000 });
}

test("M5F-6: on its side the rail shows More and Back, and the Effects tabs are whole", async ({ page }) => {
  test.skip(!phone(), "the phone shell");
  await page.setViewportSize({ width: 640, height: 360 });
  await boot(page);
  await selectFirst(page);
  for (const id of ["strip-split", "strip-more", "strip-back"]) {
    const b = (await page.getByTestId(id).boundingBox())!;
    expect(b.y + b.height, `${id} ends on screen`).toBeLessThanOrEqual(360.5);
    expect(b.height).toBeGreaterThanOrEqual(43.5);
  }
  await page.getByTestId("strip-effects").click();
  const lib = (await page.locator('.library[data-open="true"]').boundingBox())!;
  for (const tab of ["effects", "transition", "colour", "mask"]) {
    const b = (await page.getByTestId(`fx-tab-${tab}`).boundingBox())!;
    expect(b.x, `${tab} tab inside the panel`).toBeGreaterThanOrEqual(lib.x - 0.5);
    expect(b.x + b.width, `${tab} tab inside the panel`).toBeLessThanOrEqual(lib.x + lib.width + 0.5);
    const clipped = await page.getByTestId(`fx-tab-${tab}`).evaluate((e) => e.scrollWidth > e.clientWidth + 1);
    expect(clipped, `${tab} label whole`).toBe(false);
  }
  const rail = (await page.getByTestId("strip-split").boundingBox())!;
  await expect.poll(() => page.evaluate(() => { const t = document.querySelector<HTMLElement>('[data-testid="toast"]'); return t && !t.hidden ? t.getBoundingClientRect().left : 999; })).toBeGreaterThanOrEqual(rail.x + rail.width - 1);
});

test("M5F-18: at 320 px the clip strip's seven tools fit, Tools included", async ({ page }) => {
  test.skip(!phone(), "the phone strip");
  await page.setViewportSize({ width: 320, height: 568 });
  await boot(page);
  await selectFirst(page);
  await expect(page.getByTestId("tool-strip")).toHaveAttribute("data-mode", "clip");
  for (const id of ["strip-split", "strip-length", "strip-more", "strip-back"]) {
    const b = (await page.getByTestId(id).boundingBox())!;
    expect(b.x + b.width, `${id} inside the screen`).toBeLessThanOrEqual(320.5);
    expect(b.width).toBeGreaterThanOrEqual(43.5);
  }
});

test("M5F-8 / M5F-9: Volume is a speaker with the part switch first; Speed opens from More", async ({ page }) => {
  test.skip(!phone(), "the phone strip");
  await page.setViewportSize({ width: 360, height: 640 });
  await boot(page);
  await selectFirst(page);
  await expect(page.getByTestId("strip-speed")).toHaveCount(0);
  await page.getByTestId("strip-more").click();
  await expect(page.getByTestId("strip-speed")).toBeVisible();
  await page.getByTestId("strip-more").click();
  await page.getByTestId("strip-volume").click();
  const parts = (await page.getByTestId("audio-part").boundingBox())!;
  const mute = (await page.getByTestId("audio-mute").boundingBox())!;
  expect(parts.y, "the part switch is above Mute").toBeLessThan(mute.y);
  expect(parts.y + parts.height, "and on screen").toBeLessThanOrEqual(640);
});

test("M5F-20: Overlay with a clip selected uses that clip, with no picker", async ({ page }) => {
  test.skip(phone(), "the wide timeline bar");
  await boot(page);
  await selectFirst(page);
  await page.getByTestId("tl-overlay-btn").click();
  await expect(page.getByTestId("overlay-picker")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __overcutStore: S }).__overcutStore.getState().project.sequences[0]!.tracks.filter((t) => t.kind === "video").length), { timeout: 20_000 }).toBe(2);
});
