import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

/**
 * M5 lane I (wave 3, `docs/m5/LEDGER.md`): music fits the video on import (BL-4), "Try a sample" on the empty editor and Import subtitles in the Captions
 * tool (BL-8), the export preview in the project's own shape (B0-25), the RGB parade (CI-01). Desktop and phone (390x844; 360x640 in the PR shots).
 * `LANE_I_SHOTS=<dir>` saves screenshots.
 */
const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4");
const PORTRAIT = resolve("tests/fixtures/phone-portrait60.mp4");
const SHOTS = process.env.LANE_I_SHOTS;
const TICKS = 705_600_000;

function wav(seconds: number): Buffer {
  const rate = 8000, n = rate * seconds, b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((i / rate) * 2 * Math.PI * 330) * 6000), 44 + i * 2);
  return b;
}

type Clip = { start: number; duration: number; audio?: { fade_out?: number } };
type Win = { __overcutStore: { getState(): { project: { sequences: { tracks: { kind: string; clips: Clip[] }[] }[] } } } };
const tracks = (page: Page) => page.evaluate(() => (window as unknown as Win).__overcutStore.getState().project.sequences[0]!.tracks.map((t) => ({ kind: t.kind, clips: t.clips.map((c) => ({ start: c.start, duration: c.duration, fade: c.audio?.fade_out ?? 0 })) })));

async function boot(page: Page, phone: boolean) {
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
}
const shot = async (page: Page, name: string, phone: boolean) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${phone ? "phone" : "desktop"}.png` }); };

test("BL-4: music longer than the video is cut at the video's end on import, with a fade-out; the tail comes back with Undo", async ({ page }, info) => {
  test.setTimeout(120_000);
  const phone = info.project.name === "phone";
  await boot(page, phone);
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  await page.getByTestId("media-input").setInputFiles({ name: "song.wav", mimeType: "audio/wav", buffer: wav(30) });
  await expect(page.getByTestId("tl-fit-done")).toContainText("Music trimmed to", { timeout: 30_000 });
  await expect(page.getByTestId("tl-fit-toast")).toHaveCount(0); // the "Sound runs past the video" offer is gone
  const ts = await tracks(page);
  const picEnd = Math.max(...ts.filter((t) => t.kind === "video").flatMap((t) => t.clips.map((c) => c.start + c.duration)));
  const song = ts.filter((t) => t.kind === "audio").flatMap((t) => t.clips).find((c) => c.duration > 0 && c.start + c.duration === picEnd && c.fade > 0);
  expect(song, "a sound clip ends with the picture and fades out").toBeTruthy();
  expect(song!.fade).toBeLessThanOrEqual(2 * TICKS);
  await shot(page, "bl4-trimmed", phone);
  await page.getByTestId("tl-fit-undo").click();
  await expect.poll(async () => Math.max(...(await tracks(page)).flatMap((t) => t.clips.map((c) => c.start + c.duration)))).toBeGreaterThan(20 * TICKS);
});

test("BL-8: the empty editor offers Try a sample next to Import; the sample lands as a clip", async ({ page }, info) => {
  test.setTimeout(90_000);
  const phone = info.project.name === "phone";
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await expect(page.getByTestId("preview-import")).toBeVisible();
  const sample = page.getByTestId("preview-sample");
  await expect(sample).toBeVisible();
  const b = (await sample.boundingBox())!;
  expect(b.height).toBeGreaterThanOrEqual(43.5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await shot(page, "bl8-empty", phone);
  await sample.click();
  await expect(page.locator("#tl-summary")).toContainText(/clip/, { timeout: 30_000 });
  await expect(page.getByTestId("preview-sample")).toHaveCount(0);
});

test("BL-8: Import subtitles in the Captions tool adds a subtitle track from an .srt", async ({ page }, info) => {
  test.setTimeout(90_000);
  const phone = info.project.name === "phone";
  await boot(page, phone);
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  if (phone) await page.getByTestId("strip-captions").click();
  else await page.getByRole("button", { name: /^Captions/ }).first().click();
  await expect(page.getByTestId("captions-tool")).toBeVisible();
  const btn = page.getByTestId("captions-import");
  await expect(btn).toHaveText(/Import subtitles \(\.srt, \.vtt\)/);
  expect((await btn.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
  await shot(page, "bl8-captions", phone);
  const srt = "1\n00:00:00,000 --> 00:00:01,000\nHello there\n\n2\n00:00:01,000 --> 00:00:02,000\nSecond cue\n";
  await page.getByTestId("captions-import-input").setInputFiles({ name: "film.srt", mimeType: "application/x-subrip", buffer: Buffer.from(srt, "utf8") });
  await expect.poll(() => page.evaluate(() => (window as unknown as { __overcutStore: { getState(): { project: { sequences: { tracks: { subtitle_style?: unknown; clips: unknown[] }[] }[] } } } }).__overcutStore.getState().project.sequences[0]!.tracks.find((t) => t.subtitle_style)?.clips.length ?? 0)).toBe(2);
});

test("B0-25: the export preview has the project's own shape (a 9:16 video is a tall frame)", async ({ page }, info) => {
  test.setTimeout(90_000);
  const phone = info.project.name === "phone";
  await boot(page, phone);
  await page.getByTestId("media-input").setInputFiles(PORTRAIT);
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 30_000 });
  await page.getByTestId("export-open").click();
  const frame = page.getByTestId("export-frame").first();
  await expect(frame).toBeVisible();
  const f = (await frame.boundingBox())!;
  expect(f.height, "taller than wide").toBeGreaterThan(f.width);
  expect(Math.abs(f.width / f.height - 9 / 16), "9:16").toBeLessThan(0.05);
  await shot(page, "b025-export", phone);
});

test("CI-01: the scopes have an RGB parade next to Waveform, Vector and Levels", async ({ page }, info) => {
  test.setTimeout(90_000);
  const phone = info.project.name === "phone";
  await boot(page, phone);
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 30_000 });
  await page.keyboard.press("Alt+v");
  await expect(page.getByTestId("scopes")).toBeVisible();
  for (const id of ["scopes-waveform", "scopes-parade", "scopes-vector", "scopes-histogram", "scopes-close"]) {
    const b = (await page.getByTestId(id).boundingBox())!;
    expect(b.height, id).toBeGreaterThanOrEqual(43.5);
    expect(b.width, id).toBeGreaterThanOrEqual(43.5);
  }
  await page.getByTestId("scopes-parade").click();
  await expect(page.getByTestId("scopes")).toHaveAttribute("data-kind", "parade");
  await expect(page.getByTestId("scopes-view").locator("canvas")).toHaveCount(1, { timeout: 15_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await shot(page, "ci01-parade", phone);
});
