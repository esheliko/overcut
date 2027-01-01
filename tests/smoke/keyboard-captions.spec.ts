import { resolve } from "node:path";
import { expect, focused, openBare, pickFiles, tabTo, test, tracks } from "./keyboard-only";
import { serveModel } from "./serve-model";

/**
 * M3 T1-11, keyboard only (desktop 1280x800): auto captions and AI models (docs/features/captions.md, models.md). The Captions tool with no model
 * installed opens AI models with focus on the captions model's Download; Esc goes back to "Make captions". With the pinned model
 * (test hook) Enter makes the captions track, focus on Cancel while it runs and back on the button after. App menu > AI models opens and closes from the keyboard.
 */
const CLIP = resolve("tests/fixtures/speech/jfk.wav");
const MODEL = "whisper-tiny_timestamped";
test.use({ serviceWorkers: "block" });
test.skip(({ isMobile }) => isMobile, "desktop keyboard journey (the phone project has no keyboard)");

test("captions: model missing opens AI models at its entry, then captions with Enter", async ({ page }) => {
  test.setTimeout(240_000);
  test.skip(!(await serveModel(page, MODEL)), "offline: the speech model could not be downloaded");
  await openBare(page);
  await pickFiles(page, CLIP, "ControlOrMeta+I");
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  await page.keyboard.press("Alt+4"); // FD-7: the Captions panel, focus inside it
  // The shell moves focus a moment later (App focusIn waits for the panel): Tab before it lands starts from the page and wraps past the button.
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('[data-testid="panel-tool"][data-tool="captions"]'))).toBe(true);
  const run = page.getByTestId("captions-run");
  await tabTo(page, run);

  // No model: AI models opens on its own with focus on the captions model's Download (C3-2: Modal used to take it to its heading); Esc returns to the button.
  await page.keyboard.press("Enter");
  const dialog = page.getByTestId("models-dialog");
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  const download = dialog.getByTestId(`model-${MODEL}`).getByTestId("model-download");
  await expect(download).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(run).toBeFocused();
  await expect(page.getByTestId("captions-note")).toContainText("is not installed");

  // The pinned model through the test hook: Enter makes the captions.
  await page.evaluate(() => (window as unknown as { __overcutCaptions: { useModelsAt(b: string): void } }).__overcutCaptions.useModelsAt("/__e2e-models"));
  await page.keyboard.press("Enter");
  // While it runs the button is disabled: focus is on Cancel, then back on the button (never lost to the page).
  await expect(page.getByTestId("captions-cancel")).toBeFocused();
  await expect(page.getByTestId("captions-note")).toContainText("captions added", { timeout: 180_000 });
  const track = (await tracks(page)).find((t) => t.name === "Captions 1");
  expect(track?.clips.length ?? 0).toBeGreaterThan(0);
  await expect(run).toBeFocused();
});

test("AI models: open from the app menu and close with the keyboard", async ({ page }) => {
  await openBare(page);
  const menu = page.getByRole("button", { name: "Menu" });
  await tabTo(page, menu, 10);
  await page.keyboard.press("Enter");
  const row = page.getByTestId("menu-models");
  for (let i = 0; i < 20 && !(await focused(row)); i++) await page.keyboard.press("ArrowDown");
  await expect(row).toBeFocused();
  await page.keyboard.press("Enter");
  const dialog = page.getByTestId("models-dialog");
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
  // Every model's first action is reachable with Tab, and nothing is fetched by opening the section.
  await tabTo(page, dialog.getByTestId(`model-${MODEL}`).getByTestId("model-download"), 10);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(menu).toBeFocused();
});
