import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { copied, shared, stubShare } from "./share-stubs";

/**
 * M3 T3-06 (EX-08): the export's done card hands the file to the OS in one tap (desktop 1280x800 and phone 390x844; navigator.share / canShare and the
 * clipboard stubbed). Share passes a File with the export's name and MIME; Copy writes one ClipboardItem for a PNG and a GIF export and is not offered
 * for a video; every button is 44 px and fully on screen above the sticky footer's edge. On an iPhone, Save opens the share sheet and says to pick
 * "Save Video" for Photos. SHARE_SHOTS=<folder> also saves the done card at 360x640 and 1280x800.
 */
const CLIP = resolve("crates/media/tests/fixtures/vp9_opus.webm");
const SHOTS = process.env.SHARE_SHOTS;
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";

async function ready(page: Page) {
  await page.addInitScript(() => {
    delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker;
    try { localStorage.removeItem("overcut.export.image"); localStorage.removeItem("overcut.export.kind"); } catch { /* fresh profile */ }
  });
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
}

/** Each listed button: at least 44 px tall and wide, and wholly inside the window and the dialog (nothing to scroll to); no sideways scroll. */
async function onScreen(page: Page, ids: string[]) {
  const vp = page.viewportSize()!;
  const dlg = (await page.getByTestId("export-dialog").boundingBox())!;
  for (const id of ids) {
    const b = (await page.getByTestId(id).boundingBox())!;
    expect(b, id).toBeTruthy();
    expect(b.height, `${id} height`).toBeGreaterThanOrEqual(44);
    expect(b.width, `${id} width`).toBeGreaterThanOrEqual(44);
    expect(b.y + b.height, `${id} bottom`).toBeLessThanOrEqual(Math.min(vp.height, dlg.y + dlg.height) + 0.5);
    expect(b.x + b.width, `${id} right`).toBeLessThanOrEqual(vp.width + 0.5);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
}

async function shoot(page: Page, name: string) {
  if (!SHOTS) return;
  const phone = (page.viewportSize()?.width ?? 0) < 720;
  if (phone) await page.setViewportSize({ width: 360, height: 640 });
  await page.getByTestId("export-dialog").screenshot({ path: `${SHOTS}/${name}-${phone ? "phone-360x640" : "desktop-1280x800"}.png` });
  if (phone) await page.setViewportSize({ width: 390, height: 844 });
}

test("video: Share hands the OS a File with the export's name and MIME; no Copy for a video", async ({ page }) => {
  test.setTimeout(120_000);
  await stubShare(page);
  await ready(page);
  await page.getByTestId("export-open").click();
  await expect(page.getByTestId("export-go")).toBeEnabled({ timeout: 20_000 });
  await page.getByTestId("export-go").click();
  await expect(page.getByTestId("export-done")).toBeVisible({ timeout: 90_000 });
  await expect(page.getByTestId("export-share")).toBeVisible();
  await expect(page.getByTestId("export-copy")).toHaveCount(0);
  await onScreen(page, ["export-save", "export-share", "export-again", "export-done-close"]);
  await shoot(page, "done-video");
  const name = (await page.getByTestId("export-filename").textContent())!;
  await page.getByTestId("export-share").click();
  await expect(page.getByTestId("export-note")).toHaveText("Shared.");
  const [f] = await shared(page);
  expect(f!.name).toBe(name);
  expect(f!.type).toMatch(name.endsWith(".webm") ? /^video\/webm/ : /^video\/mp4/);
  expect(f!.size).toBeGreaterThan(1000);
});

test("pictures: Copy writes a ClipboardItem for a PNG still and a GIF", async ({ page }) => {
  test.setTimeout(180_000);
  await stubShare(page, { gif: true });
  await ready(page);
  await page.getByTestId("export-open").click();
  await page.getByTestId("export-kind-image").click();
  // A still frame at the playhead, as PNG.
  await page.getByTestId("export-image-type-still").click();
  await page.getByTestId("export-image-format-still-png").click();
  await page.getByTestId("export-go").click();
  await expect(page.getByTestId("export-done")).toBeVisible({ timeout: 60_000 });
  await onScreen(page, ["export-save", "export-share", "export-copy", "export-again", "export-done-close"]);
  await expect(page.getByTestId("export-copy")).toHaveAccessibleName("Copy the picture to the clipboard");
  await shoot(page, "done-png");
  await page.getByTestId("export-copy").click();
  await expect(page.getByTestId("export-note")).toHaveText("Copied. Paste it into a chat or a document.");
  expect(await copied(page)).toEqual([{ types: ["image/png"], type: "image/png", size: expect.any(Number) }]);
  expect((await copied(page))[0]!.size).toBeGreaterThan(100);
  // A GIF of the whole (1 s) edit at its default size.
  await page.getByTestId("export-again").click();
  await page.getByTestId("export-image-type-animated").click();
  await page.getByTestId("export-image-format-gif").click();
  await page.getByTestId("export-go").click();
  await expect(page.getByTestId("export-done")).toBeVisible({ timeout: 90_000 });
  await onScreen(page, ["export-save", "export-share", "export-copy"]);
  await page.getByTestId("export-copy").click();
  await expect(page.getByTestId("export-note")).toHaveText("Copied. Paste it into a chat or a document.");
  expect((await copied(page))[1]).toMatchObject({ types: ["image/gif"], type: "image/gif" });
  // Share passes the picture too, with its own name and type.
  await page.getByTestId("export-share").click();
  expect((await shared(page))[0]).toMatchObject({ type: "image/gif", name: expect.stringMatching(/\.gif$/) });
});

test.describe("iPhone", () => {
  test.use({ userAgent: IPHONE });
  test("Save opens the share sheet (Photos is there) and says to pick Save Video", async ({ page }, info) => {
    test.skip(info.project.name !== "phone", "an iPhone");
    test.setTimeout(120_000);
    await stubShare(page);
    await ready(page);
    await page.getByTestId("export-open").click();
    await expect(page.getByTestId("export-go")).toBeEnabled({ timeout: 20_000 });
    await page.getByTestId("export-go").click();
    await expect(page.getByTestId("export-done")).toBeVisible({ timeout: 90_000 });
    await page.getByTestId("export-save").click();
    await expect(page.getByTestId("export-note")).toHaveText("Pick “Save Video” to put it in Photos, or “Save to Files”.");
    expect(await shared(page)).toHaveLength(1);
  });
});
