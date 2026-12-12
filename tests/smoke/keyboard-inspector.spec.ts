import { resolve } from "node:path";
import { expect, openBare, pickFiles, tabTo, test, typeInto } from "./keyboard-only";

/**
 * M3 T1-11, keyboard only (desktop 1280x800): Details edits on a selected clip: transform (position, scale), a keyframe (the field's diamond and
 * Shift+D), speed, volume and fades. Import with Ctrl/Cmd+I, select with Alt+T then Enter, reach the panel with Shift+Tab from the timeline.
 */
const CLIP = resolve("crates/media/tests/fixtures/flash_click.mp4");

test.skip(({ isMobile }) => isMobile, "desktop keyboard journey (the phone project has no keyboard)");

test("Details: transform, keyframe, speed, volume, fades by keyboard", async ({ page }) => {
  await openBare(page);
  await pickFiles(page, CLIP, "ControlOrMeta+I");
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  await page.keyboard.press("Alt+T");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("tl-selected")).toContainText("1 clip");

  // Transform: Shift+Tab back from the timeline into the Details panel, type a value, Enter.
  const posX = page.getByTestId("insp-position_x");
  await tabTo(page, posX, 40, "Shift+Tab");
  await typeInto(page, "120");
  await page.keyboard.press("Enter");
  await expect(posX).toHaveValue("120");
  const scale = page.getByTestId("insp-scale_x");
  await tabTo(page, scale, 10);
  await typeInto(page, "80");
  await page.keyboard.press("Enter");
  await expect(scale).toHaveValue("80");
  // The slider next to it moves with the arrow keys.
  const rot = page.getByTestId("insp-slider-rotation");
  await tabTo(page, rot, 10);
  const r0 = Number(await rot.inputValue());
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => Number(await rot.inputValue())).toBeGreaterThan(r0);

  // Keyframes: the field's diamond (Enter), then Shift+D on the opacity at another time.
  const key = page.getByTestId("insp-key-opacity");
  await tabTo(page, key, 10);
  const label0 = await key.getAttribute("aria-label");
  await page.keyboard.press("Enter");
  await expect(key).not.toHaveAttribute("aria-label", label0 ?? "");
  await page.keyboard.press("Alt+T");
  await page.keyboard.press("Alt+Shift+ArrowRight"); // 30 frames on
  await page.keyboard.press("Shift+D");
  await expect(page.locator('.visually-hidden[role="status"], [role="status"].sr-only').first()).toBeAttached();
  await tabTo(page, key, 40, "Shift+Tab");
  await expect(key).not.toHaveAttribute("aria-label", label0 ?? "");

  // Tabs: arrow keys move between Video, Audio and Speed.
  const video = page.getByRole("tab", { name: "Video" });
  await tabTo(page, video, 28, "Shift+Tab"); // EP-17 / EP-18: Length and Fit, Fill, Stretch sit above Transform (four more stops)
  await page.keyboard.press("ArrowRight");
  const audio = page.getByRole("tab", { name: "Audio" });
  await expect(audio).toBeFocused();
  await expect(audio).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("audio-section")).toBeVisible();
  const volume = page.getByTestId("audio-volume");
  await tabTo(page, volume, 15);
  await typeInto(page, "50");
  await page.keyboard.press("Enter");
  await expect(volume).toHaveValue("50");
  const fadeIn = page.getByTestId("audio-fadeIn");
  await tabTo(page, fadeIn, 10);
  await typeInto(page, "0.5");
  await page.keyboard.press("Enter");
  await expect(fadeIn).toHaveValue("0.5");
  const fadeOut = page.getByTestId("audio-fadeOut");
  await tabTo(page, fadeOut, 10);
  await typeInto(page, "0.3");
  await page.keyboard.press("Enter");
  await expect(fadeOut).toHaveValue("0.3");

  await tabTo(page, audio, 25, "Shift+Tab");
  await page.keyboard.press("ArrowRight");
  const speedTab = page.getByRole("tab", { name: "Speed" });
  await expect(speedTab).toBeFocused();
  const two = page.getByTestId("speed-preset-2");
  await tabTo(page, two, 10);
  await page.keyboard.press("Enter");
  await expect(two).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("speed-field")).toHaveValue("2");
  // Undo goes back one step (speed back to 1x).
  await page.keyboard.press("Alt+T");
  await page.keyboard.press("ControlOrMeta+Z");
  await expect(page.getByTestId("speed-field")).toHaveValue("1");
});
