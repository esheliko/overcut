import type { Page } from "@playwright/test";
import { resolve } from "node:path";
import { expect, openBare, pickFiles, tabTo, test, tracks, typeInto } from "./keyboard-only";

/**
 * M3 T1-11, keyboard only (desktop 1280x800): text (add a title, edit its words and colour) and subtitles (import an .srt with Ctrl/Cmd+I, edit a
 * cue's words and start time). Results are read back from the project.
 */
const CLIP = resolve("crates/media/tests/fixtures/flash_click.mp4");
const SRT = "1\n00:00:00,000 --> 00:00:00,800\nHello world\n\n2\n00:00:01,000 --> 00:00:02,000\nSecond line\n";
type TextClip = { text?: { text: string; colour?: number[] } };
const texts = async (page: Page) => (await tracks(page)).flatMap((t) => t.clips as TextClip[]).filter((c) => c.text).map((c) => c.text!);

test.skip(({ isMobile }) => isMobile, "desktop keyboard journey (the phone project has no keyboard)");

test("text: add a title, type its words, pick a colour", async ({ page }) => {
  await openBare(page);
  await pickFiles(page, CLIP, "ControlOrMeta+I");
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  const textTool = page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Text" });
  await tabTo(page, textTool);
  await page.keyboard.press("Enter");
  await tabTo(page, page.getByTestId("text-add"));
  await page.keyboard.press("Enter");
  const words = page.getByTestId("text-words");
  await expect(words).toBeVisible();
  await tabTo(page, words, 20);
  await typeInto(page, "Keys only");
  await page.keyboard.press("Tab");
  await expect.poll(async () => (await texts(page)).map((x) => x.text)).toContain("Keys only");
  const hex = page.getByTestId("text-colour-hex");
  await tabTo(page, hex, 20);
  await typeInto(page, "#ff0000");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await texts(page)).find((x) => x.text === "Keys only")?.colour?.slice(0, 3)).toEqual([255, 0, 0]);
});

test("text templates and saved styles: add a quote, save its look, apply it to a new title (M3 T3-01)", async ({ page }) => {
  await openBare(page);
  await page.evaluate(() => localStorage.removeItem("overcut.textStyles"));
  await pickFiles(page, CLIP, "ControlOrMeta+I");
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  const textTool = page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Text" });
  await tabTo(page, textTool);
  await page.keyboard.press("Enter");
  await tabTo(page, page.getByTestId("text-template-quote"), 20);
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await texts(page)).length).toBe(1);
  const name = page.getByTestId("text-section").getByTestId("text-style-name");
  await tabTo(page, name, 60);
  await typeInto(page, "Quote look");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("text-section").getByTestId("text-style")).toHaveCount(1);
  await tabTo(page, page.getByTestId("text-add"), 80, "Shift+Tab");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await texts(page)).length).toBe(2);
  await tabTo(page, page.getByTestId("text-section").getByTestId("text-style-apply"), 80);
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await texts(page)).map((x) => (x as { font?: string }).font)).toEqual(["serif", "serif"]);
});

test("subtitles: import an .srt with Ctrl+I, edit a cue's words and start", async ({ page }) => {
  await openBare(page);
  await pickFiles(page, CLIP, "ControlOrMeta+I");
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  await pickFiles(page, { name: "film.srt", mimeType: "application/x-subrip", buffer: Buffer.from(SRT, "utf8") }, "ControlOrMeta+I");
  await expect(page.locator("#tl-summary")).toContainText("3 clips");
  const words = page.getByTestId("text-words");
  await expect(words).toHaveValue("Hello world");
  await tabTo(page, words, 40);
  await typeInto(page, "Hola keys");
  await page.keyboard.press("Tab");
  await expect.poll(async () => (await texts(page)).map((x) => x.text)).toContain("Hola keys");
  const start = page.getByTestId("cue-start");
  await tabTo(page, start, 30);
  await typeInto(page, "0.1");
  await page.keyboard.press("Enter");
  await expect(start).toHaveValue("0.100");
});
