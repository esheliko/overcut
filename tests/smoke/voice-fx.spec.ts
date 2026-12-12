import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { originShift } from "./timeline-geometry";
import { reveal, stripTool } from "./phone-tools"; // M5 B0-13: Edit, Crop, Replace, Extend, Detach, Group and Keyframe open from the strip's More

/**
 * M3 T3-04 **voice effects** (`docs/features/clip-audio.md` "Voice effects"), desktop and phone: the clip's Audio tab has a Voice effect picker
 * (None by default, 44 px); Higher voice at 100% is written and the production export plays the 440 Hz test tone an octave up (880 Hz +-1%,
 * the length kept) at about its level; None puts the plain tone back. Screenshots of the picker at 1280x800 and 360x640.
 */
const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4"); // 160x120, 30 fps, 1 s, testsrc + 440 Hz sine at 1/8 (-18 dBFS)
const BYTES = readFileSync(CLIP).toString("base64");

type Win = {
  __overcut: { engine: { editing: { project(): Promise<unknown> } } };
  __overcutStore: { apply(o: unknown[]): Promise<unknown> };
};
type Fx = { preset: string; amount: number };
type Voice = { effect: string; amount: number };
type Clip = { id: string; link?: string; audio?: { volume?: number; denoise?: number; fx?: Fx; voice?: Voice } };
type P = { media: { id: string }[]; sequences: { id: string; tracks: { id: string; kind: string; name: string; fx?: Fx | null; clips: Clip[] }[] }[] };

async function open(page: Page, phone: boolean): Promise<void> {
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
}

async function project(page: Page): Promise<P> {
  return page.evaluate(async () => (await (window as unknown as Win).__overcut.engine.editing.project()) as P);
}

const sound = async (page: Page) => (await project(page)).sequences[0]!.tracks.find((t) => t.kind === "audio")!.clips[0]!.audio;

/** Export the project as it is; the decoded left channel of the first second (48 kHz). */
async function exportedPcm(page: Page): Promise<number[]> {
  return page.evaluate(async (bytes) => {
    type Engine = {
      editing: { project(): Promise<unknown> };
      export: { start(s: unknown): Promise<{ result: Promise<{ file(): Promise<File>; remove(): Promise<void> }> }> };
      media: { open(b: Blob, o: unknown): Promise<{ audio(start: number, count: number): Promise<Float32Array>; close(): Promise<void> }> };
    };
    const { engine } = (window as unknown as { __overcut: { engine: Engine } }).__overcut;
    const p = (await engine.editing.project()) as { media: { id: string }[]; sequences: { id: string }[] };
    const blob = new Blob([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], { type: "video/mp4" });
    const job = await engine.export.start({ sequence: p.sequences[0]!.id, sources: { [p.media[0]!.id]: blob }, container: "webm", videoCodec: "vp9", videoBitrate: 1_000_000, hardware: "prefer-software", creationTime: 1_700_000_000_000 });
    const res = await job.result;
    const h = await engine.media.open(await res.file(), { gpu: false, audioRate: 48_000 });
    const pcm = await h.audio(0, 48_000);
    await h.close();
    await res.remove();
    return Array.from({ length: Math.min(48_000, pcm.length / 2) }, (_, i) => pcm[2 * i]!); // interleaved stereo: the left channel
  }, BYTES);
}

async function noOverflow(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

/** A screenshot of the new controls at the size the PR shows (360x640 on the phone run), then the run's own size again. */
async function shot(page: Page, phone: boolean, name: string, path: string): Promise<void> {
  const before = page.viewportSize()!;
  if (phone) await page.setViewportSize({ width: 360, height: 640 });
  await page.waitForTimeout(300);
  await noOverflow(page);
  await page.screenshot({ path });
  if (phone) await page.setViewportSize(before);
  console.log(`screenshot ${name}: ${path}`);
}


/** Frequency of a steady tone from its rising zero crossings over 0.2-0.8 s, and its RMS there. */
function tone(x: number[]): { hz: number; rms: number } {
  let first = -1, last = 0, n = 0, s = 0, m = 0;
  for (let i = Math.floor(0.2 * 48_000); i < Math.floor(0.8 * 48_000) && i < x.length; i++) {
    s += x[i]! * x[i]!; m++;
    if (x[i - 1]! < 0 && x[i]! >= 0) {
      const t = i - 1 + -x[i - 1]! / (x[i]! - x[i - 1]!);
      if (first < 0) first = t; else n++;
      last = t;
    }
  }
  return { hz: (n * 48_000) / (last - first), rms: Math.sqrt(s / Math.max(1, m)) };
}

test("voice effect: Higher voice in the Audio tab; the export plays the tone an octave up", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  test.setTimeout(240_000);
  await open(page, phone);
  const plain = tone(await exportedPcm(page));
  expect(Math.abs(plain.hz - 440)).toBeLessThan(4);
  const canvas = page.getByTestId("timeline-canvas");
  await page.waitForTimeout(400);
  const box = (await canvas.boundingBox())!;
  const dg = await originShift(page);
  if (phone) await page.touchscreen.tap(box.x + dg + 68, box.y + 56);
  else await page.mouse.click(box.x + dg + 68, box.y + 56);
  if (phone) await stripTool(page, "edit");
  await page.getByRole("tab", { name: "Audio" }).click();

  const pick = page.getByTestId("audio-voice-effect");
  await reveal(pick); // M5 B0-16: the Clean up and effects part of the phone sheet
  await pick.scrollIntoViewIfNeeded();
  await expect(pick).toHaveValue("");
  await expect(page.getByTestId("audio-voiceAmount")).toHaveCount(0);
  expect((await pick.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await pick.selectOption("pitch_up");
  await expect.poll(async () => (await sound(page))?.voice).toEqual({ effect: "pitch_up", amount: 0.5 });
  const amount = page.getByTestId("audio-voiceAmount");
  await expect(amount).toHaveValue("50");
  await amount.fill("100");
  await amount.blur();
  await expect.poll(async () => (await sound(page))?.voice).toEqual({ effect: "pitch_up", amount: 1 });
  await pick.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await shot(page, phone, "voice effect", info.outputPath(`voice-${phone ? "360x640" : "1280x800"}.png`));

  const t0 = Date.now();
  const up = tone(await exportedPcm(page));
  console.log(`voice effect export (${info.project.name}): plain ${plain.hz.toFixed(1)} Hz rms ${plain.rms.toFixed(4)}; higher voice ${up.hz.toFixed(1)} Hz rms ${up.rms.toFixed(4)}, ${Date.now() - t0} ms`);
  expect(Math.abs(up.hz / 880 - 1)).toBeLessThan(0.01);
  expect(Math.abs(20 * Math.log10(up.rms / plain.rms))).toBeLessThan(3);

  await pick.selectOption("");
  await expect.poll(async () => (await sound(page))?.voice).toBeUndefined();
  await expect(page.getByTestId("audio-voiceAmount")).toHaveCount(0);
});
