import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { originShift } from "./timeline-geometry";

/**
 * M3 B-01 / B-06 (journeys-phone BP-1, BP-3, BP-4): on a phone, music gets quieter in two taps. Tap the sound clip, tap Volume in the clip strip:
 * the Edit sheet opens on the Audio tab with the Volume slider on screen (not under the fold, not under the tool strip), with no drag of the sheet.
 * The "Audio clip" explainer no longer sits above it, and Fade in / Fade out show too (M3 FP-4). Run on 390x844, iPhone 13 (390x664), 360x640 and 320x568.
 */
const TONE = resolve("crates/media/tests/fixtures/tone.mp3"); // 1 s of sound, no picture
const RULER = 30, LANE = 60;
const SIZES = [{ width: 390, height: 844 }, { width: 390, height: 664 }, { width: 360, height: 640 }, { width: 320, height: 568 }] as const; // 390x664: iPhone 13's Playwright viewport

async function importTone(page: Page): Promise<void> {
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(TONE);
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  // Close the Media sheet (the import leaves it open) so the timeline is the one under the finger.
  if (await page.getByTestId("strip-media").count() && await page.getByTestId("strip-media").getAttribute("aria-pressed") === "true") await page.getByTestId("strip-media").click();
}

/** The timeline's box once the layout has settled (the picture and the lanes resize for a moment after an import). */
async function settledBox(page: Page) {
  const canvas = page.getByTestId("timeline-canvas");
  let last = "";
  let box = (await canvas.boundingBox())!;
  await expect.poll(async () => { await page.waitForTimeout(150); box = (await canvas.boundingBox())!; const now = JSON.stringify(box); const same = now === last; last = now; return same; }, { timeout: 10_000 }).toBe(true);
  return box;
}

/** The row of the first audio track: video tracks sit above the audio ones. */
const soundRow = (page: Page) => page.evaluate(() => {
  type P = { sequences: { tracks: { kind: string }[] }[] };
  const p = (window as unknown as { __overcutStore: { getState(): { project: P } } }).__overcutStore.getState().project;
  return p.sequences[0]!.tracks.filter((t) => t.kind !== "audio").length;
});

for (const size of SIZES) {
  test.describe(`${size.width}x${size.height}`, () => {
    test.use({ viewport: size, hasTouch: true, isMobile: true });
    test("two taps: the sound clip, then Volume; the Volume slider is on screen and works", async ({ page }, info) => {
      test.skip(info.project.name !== "phone", "phone only");
      await importTone(page);
      const box = await settledBox(page);
      const row = await soundRow(page);
      // Tap 1: the sound clip.
      await page.touchscreen.tap(box.x + (await originShift(page)) + 68, box.y + RULER + row * LANE + LANE / 2);
      const strip = page.getByTestId("tool-strip");
      await expect(strip).toHaveAttribute("data-mode", "clip");
      const vol = page.getByTestId("strip-volume");
      const vb = (await vol.boundingBox())!;
      expect(vb.x + vb.width, "Volume is in the strip's first screen (no sideways swipe)").toBeLessThanOrEqual(size.width + 0.5);
      expect(vb.height).toBeGreaterThanOrEqual(44);
      // Tap 2: Volume.
      await vol.tap();
      await expect(vol).toHaveAttribute("aria-pressed", "true");
      const slider = page.getByTestId("audio-slider-volume");
      await expect(slider).toBeVisible();
      await page.waitForTimeout(400); // the sheet's height transition
      const geo = await page.evaluate(() => {
        const r = (s: string) => document.querySelector(s)?.getBoundingClientRect();
        const sl = r('[data-testid="audio-slider-volume"]')!, num = r('[data-testid="audio-volume"]')!, strip = r('[data-testid="tool-strip"]')!, sheet = r('[data-testid="panel-tool"]')!;
        const fo = document.querySelector('[data-testid="audio-slider-fadeOut"]')!.closest(".insp-field")!.getBoundingClientRect(); // the row (its slider's touch box reaches 12 px past it)
        const card = r('[data-testid="insp-audio"]');
        const hit = document.elementFromPoint(sl.x + sl.width / 2, sl.y + sl.height / 2);
        // EP-12: an open tool sheet lies over the tool strip; the screen's bottom is then the limit, else the strip's top.
        const over = !document.elementFromPoint(strip.x + strip.width / 2, strip.y + strip.height / 2)?.closest('[data-testid="tool-strip"]');
        return { sl, num, strip: over ? innerHeight : strip.y, sheetTop: sheet.y, fadeOutBottom: fo.y + fo.height, card: card ? card.height : 0, hitSlider: !!hit?.closest('[data-testid="audio-slider-volume"], .insp-field'), vh: innerHeight };
      });
      test.info().annotations.push({ type: "geometry", description: JSON.stringify(geo) });
      if (process.env.REACH_SHOTS) await page.screenshot({ path: `${process.env.REACH_SHOTS}/audio-reach-${size.width}x${size.height}.png` });
      expect(geo.sl.y, "slider below the sheet's top").toBeGreaterThanOrEqual(geo.sheetTop);
      expect(geo.sl.y + geo.sl.height, "slider above the tool strip").toBeLessThanOrEqual(geo.strip + 0.5);
      expect(geo.num.y + geo.num.height, "the number field too").toBeLessThanOrEqual(geo.strip + 0.5);
      expect(geo.sl.y + geo.sl.height).toBeLessThanOrEqual(geo.vh);
      expect(geo.hitSlider, "nothing covers the slider").toBe(true);
      expect(geo.card, "the Audio clip explainer takes no room in the sheet").toBeLessThanOrEqual(1);
      // M3 FP-4: both fades are on screen too, with no drag of the sheet, on every phone.
      // M5F-8 (lane AA, stale on short phones): the Volume / Clean up switch is now the sheet's first row (it sat under Mute and the sheet's foot cut it), which costs
      // 44 px: below 700 px tall Fade out is one swipe of the sheet away; on a taller phone both fades still show without a drag.
      if (size.height >= 700) expect(geo.fadeOutBottom, "Fade out on screen without a drag").toBeLessThanOrEqual(geo.strip + 0.5);
      // It edits: the number field takes 30 and the slider follows (one undo step).
      await page.getByTestId("audio-volume").fill("30");
      await page.getByTestId("audio-volume").blur();
      await expect(slider).toHaveValue("30");
      // The sheet's close button closes it (EP-12: the sheet lies over the strip at half, so Volume itself is under it, as in CapCut).
      await page.getByRole("button", { name: "Close panel" }).tap();
      await expect(slider).toBeHidden();
      await expect(vol).toHaveAttribute("aria-pressed", "false");
    });
  });
}

