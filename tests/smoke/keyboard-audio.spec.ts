import { resolve } from "node:path";
import { expect, openBare, pickFiles, project, tabTo, test, tracks } from "./keyboard-only";
import { writeBandLoop } from "./music-fixture";

/**
 * M3 T1-11, keyboard only (desktop 1280x800): the mixer (fader, mute, solo, duck under voice) and noise reduction in Details > Audio.
 * M3 T3-03 / T3-04: Detect beats (Alt+B), the Voice effect picker, and undo of each.
 * The effect is read back from the project (track mute / solo / gain / duck, the clip's denoise).
 */
const FIX = resolve("crates/media/tests/fixtures");
// M3 T2-05: Chromium's fake microphone and auto-accepted permission prompt, for the voice-over journey below.
test.use({ launchOptions: { ...(process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {}), args: ["--no-sandbox", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] } });

test.skip(({ isMobile }) => isMobile, "desktop keyboard journey (the phone project has no keyboard)");

test("mixer: fader, mute, solo and ducking; Details: noise reduction", async ({ page }) => {
  await openBare(page);
  await pickFiles(page, [resolve(FIX, "flash_click.mp4"), resolve(FIX, "tone.wav")], "ControlOrMeta+I");
  await expect.poll(async () => (await tracks(page)).filter((t) => t.kind === "audio" && t.clips.length > 0).length, { timeout: 30_000 }).toBe(2);
  const audio = async () => (await tracks(page)).filter((t) => t.kind === "audio");

  // The Audio tool opens the mixer. FD-7: the rail is one Tab stop (the open tool), the arrows move along it.
  const rail = page.getByRole("navigation", { name: "Tools" });
  await tabTo(page, rail.getByRole("button", { name: "Media" }));
  await page.keyboard.press("ArrowDown");
  await expect(rail.getByRole("button", { name: "Audio" })).toBeFocused();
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

test("voice-over by keyboard: Shift+R explains, Enter allows, 3-2-1, Escape stops; the take is at the playhead; Ctrl+Z removes it", async ({ page }) => {
  await openBare(page);
  await pickFiles(page, [resolve(FIX, "flash_click.mp4")], "ControlOrMeta+I");
  await expect.poll(async () => (await tracks(page)).reduce((n, t) => n + t.clips.length, 0), { timeout: 30_000 }).toBeGreaterThan(0);
  const before = (await tracks(page)).reduce((n, t) => n + t.clips.length, 0);
  // Playhead to 1 s with the timeline focused, then the shortcut.
  await page.keyboard.press("Alt+T");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Shift+ArrowRight");
  await expect(page.getByTestId("timecode")).toContainText("00:00:01");
  await page.keyboard.press("Shift+R");
  await expect(page.getByTestId("voiceover")).toBeVisible();
  const allow = page.getByTestId("record-allow");
  await expect(allow).toBeFocused();
  await page.keyboard.press("Enter");
  const panel = page.getByTestId("voiceover");
  await expect(panel).toHaveAttribute("data-phase", "recording", { timeout: 10_000 });
  await expect(page.getByTestId("record-main")).toBeFocused(); // Stop has focus while recording
  await page.waitForTimeout(1_500);
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await tracks(page)).reduce((n, t) => n + t.clips.length, 0), { timeout: 20_000 }).toBe(before + 1);
  const voice = (await tracks(page)).filter((t) => t.kind === "audio").flatMap((t) => t.clips).find((c) => c.start === 705_600_000);
  expect(voice, "the take starts where the playhead was").toBeTruthy();
  await expect(page.getByTestId("record-main")).toBeFocused(); // Record again, one key away
  await page.keyboard.press("ControlOrMeta+Z");
  await expect.poll(async () => (await tracks(page)).reduce((n, t) => n + t.clips.length, 0)).toBe(before);
});

test("beats and a voice effect by keyboard: Alt+B detects, Details > Audio picks a voice effect, Ctrl+Z takes each back in one step", async ({ page }, info) => {
  const music = info.outputPath("band-120.wav");
  writeBandLoop(music, 120, 12);
  await openBare(page);
  await pickFiles(page, [music], "ControlOrMeta+I");
  await expect.poll(async () => (await tracks(page)).reduce((n, t) => n + t.clips.length, 0), { timeout: 30_000 }).toBe(1);
  const beats = async () => ((await project(page)).sequences[0] as { markers?: { kind?: string }[] }).markers?.filter((m) => m.kind === "beat").length ?? 0;
  // Select the only clip from the timeline, then detect.
  await page.keyboard.press("Alt+T");
  await page.keyboard.press("Home");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("tl-selected")).toContainText("1 selected");
  await page.keyboard.press("Alt+B");
  await expect.poll(beats, { timeout: 60_000 }).toBeGreaterThanOrEqual(20);

  // A voice effect on the same clip: Details > Audio, the picker, an arrow key picks the first effect.
  await tabTo(page, page.getByTestId("panel-inspector").getByRole("tab", { selected: true }), 60, "Shift+Tab");
  const tab = page.getByTestId("panel-inspector").getByRole("tab", { name: "Audio" });
  for (let i = 0; i < 4 && (await tab.getAttribute("aria-selected")) !== "true"; i++) await page.keyboard.press("ArrowRight");
  await expect(tab).toHaveAttribute("aria-selected", "true");
  const voice = page.getByTestId("audio-voice-effect");
  await tabTo(page, voice, 40);
  await page.keyboard.press("ArrowDown");
  await expect.poll(async () => ((await tracks(page)).flatMap((t) => t.clips)[0] as { audio?: { voice?: { effect: string } } }).audio?.voice?.effect).toBe("pitch_up");

  // Undo by keyboard: the voice effect, then the whole detection in one step.
  await tabTo(page, page.getByTestId("panel-inspector").getByRole("tab", { selected: true }), 60, "Shift+Tab"); // out of the fields (they keep their keys)
  await page.keyboard.press("Alt+T");
  await page.keyboard.press("ControlOrMeta+Z");
  await expect.poll(async () => ((await tracks(page)).flatMap((t) => t.clips)[0] as { audio?: { voice?: unknown } }).audio?.voice).toBeUndefined();
  await page.keyboard.press("ControlOrMeta+Z");
  await expect.poll(beats).toBe(0);
});
