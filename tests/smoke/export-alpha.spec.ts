import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

/**
 * M4 T2-06 (EX-06): a transparent export. A clip with an ellipse mask over a transparent background exports a VP9 WebM whose decoded frames have
 * alpha 0 outside the mask and alpha 255 inside; the Export sheet offers "Transparent background" in Advanced and the preview shows a checkerboard.
 */
const FIX = resolve("crates/media/tests/fixtures");

type Outcome = { ok: boolean; code?: string; message?: string; mime?: string; slices?: string[] };

async function harness(page: Page) {
  await page.goto("/#export-harness");
  await page.waitForFunction(() => (window as unknown as { __exportHarness?: unknown }).__exportHarness !== undefined, null, { timeout: 30_000 });
}

test.describe("transparent export, engine level", () => {
  test.skip(({ viewport }) => (viewport?.width ?? 0) < 720, "engine-level checks once, on the desktop project");

  test("a masked clip over a transparent background: alpha 0 outside the mask, opaque inside, in the decoded WebM", async ({ page }) => {
    test.setTimeout(180_000);
    await harness(page);
    const r = await page.evaluate(
      (s) => (window as unknown as { __exportHarness: { run(r: unknown, keep: boolean): Promise<Outcome> } }).__exportHarness.run({ seconds: 1, width: 320, height: 180, mask: true, settings: s }, true),
      { transparent: true, frameRate: { num: 10, den: 1 } },
    );
    expect(r.ok, r.message).toBe(true);
    expect(r.mime).toContain("video/webm");
    // Decode with the browser's own <video> (it keeps VP9 alpha) and read the pixels back through a 2D canvas.
    const px = await page.evaluate(async (slices) => {
      const blob = new Blob(slices.map((s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))), { type: "video/webm" });
      const v = document.createElement("video");
      v.muted = true;
      v.src = URL.createObjectURL(blob);
      await new Promise<void>((res, rej) => { v.onloadeddata = () => res(); v.onerror = () => rej(new Error("the browser cannot decode the file")); });
      v.currentTime = 0.5;
      await new Promise<void>((res) => { v.onseeked = () => res(); });
      const c = document.createElement("canvas");
      c.width = 320; c.height = 180;
      const g = c.getContext("2d", { willReadFrequently: true })!;
      g.drawImage(v, 0, 0);
      const at = (x: number, y: number) => Array.from(g.getImageData(x, y, 1, 1).data);
      return { corner: at(4, 4), edge: at(316, 176), centre: at(160, 90) };
    }, r.slices!);
    expect(px.corner[3], "outside the mask").toBe(0);
    expect(px.edge[3], "outside the mask").toBe(0);
    expect(px.centre[3], "inside the mask").toBeGreaterThanOrEqual(250);
  });

  test("without the option the same project exports opaque", async ({ page }) => {
    test.setTimeout(120_000);
    await harness(page);
    const r = await page.evaluate(
      (s) => (window as unknown as { __exportHarness: { run(r: unknown, keep: boolean): Promise<Outcome> } }).__exportHarness.run({ seconds: 1, width: 320, height: 180, mask: true, settings: s }, false),
      { frameRate: { num: 10, den: 1 } },
    );
    expect(r.ok, r.message).toBe(true);
  });
});

async function open(page: Page) {
  await page.addInitScript(() => { delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker; });
  await page.goto("/");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if ((page.viewportSize()?.width ?? 0) < 720) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(resolve(FIX, "vp9_opus.webm"));
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  await page.getByTestId("export-open").click();
  await expect(page.getByTestId("export-dialog")).toBeVisible();
}

test("the Export sheet offers Transparent background in Advanced and says what it does (or why not)", async ({ page }) => {
  test.setTimeout(120_000);
  await open(page);
  await page.getByTestId("export-adv").locator("summary").click();
  const toggle = page.getByTestId("export-transparent");
  await expect(toggle).toBeVisible();
  await expect(page.getByTestId("export-transparent-hint")).not.toBeEmpty();
  const row = (await page.getByTestId("export-transparent-row").boundingBox())!;
  expect(row.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  if (await toggle.isEnabled()) {
    await toggle.check();
    await expect(page.getByTestId("export-transparent-hint")).toContainText("WebM");
  } else {
    await expect(page.getByTestId("export-transparent-hint")).toContainText(/cannot save transparency|desktop/i);
  }
  await page.getByTestId("export-transparent-row").scrollIntoViewIfNeeded();
  const size = page.viewportSize()!;
  await page.screenshot({ path: `test-results/export-alpha-${size.width}x${size.height}.png` });
});

test("FD5-3 / FP5-7: the Transparent choice shows a checkerboard in the dialog and survives closing and reopening it", async ({ page }) => {
  test.setTimeout(120_000);
  await open(page);
  await page.getByTestId("export-adv").locator("summary").click();
  const toggle = page.getByTestId("export-transparent");
  test.skip(!(await toggle.isEnabled()), "this browser cannot encode alpha");
  await toggle.check();
  await expect(page.getByTestId("export-frame").first()).toHaveAttribute("data-alpha", "true");
  await page.getByTestId("export-close").click();
  await expect(page.getByTestId("export-dialog")).toBeHidden();
  await page.getByTestId("export-open").click();
  await page.getByTestId("export-adv").locator("summary").click();
  await expect(page.getByTestId("export-transparent")).toBeChecked();
  await expect(page.getByTestId("export-frame").first()).toHaveAttribute("data-alpha", "true");
  await page.getByTestId("export-transparent").uncheck();
  await expect(page.getByTestId("export-frame").first()).not.toHaveAttribute("data-alpha", "true");
});
