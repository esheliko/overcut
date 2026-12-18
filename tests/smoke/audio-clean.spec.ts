import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { originShift } from "./timeline-geometry";
import { reveal, stripTool } from "./phone-tools"; // M5 B0-13: Edit, Crop, Replace, Extend, Detach, Group and Keyframe open from the strip's More

/**
 * M3 wave 4 audio (`docs/features/clip-audio.md`, `docs/features/mixer.md`), desktop and phone:
 * - T1-08 **Reduce noise**: the clip's Audio tab has the switch (off by default, 44 px); on, it shows Strength (50%), a volume change keeps it, off and on
 *   again brings the strength back; the export runs it and the test tone comes out at its level.
 * - T2-02 **Duck under voice**: the mixer strip marks A2 as music (-12 dB by default, 44 px, the depth picker); with a voice on A1 (kept nearly silent so
 *   only the music is measured) the exported music is 12 dB +- 1 quieter than with ducking off (production export, decoded again).
 * Screenshots of the new controls at 1280x800 and 360x640 go to the test output.
 */
const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4"); // 160x120, 30 fps, 1 s, testsrc + sine
const BYTES = readFileSync(CLIP).toString("base64");

type Win = {
  __overcut: { engine: { editing: { project(): Promise<unknown> } } };
  __overcutStore: { apply(o: unknown[]): Promise<unknown> };
};
type Clip = { id: string; link?: string; audio?: { volume?: number; denoise?: number } };
type P = { media: { id: string }[]; sequences: { id: string; tracks: { id: string; kind: string; name: string; duck?: { amount_db: number; attack: number; release: number } | null; clips: Clip[] }[] }[] };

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

test("reduce noise: the Audio tab's switch, its strength, kept across edits; the export runs it", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  test.setTimeout(240_000);
  await open(page, phone);
  const reference = await exportedRms(page);
  expect(reference, "the test clip has sound").toBeGreaterThan(0.01);
  // Select the clip (its picture: the edit lands on the linked sound) and open the Audio tab.
  const canvas = page.getByTestId("timeline-canvas");
  await page.waitForTimeout(400);
  const box = (await canvas.boundingBox())!;
  const dg = await originShift(page);
  if (phone) await page.touchscreen.tap(box.x + dg + 68, box.y + 56);
  else await page.mouse.click(box.x + dg + 68, box.y + 56);
  if (phone) await stripTool(page, "edit");
  await page.getByRole("tab", { name: "Audio" }).click();

  await reveal(page.getByTestId("audio-denoise-switch")); // M5 B0-16: open its part of the phone sheet
  const sw = page.getByTestId("audio-denoise-switch");
  await sw.scrollIntoViewIfNeeded();
  await expect(sw).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("audio-denoise")).toHaveCount(0); // no strength while off
  expect((await sw.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect((await sound(page))?.denoise).toBeUndefined();

  await sw.click();
  await expect(sw).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("audio-denoise")).toHaveValue("50");
  await expect.poll(async () => (await sound(page))?.denoise).toBe(0.5);
  await page.getByTestId("audio-denoise").fill("80");
  await page.getByTestId("audio-denoise").blur();
  await expect.poll(async () => (await sound(page))?.denoise).toBe(0.8);
  await sw.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await shot(page, phone, "reduce noise", info.outputPath(`reduce-noise-${phone ? "360x640" : "1280x800"}.png`));

  // A volume change keeps it.
  await reveal(page.getByTestId("audio-volume")); // M5 B0-16: the Volume part of the phone sheet
  await page.getByTestId("audio-volume").fill("90");
  await page.getByTestId("audio-volume").blur();
  await expect.poll(async () => await sound(page)).toEqual({ volume: 0.9, denoise: 0.8 });
  // Off, then on again: the strength comes back.
  await reveal(sw); // and back to Clean up and effects
  await sw.click();
  await expect(sw).toHaveAttribute("aria-pressed", "false");
  await expect.poll(async () => (await sound(page))?.denoise).toBeUndefined();
  await sw.click();
  await expect(page.getByTestId("audio-denoise")).toHaveValue("80");
  await reveal(page.getByTestId("audio-volume")); // M5 B0-16: the Volume part of the phone sheet
  await page.getByTestId("audio-volume").fill("100");
  await page.getByTestId("audio-volume").blur();
  await expect.poll(async () => await sound(page)).toEqual({ denoise: 0.8 });

  // The export cleans the sound: the steady test tone stays within 1.5 dB of the plain export.
  const cleaned = await exportedRms(page);
  const diff = 20 * Math.log10(cleaned / reference);
  console.log(`reduce noise export (${info.project.name}): plain rms ${reference.toFixed(4)}, cleaned ${cleaned.toFixed(4)} (${diff.toFixed(2)} dB)`);
  expect(Math.abs(diff)).toBeLessThan(1.5);
});

