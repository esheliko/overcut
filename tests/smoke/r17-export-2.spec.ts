import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

/** UX r17 lane L5c (M2.1-UX-34), export follow-ups: (c) the gap banner offers "Trim to the video" when the black is music past the pictures, one tap
 *  removes the warning; (d) opening "Advanced" scrolls it into view; (f) at 320 px the "GIF & stills" tab is not cut. */
const CLIP = resolve("crates/media/tests/fixtures/flash_click.mp4"); // 3 s of picture and its sound
type Store = { getState(): { project: unknown } };

function song(seconds = 30): Buffer {
  const rate = 8000, n = rate * seconds, b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((i / rate) * 2 * Math.PI * 330) * 6000), 44 + i * 2);
  return b;
}

async function ready(page: Page) {
  await page.addInitScript(() => { try { localStorage.removeItem("overcut.export"); localStorage.removeItem("overcut.export.kind"); localStorage.setItem("overcut.hint.trim", "1"); } catch { /* fresh */ } });
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 20_000 });
  await page.waitForFunction(() => !!(window as unknown as { __overcutStore?: Store }).__overcutStore?.getState().project);
}
async function importFiles(page: Page, files: Parameters<ReturnType<Page["getByTestId"]>["setInputFiles"]>[0], clips: number) {
  const phone = (page.viewportSize()?.width ?? 0) < 720;
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(files);
  await expect(page.locator("#tl-summary")).toContainText(`${clips} clip`, { timeout: 30_000 });
  if (phone) await page.getByRole("button", { name: "Close panel" }).click({ timeout: 3000 }).catch(() => undefined);
}
async function openExport(page: Page) {
  await page.getByTestId("export-open").click();
  await expect(page.getByTestId("export-dialog")).toBeVisible();
}

test("(c) music past the pictures: the export banner's 'Trim to the video' removes the warning in one tap", async ({ page }) => {
  test.setTimeout(120_000);
  await ready(page);
  await importFiles(page, CLIP, 1);
  await importFiles(page, { name: "song.wav", mimeType: "audio/wav", buffer: song() }, 2);
  // M5 BL-4: the import cut the song to the picture; Undo puts the whole song back so the black tail is there to work with.
  await expect(page.getByTestId("tl-fit-done")).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press("ControlOrMeta+Z");
  await openExport(page);
  const warn = page.getByTestId("export-warning");
  await expect(warn).toBeVisible();
  const fit = page.getByTestId("export-fit-music");
  await expect(fit).toHaveText("Trim to the video");
  expect((await fit.boundingBox())!.height).toBeGreaterThanOrEqual(test.info().project.name === "phone" ? 43.5 : 35.5);
  await fit.click();
  await expect(warn).toHaveCount(0);
  await expect(page.getByTestId("export-dialog")).toBeVisible(); // the dialog stays: the person was about to export
  await expect(page.getByTestId("export-go")).toHaveText(/Export/);
});

test("(c) a gap between clips keeps only 'Show first gap' (nothing to trim)", async ({ page }) => {
  test.setTimeout(120_000);
  await ready(page);
  await importFiles(page, CLIP, 1);
  await page.evaluate(async () => { // split at 1 s, the right part moved to 4 s: black from 1 s to 4 s, between two pictures
    const s = (window as unknown as { __overcutStore: { getState(): { project: { sequences: { tracks: { id: string; kind: string; clips: { id: string; start: number }[] }[] }[] } }; apply(o: unknown): Promise<unknown> } }).__overcutStore;
    const v1 = s.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!;
    const id = "cd".repeat(16);
    await s.apply({ op: "split", clip: v1.clips[0]!.id, at: 705_600_000, new_id: id });
    await s.apply({ op: "move", clip: id, track: v1.id, start: 4 * 705_600_000 });
  });
  await openExport(page);
  await expect(page.getByTestId("export-warning")).toBeVisible();
  await expect(page.getByTestId("export-fit-music")).toHaveCount(0);
  await expect(page.getByTestId("export-show-gap")).toBeVisible();
});

test("(d) opening Advanced scrolls its chips into view", async ({ page }) => {
  test.skip(test.info().project.name === "phone", "desktop dialog (1280x800); the phone sheet scrolls the same way");
  await ready(page);
  await importFiles(page, CLIP, 1);
  await openExport(page);
  await page.getByTestId("export-adv").locator("summary").click();
  const chips = page.getByTestId("export-fps");
  const dialog = page.getByTestId("export-dialog");
  await expect.poll(async () => {
    const c = await chips.boundingBox(), d = await dialog.boundingBox(), go = await page.getByTestId("export-go").boundingBox();
    if (!c || !d || !go) return false;
    return c.y >= d.y && c.y + c.height <= go.y; // whole, above the pinned Export button
  }, { timeout: 5000 }).toBe(true);
});

test("(f) at 320 px the export tabs are not cut: 'GIF & stills' shows whole", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await ready(page);
  await importFiles(page, CLIP, 1);
  await openExport(page);
  const tab = page.getByTestId("export-kind-image");
  await expect(tab).toHaveText("GIF & stills");
  const cut = await tab.locator("span").evaluate((e) => e.scrollWidth > e.clientWidth + 0.5 || e.scrollHeight > e.clientHeight + 0.5);
  expect(cut).toBe(false);
  const b = (await tab.boundingBox())!;
  expect(b.x + b.width).toBeLessThanOrEqual(320);
  expect(b.height).toBeGreaterThanOrEqual(43.5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
