import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

/**
 * Lane L (A19, N5, D19, A21): the export dialog's first screen for a 720x1280 phone project. It opens on Original (720x1280, never enlarged to
 * 1080x1920), "Where is it going?" comes before size and frame rate, WhatsApp is the third tile and, on a 360x640 phone, is on the first screen (no scroll),
 * and the done card says where Save puts the file.
 */
const CLIP = resolve("crates/media/tests/fixtures/flash_click.mp4"); // 320x180, 3 s

async function boot(page: Page, phone: boolean): Promise<void> {
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  if (phone && (await page.getByRole("button", { name: "Close panel" }).isVisible())) await page.getByRole("button", { name: "Close panel" }).click();
  await page.evaluate(async () => {
    const s = (window as unknown as { __overcutStore: { getState(): { project: { sequences: { id: string; frame_rate: unknown }[] } }; apply(o: unknown[]): Promise<unknown> } }).__overcutStore;
    const seq = s.getState().project.sequences[0]!;
    await s.apply([{ op: "set_canvas", sequence: seq.id, resolution: { width: 720, height: 1280 }, frame_rate: seq.frame_rate, size_fixed: true, rate_fixed: false }]);
    localStorage.removeItem("overcut.export"); // a first export on this device
  });
}

test("export first screen: Original at the project's size, WhatsApp visible, Save says where", async ({ page }, info) => {
  test.setTimeout(120_000);
  const phone = info.project.name === "phone";
  await boot(page, phone);
  await page.getByTestId("export-open").click();
  await expect(page.getByTestId("export-preset-original")).toBeChecked();
  await expect(page.getByTestId("export-summary")).toContainText("720×1280");
  // The tiles come before the size and frame-rate chips, and WhatsApp is the third.
  const ys = await page.evaluate(() => {
    const y = (sel: string) => document.querySelector(sel)!.getBoundingClientRect().top;
    return { tiles: y(".export-presets"), size: y("[data-testid=export-resolution]"), tile: [...document.querySelectorAll("input[name=export-preset]")].map((i) => (i as HTMLInputElement).value) };
  });
  expect(ys.tiles).toBeLessThan(ys.size);
  expect(ys.tile.slice(0, 3)).toEqual(["original", "vertical", "whatsapp"]);
  if (phone) {
    // On the first screen: its name line is above the sticky Export button.
    const wa = await page.locator(".export-chip-choice", { has: page.getByTestId("export-preset-whatsapp") }).locator("strong").boundingBox();
    const go = await page.getByTestId("export-go").boundingBox();
    expect(wa!.y + wa!.height).toBeLessThan(go!.y);
  }
  await page.getByTestId("export-preset-whatsapp").check({ force: true });
  await page.getByTestId("export-go").click();
  await expect(page.getByTestId("export-done")).toBeVisible({ timeout: 90_000 });
  await expect(page.getByTestId("export-save-where")).toContainText(/Downloads/);
});
