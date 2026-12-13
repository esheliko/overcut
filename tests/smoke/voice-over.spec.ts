import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";

/**
 * M3 T2-05 voice-over (`docs/features/voice-over.md`), desktop 1280x800 and phone 390x844. Chromium's fake microphone (a tone with a beep) and its
 * auto-accepted permission prompt stand in for a person: a 3 s take lands at the playhead on an audio track, its length matches the time recorded,
 * the WAV holds sound, undo removes it in one step, and it is still there after a reload (kept like imported media). A denied permission fails soft.
 */
const FAKE_MIC = ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"];
test.use({ launchOptions: { ...(process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {}), args: ["--no-sandbox", ...FAKE_MIC] } });

const TICKS = 705_600_000;
const FIX = resolve("crates/media/tests/fixtures");

type Clip = { id: string; media: string; start: number; duration: number };
type Proj = { media: { id: string; name: string; uri: string }[]; sequences: { tracks: { kind: string; clips: Clip[] }[] }[] };
const project = (page: Page): Promise<Proj> => page.evaluate(async () => {
  const { session } = (window as unknown as { __overcut: { session: { editing: { project(): Promise<unknown> } } } }).__overcut;
  return (await session.editing.project()) as Proj;
});
const take = async (page: Page) => {
  const p = await project(page);
  const m = p.media.find((x) => /^Voice-over \d+\.wav$/.test(x.name));
  const clip = m ? p.sequences[0]!.tracks.filter((t) => t.kind === "audio").flatMap((t) => t.clips).find((c) => c.media === m.id) : undefined;
  return { media: m, clip };
};

async function open(page: Page) {
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
}

/** The Voice-over tool: since the full UX pass it opens from Audio (the desktop rail's Audio, or the phone strip's, a sheet), then its Voice-over button. */
async function openVoiceOver(page: Page) {
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Audio", exact: true }).click();
  await page.getByTestId("audio-voiceover").click();
  await expect(page.getByTestId("voiceover")).toBeVisible();
}

test("record a 3 s voice-over at the playhead: lands on an audio track, holds sound, undo removes it, a reload keeps it", async ({ page }) => {
  await open(page);
  const phone = (page.viewportSize()?.width ?? 0) < 720;
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(resolve(FIX, "flash_click.mp4"));
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  // The playhead to 1 s (timeline focused, nothing selected).
  await page.keyboard.press("Alt+T");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Shift+ArrowRight");
  await expect(page.getByTestId("timecode")).toContainText("00:00:01", { timeout: 5_000 });

  await openVoiceOver(page);
  const panel = page.getByTestId("voiceover");
  await expect(page.getByTestId("record-mute")).toBeChecked(); // the default: the video's sound is muted while recording
  await page.getByTestId("record-main").click();
  // The permission is explained before the browser asks.
  await expect(page.getByTestId("record-explain")).toBeVisible();
  await page.getByTestId("record-allow").click();
  await expect(page.getByTestId("record-count")).toBeVisible({ timeout: 10_000 });
  await expect(panel).toHaveAttribute("data-phase", "recording", { timeout: 10_000 });
  await expect(page.getByTestId("record-level")).toBeVisible();
  const t0 = Date.now();
  // The meter follows the microphone (the fake device beeps about once a second).
  await expect.poll(async () => Number(await page.getByTestId("record-level").getAttribute("aria-valuenow")), { timeout: 2_900, intervals: [50] }).toBeGreaterThan(-60);
  await page.waitForTimeout(Math.max(0, 3_000 - (Date.now() - t0)));
  await expect(page.getByTestId("record-elapsed")).toHaveText(/0:0[23]/);
  await page.keyboard.press("Space"); // Space stops (and does not reach the player)
  await expect.poll(async () => !!(await take(page)).clip, { timeout: 20_000 }).toBe(true);
  await expect(panel).toHaveAttribute("data-take-ms", /\d+/);

  const { media, clip } = await take(page);
  const wallMs = Number(await panel.getAttribute("data-take-ms"));
  const seconds = clip!.duration / TICKS;
  expect(media!.name).toBe("Voice-over 1.wav");
  expect(clip!.start).toBe(TICKS); // where the playhead was
  expect(Math.abs(seconds - wallMs / 1000)).toBeLessThan(0.1); // the file is as long as the time recorded: no samples lost
  expect(seconds).toBeGreaterThan(2.9);
  expect(seconds).toBeLessThan(3.6);
  // Playback stopped with the take and the playhead did not jump back.
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();

  // One undo step removes the clip and the media; redo brings both back.
  await page.keyboard.press("ControlOrMeta+Z");
  await expect.poll(async () => (await take(page)).media).toBeUndefined();
  await page.keyboard.press("ControlOrMeta+Shift+Z");
  await expect.poll(async () => !!(await take(page)).clip).toBe(true);

  // Kept on the device like imported media; the WAV holds the microphone's sound (the fake device beeps).
  const key = media!.uri.replace(/^kept:/, "");
  expect(media!.uri).toMatch(/^kept:/);
  const peak = await page.waitForFunction(async (k) => {
    try {
      const d = await (await navigator.storage.getDirectory()).getDirectoryHandle("overcut-media");
      await d.getFileHandle(`${k}.json`);
      const buf = await (await (await d.getFileHandle(k)).getFile()).arrayBuffer();
      const pcm = new Int16Array(buf, 44, (buf.byteLength - 44) >> 1);
      let max = 0;
      for (const v of pcm) max = Math.max(max, Math.abs(v));
      return max;
    } catch { return 0; }
  }, key, { timeout: 20_000 });
  expect(await peak.jsonValue()).toBeGreaterThan(300);

  await page.reload();
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect.poll(async () => (await take(page)).clip?.start, { timeout: 20_000 }).toBe(TICKS);
  await expect(page.getByTestId("offline-note")).toHaveCount(0);
  // It plays back: from the take's start, the player runs and the clock moves.
  await page.keyboard.press("Alt+T");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Shift+ArrowRight");
  await expect(page.getByTestId("timecode")).toContainText("00:00:02");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.getByTestId("timecode")).toContainText("00:00:03", { timeout: 5_000 });
  await expect(page.getByTestId("error-screen")).toHaveCount(0);
});

test("a blocked microphone fails soft: the panel says how to allow it, nothing is added", async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("Permission denied", "NotAllowedError"));
  });
  await open(page);
  await openVoiceOver(page);
  await page.getByTestId("record-main").click();
  await page.getByTestId("record-allow").click();
  const note = page.getByTestId("record-denied");
  await expect(note).toBeVisible();
  await expect(note).toContainText("Microphone access is blocked");
  await expect(note).toContainText("Allow");
  await expect(page.getByTestId("voiceover")).toHaveAttribute("data-phase", "idle");
  expect((await project(page)).media).toHaveLength(0);
  // Record is still there to try again.
  await expect(page.getByTestId("record-main")).toBeEnabled();
});