test("duck under voice: mark A2 as music in the mixer; the exported music is 12 dB lower under the voice", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  test.setTimeout(240_000);
  await open(page, phone);
  // A2: the same sound on a second track (the music). A1's own sound stays as the voice, turned down to 0.1 % so only the music is measured.
  await page.evaluate(async () => {
    const w = window as unknown as Win;
    const p = (await w.__overcut.engine.editing.project()) as P & { sequences: { tracks: { clips: Record<string, unknown>[] }[] }[] };
    const seq = p.sequences[0]!;
    const a1 = seq.tracks.find((t) => t.kind === "audio")!;
    const id = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
    const clip: Record<string, unknown> = { ...(a1.clips[0] as Record<string, unknown>), id: id() };
    delete clip["link"];
    await w.__overcutStore.apply([
      { op: "add_track", sequence: seq.id, index: seq.tracks.length, track: { id: id(), kind: "audio", name: "A2", muted: false, locked: false, clips: [clip] } },
      { op: "set_clip_audio", clip: (a1.clips[0] as { id: string }).id, audio: { volume: 0.001 } },
    ]);
  });
  if (phone) await page.getByTestId("strip-audio").click();
  else await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Audio" }).click();
  await expect(page.getByTestId("mixer")).toBeVisible();
  const duck = page.getByTestId("mixer-duck-A2");
  await duck.scrollIntoViewIfNeeded();
  await expect(duck).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("mixer-duck-db-A2")).toHaveCount(0);
  const before = await exportedRms(page);
  expect(before, "the music is heard").toBeGreaterThan(0.01);

  await duck.click();
  await expect(duck).toHaveAttribute("aria-pressed", "true");
  const depth = page.getByTestId("mixer-duck-db-A2");
  await expect(depth).toHaveValue("-12");
  const a2 = async () => (await project(page)).sequences[0]!.tracks.find((t) => t.name === "A2")!;
  await expect.poll(async () => (await a2()).duck).toEqual({ amount_db: -12, attack: 105_840_000, release: 282_240_000 });
  expect((await project(page)).sequences[0]!.tracks.find((t) => t.name === "A1")!.duck ?? null).toBeNull();
  for (const el of [duck, depth]) {
    const b = (await el.boundingBox())!;
    expect(b.height).toBeGreaterThanOrEqual(44);
    expect(b.width).toBeGreaterThanOrEqual(44);
  }
  await shot(page, phone, "duck under voice", info.outputPath(`duck-${phone ? "360x640" : "1280x800"}.png`));

  const after = await exportedRms(page);
  const drop = 20 * Math.log10(after / before);
  console.log(`duck export (${info.project.name}): music alone rms ${before.toFixed(4)}, ducked under the voice ${after.toFixed(4)}, ${drop.toFixed(2)} dB (set -12)`);
  expect(drop).toBeGreaterThan(-13);
  expect(drop).toBeLessThan(-11);

  // Another depth, then off.
  await depth.selectOption("-18");
  await expect.poll(async () => (await a2()).duck?.amount_db).toBe(-18);
  await duck.click();
  await expect(duck).toHaveAttribute("aria-pressed", "false");
  await expect.poll(async () => (await a2()).duck ?? null).toBeNull();
});
