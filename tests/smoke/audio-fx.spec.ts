import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { originShift } from "./timeline-geometry";
import { reveal, stripTool } from "./phone-tools"; // M5 B0-13: Edit, Crop, Replace, Extend, Detach, Group and Keyframe open from the strip's More

/**
 * M3 T2-03 **sound presets** (`docs/features/clip-audio.md`, `docs/features/mixer.md`), desktop and phone:
 * - the clip's Audio tab: the Sound preset picker (None by default, 44 px), picking Podcast shows Amount (100%), 50% is written, a volume change
 *   keeps it; the production export runs it: the 440 Hz test tone at -18 dBFS comes out +3.5 dB +- 1 (the compressor's static curve: 6 dB over
 *   -24 at 4:1 is -4.5 dB, plus 8 dB makeup; the EQ is flat at 440 Hz), None puts the plain sound back;
 * - the mixer strip: a track preset (Remove hum) and its amount picker, 44 px; the export with it keeps the tone within 0.5 dB (notches only at
 *   50/60 Hz and harmonics).
 * Screenshots at 1280x800 and 360x640 go to the test output.
 */
const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4"); // 160x120, 30 fps, 1 s, testsrc + 440 Hz sine at 1/8 (-18 dBFS)
const BYTES = readFileSync(CLIP).toString("base64");

type Win = {
  __overcut: { engine: { editing: { project(): Promise<unknown> } } };
  __overcutStore: { apply(o: unknown[]): Promise<unknown> };
};
type Fx = { preset: string; amount: number };
type Clip = { id: string; link?: string; audio?: { volume?: number; denoise?: number; fx?: Fx } };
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

/** Export the project as it is; RMS of the decoded sound over 0.1-0.9 s (both channels). */
async function exportedRms(page: Page): Promise<number> {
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
    let s = 0, n = 0;
    for (let i = Math.floor(0.1 * 48_000) * 2; i < Math.floor(0.9 * 48_000) * 2 && i < pcm.length; i++) { s += pcm[i]! * pcm[i]!; n++; }
    return Math.sqrt(s / Math.max(1, n));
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

const db = (a: number, b: number) => 20 * Math.log10(a / b);

test("sound preset: pick Podcast in the Audio tab, set its amount, keep it across a volume edit; the export compresses as designed", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  test.setTimeout(240_000);
  await open(page, phone);
  const reference = await exportedRms(page);
  expect(reference, "the test clip has sound").toBeGreaterThan(0.01);
  const canvas = page.getByTestId("timeline-canvas");
  await page.waitForTimeout(400);
  const box = (await canvas.boundingBox())!;
  const dg = await originShift(page);
  if (phone) await page.touchscreen.tap(box.x + dg + 68, box.y + 56);
  else await page.mouse.click(box.x + dg + 68, box.y + 56);
  if (phone) await stripTool(page, "edit");
  await page.getByRole("tab", { name: "Audio" }).click();

  await reveal(page.getByTestId("audio-fx-preset")); // M5 B0-16: open its part of the phone sheet
  const pick = page.getByTestId("audio-fx-preset");
  await pick.scrollIntoViewIfNeeded();
  await expect(pick).toHaveValue("");
  await expect(page.getByTestId("audio-fxAmount")).toHaveCount(0);
  expect((await pick.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await pick.selectOption("podcast");
  await expect.poll(async () => (await sound(page))?.fx).toEqual({ preset: "podcast", amount: 1 });
  const amount = page.getByTestId("audio-fxAmount");
  await expect(amount).toHaveValue("100");
  await amount.fill("50");
  await amount.blur();
  await expect.poll(async () => (await sound(page))?.fx).toEqual({ preset: "podcast", amount: 0.5 });
  await pick.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await shot(page, phone, "sound preset", info.outputPath(`preset-${phone ? "360x640" : "1280x800"}.png`));
  // A volume change keeps the preset.
  await reveal(page.getByTestId("audio-volume")); // M5 B0-16: the Volume part of the phone sheet
  await page.getByTestId("audio-volume").fill("90");
  await page.getByTestId("audio-volume").blur();
  await expect.poll(async () => await sound(page)).toEqual({ volume: 0.9, fx: { preset: "podcast", amount: 0.5 } });
  await page.getByTestId("audio-volume").fill("100");
  await page.getByTestId("audio-volume").blur();
  await reveal(amount); // and back to Clean up and effects
  await amount.fill("100");
  await amount.blur();
  await expect.poll(async () => await sound(page)).toEqual({ fx: { preset: "podcast", amount: 1 } });

  const t0 = Date.now();
  const pressed = await exportedRms(page);
  const gain = db(pressed, reference);
  console.log(`podcast preset export (${info.project.name}): plain rms ${reference.toFixed(4)}, podcast ${pressed.toFixed(4)} (${gain.toFixed(2)} dB, design +3.5), ${Date.now() - t0} ms`);
  expect(Math.abs(gain - 3.5)).toBeLessThan(1);

  await pick.selectOption("");
  await expect.poll(async () => (await sound(page))?.fx).toBeUndefined();
  await expect(page.getByTestId("audio-fxAmount")).toHaveCount(0);
});

test("track preset: the mixer strip puts Remove hum on A1 with an amount; the tone passes through the export", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  test.setTimeout(240_000);
  await open(page, phone);
  const reference = await exportedRms(page);
  if (phone) await page.getByTestId("strip-audio").click();
  else await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Audio" }).click();
  await expect(page.getByTestId("mixer")).toBeVisible();
  const pick = page.getByTestId("mixer-fx-A1");
  await pick.scrollIntoViewIfNeeded();
  await expect(pick).toHaveValue("");
  await expect(page.getByTestId("mixer-fx-amount-A1")).toHaveCount(0);
  await pick.selectOption("remove_hum");
  const a1 = async () => (await project(page)).sequences[0]!.tracks.find((t) => t.name === "A1")!;
  await expect.poll(async () => (await a1()).fx).toEqual({ preset: "remove_hum", amount: 1 });
  const amount = page.getByTestId("mixer-fx-amount-A1");
  await expect(amount).toHaveValue("1");
  for (const el of [pick, amount]) {
    const b = (await el.boundingBox())!;
    expect(b.height).toBeGreaterThanOrEqual(44);
    expect(b.width).toBeGreaterThanOrEqual(44);
  }
  await amount.selectOption("0.5");
  await expect.poll(async () => (await a1()).fx).toEqual({ preset: "remove_hum", amount: 0.5 });
  await shot(page, phone, "track preset", info.outputPath(`track-preset-${phone ? "360x640" : "1280x800"}.png`));
  await amount.selectOption("1");
  const out = await exportedRms(page);
  const diff = db(out, reference);
  console.log(`remove hum track export (${info.project.name}): plain ${reference.toFixed(4)}, with preset ${out.toFixed(4)} (${diff.toFixed(2)} dB)`);
  expect(Math.abs(diff)).toBeLessThan(0.5);
  await pick.selectOption("");
  await expect.poll(async () => (await a1()).fx ?? null).toBeNull();
});
