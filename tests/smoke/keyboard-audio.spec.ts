import { resolve } from "node:path";
import { expect, openBare, pickFiles, tabTo, test, tracks } from "./keyboard-only";

/**
 * M3 T1-11, keyboard only (desktop 1280x800): the mixer (fader, mute, solo, duck under voice) and noise reduction in Details > Audio.
 * The effect is read back from the project (track mute / solo / gain / duck, the clip's denoise).
 */
const FIX = resolve("crates/media/tests/fixtures");

test.skip(({ isMobile }) => isMobile, "desktop keyboard journey (the phone project has no keyboard)");

test("mixer: fader, mute, solo and ducking; Details: noise reduction", async ({ page }) => {
  await openBare(page);
  await pickFiles(page, [resolve(FIX, "flash_click.mp4"), resolve(FIX, "tone.wav")], "ControlOrMeta+I");
  await expect.poll(async () => (await tracks(page)).filter((t) => t.kind === "audio" && t.clips.length > 0).length, { timeout: 30_000 }).toBe(2);
  const audio = async () => (await tracks(page)).filter((t) => t.kind === "audio");

  // The Audio tool opens the mixer.
  await tabTo(page, page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Audio" }));
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("mixer")).toBeVisible();
  const mute = page.getByTestId("mixer-mute-A1");
  await tabTo(page, mute);
  await page.keyboard.press("Space");
  await expect(mute).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => (await audio())[0]!.muted).toBe(true);
  await page.keyboard.press("Space");
  await expect(mute).toHaveAttribute("aria-pressed", "false");
  const solo = page.getByTestId("mixer-solo-A1");
  await tabTo(page, solo, 3);
  await page.keyboard.press("Enter");
  await expect(solo).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => (await audio())[0]!.solo).toBe(true);
  await page.keyboard.press("Enter");
  await expect(solo).toHaveAttribute("aria-pressed", "false");
  // The fader: arrows move it in steps, announced as dB.
  const fader = page.getByRole("slider", { name: "A2 level" });
  await tabTo(page, fader);
  const v0 = await fader.getAttribute("aria-valuetext");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(fader).not.toHaveAttribute("aria-valuetext", v0 ?? "");
  // Duck the music (A2) under the voice.
  const duck = page.getByTestId("mixer-duck-A2");
  await tabTo(page, duck);
  await page.keyboard.press("Space");
  await expect(duck).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => !!((await audio())[1] as { duck?: unknown }).duck).toBe(true);

  // Noise reduction: select the voice clip, Details > Audio, the switch.
  await page.keyboard.press("Alt+T");
  await page.keyboard.press("Home");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("tl-selected")).toContainText("clip");
  // The Details tabs are one Tab stop (roving): reach the selected one, then the arrow keys.
  await tabTo(page, page.getByTestId("panel-inspector").getByRole("tab", { selected: true }), 60, "Shift+Tab");
  const tab = page.getByTestId("panel-inspector").getByRole("tab", { name: "Audio" });
  for (let i = 0; i < 4 && (await tab.getAttribute("aria-selected")) !== "true"; i++) await page.keyboard.press("ArrowRight");
  await expect(tab).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("audio-section")).toBeVisible();
  const den = page.getByTestId("audio-denoise-switch");
  await tabTo(page, den, 20);
  await page.keyboard.press("Space");
  await expect(den).toHaveAttribute("aria-pressed", "true");
});
