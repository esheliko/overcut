import { resolve } from "node:path";
import { clipCount, expect, openBare, pickFiles, tabTo, test, tracks, typeInto } from "./keyboard-only";

/**
 * M5 lane AN: a newcomer who only uses the keyboard, end to end on one fresh project (desktop 1280x800): add a video, add a title and type
 * its words, take it back and bring it back, export, save the file. Each control is reached with Tab in a bounded number of presses; the
 * total is printed so a later change that buries a control shows up.
 */
test.skip(({ isMobile }) => isMobile, "desktop keyboard journey (the phone project has no keyboard)");
const CLIP = resolve("crates/media/tests/fixtures/flash_click.mp4");

test("newcomer, keyboard only: add a video, a title, undo and redo, export and save", async ({ page }) => {
  await openBare(page);
  let presses = 0;
  const steps: string[] = [];
  const step = async (name: string, n: Promise<number>) => { const k = await n; presses += k; steps.push(`${name} ${k}`); };
  await step("import", tabTo(page, page.getByTestId("preview-import"), 20));
  await pickFiles(page, [CLIP]);
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });

  const rail = page.getByRole("navigation", { name: "Tools" });
  await step("rail", tabTo(page, rail.locator('button[tabindex="0"]'), 40, "Shift+Tab")); // the rail is one Tab stop; arrows move inside it
  await step("text tool", tabTo(page, rail.getByRole("button", { name: "Text" }), 6, "ArrowDown"));
  await page.keyboard.press("Enter");
  await step("add text", tabTo(page, page.getByTestId("text-add"), 15));
  await page.keyboard.press("Enter");
  const words = page.getByTestId("text-words");
  await expect(words).toBeFocused(); // typing replaces the placeholder at once
  await typeInto(page, "Happy birthday");
  await expect(words).toHaveValue("Happy birthday");
  await expect.poll(() => clipCount(page)).toBe(3); // picture, its sound, the title
  await page.keyboard.press("Escape");

  await page.keyboard.press("ControlOrMeta+Z");
  await expect.poll(async () => (await tracks(page)).some((t) => t.clips.some((c) => JSON.stringify(c).includes("Happy birthday")))).toBe(false);
  await page.keyboard.press("ControlOrMeta+Shift+Z");
  await expect.poll(async () => (await tracks(page)).some((t) => t.clips.some((c) => JSON.stringify(c).includes("Happy birthday")))).toBe(true);

  await step("export", tabTo(page, page.getByTestId("export-open"), 60, "Shift+Tab"));
  await page.keyboard.press("Enter");
  const go = page.getByTestId("export-go");
  await expect(go).toBeEnabled({ timeout: 20_000 });
  await step("export go", tabTo(page, go, 20));
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("export-done")).toBeVisible({ timeout: 120_000 });
  await step("save", tabTo(page, page.getByTestId("export-save"), 20));
  const [file] = await Promise.all([page.waitForEvent("download"), page.keyboard.press("Enter")]);
  expect(file.suggestedFilename()).toMatch(/\.(mp4|webm)$/);
  console.log(`keyboard-newcomer: ${presses} key presses to move focus from a fresh project to a saved video (${steps.join(", ")})`);
});
