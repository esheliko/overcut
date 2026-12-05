import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { basename, resolve } from "node:path";

/**
 * M3 carried items (docs/m3/LEDGER.md C-04, C-11 FF-2 and FF-6), desktop and phone:
 * - C-04: a sound a few frames longer than the picture is offered "Trim to the video" with a real figure, never "runs 0 s past".
 * - FF-2: a damaged file named .mp4 says it looks damaged or incomplete and what to do; it does not blame MP4.
 * - FF-6: refused cards do not push the clip that did import out of view: the newest card first, the refusals right after it.
 * Needs a build with the engine.
 */
const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4"); // 1.02 s, picture and sound
const TONE = resolve("crates/media/tests/fixtures/tone.mp3"); // ~1.07 s, sound only
const AVI = resolve("tests/fixtures/formats/clip.avi"); // refused on every platform

test.beforeEach(async ({ page }) => { await page.addInitScript(() => localStorage.setItem("overcut.binView", "list")); });
const phone = (page: Page) => (page.viewportSize()?.width ?? 0) < 720;
async function ready(page: Page) {
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 20_000 });
}
async function openBin(page: Page) {
  if (!phone(page)) return;
  const media = page.getByTestId("strip-media");
  if ((await media.getAttribute("aria-pressed")) !== "true") await media.click();
}

test("C-04: a sound 0.05 s longer than the picture is offered with its real overrun, not '0 s'", async ({ page }) => {
  test.setTimeout(90_000);
  await ready(page);
  await openBin(page);
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 30_000 });
  await openBin(page);
  await page.getByTestId("media-input").setInputFiles(TONE);
  const offer = page.getByTestId("tl-fit-toast");
  await expect(offer).toContainText(/The sound runs 0\.\d s past the video/, { timeout: 20_000 });
  await expect(offer).not.toContainText(/ 0 s /);
});

test("FF-2 and FF-6: a broken .mp4 is called damaged with a next step; refused cards sit after the clip that imported", async ({ page }) => {
  test.setTimeout(90_000);
  await ready(page);
  await openBin(page);
  const junk = Buffer.alloc(4096, 0x5a);
  const file = (p: string, mimeType: string) => ({ name: basename(p), mimeType, buffer: readFileSync(p) });
  await page.getByTestId("media-input").setInputFiles([file(CLIP, "video/mp4"), { name: "broken.mp4", mimeType: "video/mp4", buffer: junk }, file(AVI, "video/x-msvideo")]);
  await expect(page.getByTestId("bin-error")).toHaveCount(2, { timeout: 30_000 });
  await openBin(page);
  const broken = page.getByTestId("bin-item").filter({ hasText: "broken.mp4" });
  await expect(broken).toContainText("looks damaged or incomplete");
  await expect(broken).toContainText("Download it again");
  await expect(broken).not.toContainText(/isn't supported yet|a MP4/);
  const names = await page.getByTestId("bin-item").evaluateAll((els) => els.map((e) => e.textContent ?? ""));
  expect(names[0], "the clip that imported is the first card").toContain("h264_aac.mp4");
  expect(names.slice(1).every((n) => /broken\.mp4|clip\.avi/.test(n))).toBe(true);
});
