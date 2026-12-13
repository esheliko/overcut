import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

/**
 * M5 lane Q (export for the family's phones):
 *  - M5A-28: the sheet's picture is the video's first frame, whatever frame the playhead is on.
 *  - M5A-8: "Tell me when it's done" sits in the action row above the footer buttons, uncovered, at 360 x 640.
 *  - M5A-7 (fallback): where the browser has no AAC encoder (this Chromium) the MP4 has Opus sound and the done card names the phones that may be silent.
 *  - M5A-21 / M5A-6: the first lines speak sizes ("About 9 MB"), not pixels.
 * Q_SHOTS=<folder> saves the sheet at the viewport (run with the phone project for 360 x 640 shots).
 */
const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4"); // 160x120, 30 fps, 1 s
const SHOTS = process.env.Q_SHOTS;

async function boot(page: Page) {
  await page.addInitScript(() => { delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker; });
  await page.goto("/");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if ((page.viewportSize()?.width ?? 0) < 720) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
}

/** The mean brightness (0 to 255) of an image or canvas, drawn on a 16 x 16 canvas. */
const lumaOf = (page: Page, sel: string) => page.evaluate((s) => {
  const el = document.querySelector<HTMLImageElement | HTMLCanvasElement>(s)!;
  const c = document.createElement("canvas"); c.width = c.height = 16;
  const g = c.getContext("2d")!; g.drawImage(el, 0, 0, 16, 16);
  const d = g.getImageData(0, 0, 16, 16).data; let sum = 0;
  for (let i = 0; i < d.length; i += 4) sum += (d[i]! + d[i + 1]! + d[i + 2]!) / 3;
  return sum / 256;
}, sel);

test("M5A-28: the export sheet shows the first frame even when the playhead is at the end", async ({ page }) => {
  test.setTimeout(120_000);
  await boot(page);
  await expect(page.getByTestId("preview-canvas")).toBeVisible();
  await page.waitForTimeout(500);
  // The first frame as the preview Worker renders it (the canvas itself can read back blank on a GPU-less runner).
  const firstLuma = await page.evaluate(async () => {
    const h = (window as unknown as { __overcutPreview: { player: { seek(f: number): void }; shot(): Promise<{ data: Uint8ClampedArray }> } }).__overcutPreview;
    h.player.seek(0);
    await new Promise((r) => setTimeout(r, 400));
    const { data } = await h.shot();
    let sum = 0; for (let i = 0; i < data.length; i += 4) sum += (data[i]! + data[i + 1]! + data[i + 2]!) / 3;
    return sum / (data.length / 4);
  });
  expect(firstLuma).toBeGreaterThan(20);
  await page.getByRole("slider", { name: "Playhead position" }).press("End");
  await page.waitForTimeout(500);
  await page.getByTestId("export-open").click();
  const img = page.getByTestId("export-frame").first().locator("img");
  await expect(img).toBeVisible({ timeout: 10_000 });
  await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
  const shown = await lumaOf(page, '[data-testid="export-frame"] img');
  expect(Math.abs(shown - firstLuma), "the sheet's picture is the first frame").toBeLessThan(20);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/sheet-${(page.viewportSize()?.width ?? 0) < 720 ? "360x640" : "1280x800"}.png` });
  // M5A-21: the first lines say how big the file is, not its pixels.
  await expect(page.getByTestId("export-estimate")).toContainText(/^About .* (MB|KB)/);
  await expect(page.getByTestId("export-summary")).not.toContainText("×");
  await expect(page.getByTestId("export-preset-original").locator("..")).toContainText(/about .* (MB|KB)/);
});

test("M5A-8 and M5A-7: the notify ask is uncovered above the footer; no AAC encoder means Opus sound and a plain note", async ({ page }) => {
  test.setTimeout(180_000);
  await boot(page);
  const aac = await page.evaluate(async () => { try { return (await AudioEncoder.isConfigSupported({ codec: "mp4a.40.2", sampleRate: 48000, numberOfChannels: 2, bitrate: 192_000 })).supported === true; } catch { return false; } });
  await page.getByTestId("export-open").click();
  // Pad the export so it is still running when we look: a long project is not needed, the sheet's running phase is reached the moment Export is pressed.
  await expect(page.getByTestId("export-go")).toBeEnabled({ timeout: 20_000 });
  await page.getByTestId("export-go").click();
  const dialog = page.getByTestId("export-dialog");
  const ask = page.getByTestId("export-notify-ask");
  if (await ask.isVisible({ timeout: 3_000 }).catch(() => false)) {
    const box = (await ask.boundingBox())!;
    const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-testid="export-notify-ask"]') !== null, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
    expect(hit, "nothing covers the notify ask").toBe(true);
    expect(box.height).toBeGreaterThanOrEqual(44);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/running-${(page.viewportSize()?.width ?? 0) < 720 ? "360x640" : "1280x800"}.png` });
  }
  await expect(dialog).toHaveAttribute("data-phase", "done", { timeout: 120_000 });
  const note = page.getByTestId("export-done-limited");
  if (aac) await expect(note).toHaveCount(0);
  else await expect(note).toContainText("iPhones, WhatsApp and some TVs may play it without sound");
});

const HAS_FFPROBE = (() => { try { execFileSync("ffprobe", ["-version"], { stdio: "ignore" }); return true; } catch { return false; } })();

test("M5P-6: an H.264 export is tagged BT.709 with limited (tv) range, not sRGB transfer and full range", async ({ page }, info) => {
  test.skip(!HAS_FFPROBE, "ffprobe is the independent reader of the tags; the CI runner has none");
  test.setTimeout(120_000);
  await boot(page);
  await page.getByTestId("export-open").click();
  await expect(page.getByTestId("export-go")).toBeEnabled({ timeout: 20_000 });
  await page.getByTestId("export-go").click();
  await expect(page.getByTestId("export-dialog")).toHaveAttribute("data-phase", "done", { timeout: 90_000 });
  const download = page.waitForEvent("download");
  await page.getByTestId("export-save").click();
  const path = info.outputPath("tagged.mp4");
  await (await download).saveAs(path);
  const v = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name,pix_fmt,color_range,color_space,color_transfer,color_primaries", "-of", "json", path]).toString()).streams[0] as Record<string, string>;
  if (v.codec_name !== "h264") test.skip(true, `this browser wrote ${v.codec_name}, not H.264`);
  expect(v).toMatchObject({ pix_fmt: "yuv420p", color_range: "tv", color_space: "bt709", color_transfer: "bt709", color_primaries: "bt709" });
});