/** M3 FP-7: on a tablet the docked Details shows Volume and both fades whole, with no scroll of the panel (the Fade out row was cut by its edge). */
for (const size of [{ width: 1024, height: 768 }, { width: 768, height: 1024 }] as const) {
  test.describe(`tablet ${size.width}x${size.height}`, () => {
    test.use({ viewport: size, hasTouch: true });
    test("tap the sound clip, then Edit: Volume, Fade in and Fade out show whole in Details", async ({ page }, info) => {
      test.skip(info.project.name !== "desktop", "one run (the viewport is set here)");
      await importTone(page);
      const box = await settledBox(page);
      const row = await soundRow(page);
      await page.touchscreen.tap(box.x + (await originShift(page)) + 68, box.y + RULER + row * LANE + LANE / 2);
      await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Edit" }).tap();
      await expect(page.getByTestId("audio-slider-fadeOut")).toBeAttached();
      await page.waitForTimeout(400);
      const geo = await page.evaluate(() => {
        const field = (id: string) => document.querySelector(`[data-testid="${id}"]`)!.closest(".insp-field")!.getBoundingClientRect();
        const panel = document.querySelector('[data-testid="panel-tool"]')!;
        // The panel's visible bottom: its own box, or the scrolling body inside it when that ends higher.
        let bottom = panel.getBoundingClientRect().bottom;
        for (let e = document.querySelector('[data-testid="audio-section"]')!.parentElement; e && e !== panel.parentElement; e = e.parentElement) {
          const st = getComputedStyle(e);
          if (/(auto|scroll|hidden|clip)/.test(st.overflowY)) bottom = Math.min(bottom, e.getBoundingClientRect().bottom);
        }
        return { volume: field("audio-volume").top, fadeOut: field("audio-fadeOut").bottom, bottom: Math.min(bottom, innerHeight) };
      });
      test.info().annotations.push({ type: "geometry", description: JSON.stringify(geo) });
      if (process.env.REACH_SHOTS) await page.screenshot({ path: `${process.env.REACH_SHOTS}/audio-reach-tablet-${size.width}x${size.height}.png` });
      expect(geo.fadeOut, "Fade out shows whole, no panel scroll").toBeLessThanOrEqual(geo.bottom + 0.5);
    });
  });
}
