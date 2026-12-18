import { expect, test } from "@playwright/test";
import { resolve } from "node:path";

/**
 * M5 lane AL (real home videos): messy family-phone media keep their picture the right way up everywhere a person sees it.
 * The full zoo (rotated iPhone clips, HEVC, VFR, 4K, 48 MP EXIF photos, voice notes) runs by hand: /mnt/project-files/m5/wave8/al/.
 */
const FIX = resolve("crates/media/tests/fixtures");

test("a phone clip stored on its side gets an upright card in the media bin", async ({ page }) => {
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 30_000 });
  await page.getByTestId("preview-input").setInputFiles(`${FIX}/rotated90.mp4`); // coded 160x120 with a "turn 90" flag: shown 120x160
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  const poster = page.getByTestId("bin-item").first().locator("img").first();
  await expect.poll(() => poster.evaluate((i: HTMLImageElement) => (i.complete ? i.naturalWidth / Math.max(1, i.naturalHeight) : 0)), { timeout: 20_000 }).toBeGreaterThan(0);
  // The poster is portrait like the clip, not the coded landscape frame lying on its side.
  expect(await poster.evaluate((i: HTMLImageElement) => i.naturalWidth / i.naturalHeight)).toBeCloseTo(120 / 160, 1);
});

test("a phone photo turned by its EXIF flag shows upright and portrait in the preview (not black, not on its side)", async ({ page }) => {
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 30_000 });
  // tests/fixtures/exif6-portrait.jpg: stored 64x48, EXIF orientation 6; shown 48x64 with red on top and blue at the bottom.
  await page.getByTestId("preview-input").setInputFiles(resolve("tests/fixtures/exif6-portrait.jpg"));
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  type Hook = { gpu(): Promise<{ canvas: { width: number; height: number } }>; probe(x: number, y: number): Promise<number[]> };
  const at = (fx: number, fy: number) => page.evaluate(async ([fx, fy]) => {
    const h = (window as unknown as { __overcutPreview: Hook }).__overcutPreview;
    const { canvas } = await h.gpu();
    return h.probe(Math.round(canvas.width * fx!), Math.round(canvas.height * fy!));
  }, [fx, fy]);
  // Before: Chromium passed the turn to the VideoFrame as metadata the GPU upload ignored, and the preview stayed black.
  await expect.poll(async () => { const [r, g, b] = await at(0.5, 0.1); return r! > 150 && g! < 90 && b! < 90; }, { timeout: 15_000 }).toBe(true);
  await expect.poll(async () => { const [r, g, b] = await at(0.5, 0.9); return b! > 150 && r! < 90 && g! < 90; }, { timeout: 15_000 }).toBe(true);
  // The backing store follows the box once it stops animating (debounced resize, as in preview.spec): poll for the portrait shape.
  await expect.poll(() => page.evaluate(async () => { const { canvas } = await (window as unknown as { __overcutPreview: Hook }).__overcutPreview.gpu(); return canvas.height > canvas.width; }), { timeout: 10_000 }).toBe(true);
});

test("an HDV camcorder clip with non-square pixels is shown at its real 16:9 shape, not squeezed to 4:3", async ({ page }) => {
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 30_000 });
  // tests/fixtures/hdv-anamorphic.mp4: coded 96x72 (4:3) red with 4:3 pixels (MP4 `pasp`): shown 128x72 (16:9), as an HDV 1440x1080 clip is 1920x1080.
  await page.getByTestId("preview-input").setInputFiles(resolve("tests/fixtures/hdv-anamorphic.mp4"));
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  // The project takes the clip's shown shape.
  type Store = { getState(): { project: { sequences: { resolution: { width: number; height: number } }[] } } };
  const res = await page.evaluate(() => (window as unknown as { __overcutStore: Store }).__overcutStore.getState().project.sequences[0]!.resolution);
  expect(res.width / res.height).toBeCloseTo(16 / 9, 1);
  // The card is 16:9 too.
  const poster = page.getByTestId("bin-item").first().locator("img").first();
  await expect.poll(() => poster.evaluate((i: HTMLImageElement) => (i.complete ? i.naturalWidth / Math.max(1, i.naturalHeight) : 0)), { timeout: 20_000 }).toBeGreaterThan(1.6);
  // The picture fills the whole width: red at the left and right edges, not black pillarbox bars (before: drawn 4:3 in the middle).
  type Hook = { gpu(): Promise<{ canvas: { width: number; height: number } }>; probe(x: number, y: number): Promise<number[]> };
  const at = (fx: number) => page.evaluate(async (fx) => {
    const h = (window as unknown as { __overcutPreview: Hook }).__overcutPreview;
    const { canvas } = await h.gpu();
    return h.probe(Math.round(canvas.width * fx), Math.round(canvas.height * 0.5));
  }, fx);
  for (const fx of [0.04, 0.96]) await expect.poll(async () => { const [r, g, b] = await at(fx); return r! > 150 && g! < 90 && b! < 90; }, { timeout: 15_000 }).toBe(true);
});
