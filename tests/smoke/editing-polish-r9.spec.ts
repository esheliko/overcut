import { expect, test, type Page } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/**
 * Editing polish round 9 (docs/m4/editing-polish.md): the owner's pick of 2026-12-12, "Thin side lanes, like CapCut". With four lanes on a 360x640 phone
 * (and on a 1280x800 laptop) the title, sound and music lanes are thin and the main track stays tall, so every lane is in view without scrolling,
 * and a tap on a thin lane still picks its clip.
 */
const A_FILE = resolve("crates/media/tests/fixtures", "flash_click.mp4"); // 3 s, picture + sound
const B_FILE = resolve("crates/media/tests/fixtures", "h264_aac.mp4"); // picture + sound
const phoneOf = (info: { project: { name: string } }) => info.project.name === "phone";
const RULER = 30;

interface Clip { id: string; media: string; start: number; duration: number }
interface Track { kind: string; name?: string; clips: Clip[] }
type Proj = { media: { id: string; name: string }[]; sequences: { tracks: Track[] }[] };
type Hook = { __overcutStore?: { getState(): { project: Proj | null; selection: Set<string> } } };
const project = async (page: Page): Promise<Proj> => (await page.evaluate(() => (window as unknown as Hook).__overcutStore?.getState().project ?? null)) ?? { media: [], sequences: [{ tracks: [] }] };
const lane = async (page: Page, kind: string) => (await project(page)).sequences[0]!.tracks.filter((t) => t.kind === kind).flatMap((t) => t.clips);
const selection = (page: Page) => page.evaluate(() => [...((window as unknown as Hook).__overcutStore?.getState().selection ?? [])]);

function songFile(seconds = 30): string {
  const rate = 8000, n = rate * seconds, b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((i / rate) * 2 * Math.PI * 330) * 6000), 44 + i * 2);
  const path = join(tmpdir(), `overcut-r9-song-${process.pid}.wav`);
  writeFileSync(path, b);
  return path;
}

/** Two videos (main track + their sound), a song (music) and a title: four lanes. */
async function fourLanes(page: Page, phone: boolean): Promise<void> {
  if (phone) await page.setViewportSize({ width: 360, height: 640 });
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles([A_FILE, B_FILE, songFile()]);
  await expect.poll(async () => (await lane(page, "video")).length, { timeout: 30_000 }).toBe(2);
  await expect.poll(async () => (await lane(page, "audio")).length, { timeout: 30_000 }).toBe(3);
  const close = page.getByRole("button", { name: "Close panel" }).first();
  if (phone && (await close.isVisible())) await close.click({ timeout: 5_000 }).catch(() => undefined);
  await page.keyboard.press("Escape");
  if (phone) await page.getByTestId("strip-text").click();
  else await page.getByRole("button", { name: /^Text$/ }).first().click();
  await page.getByText("Add text", { exact: true }).first().click();
  await expect.poll(async () => (await project(page)).sequences[0]!.tracks.length).toBe(4);
  await page.keyboard.press("Escape");
  if (phone) await page.getByRole("button", { name: /^Close/ }).first().click({ timeout: 3_000 }).catch(() => undefined);
}

/** The lane tops the canvas uses (content px under the ruler), one per row plus the end. */
async function laneTops(page: Page): Promise<number[]> {
  const canvas = page.getByTestId("timeline-canvas");
  await expect(canvas).toHaveAttribute("data-lanes", /\d,/);
  return (await canvas.getAttribute("data-lanes"))!.split(",").map(Number);
}

test("thin side lanes: four lanes fit the timeline with no scrolling; the main track keeps its height; a tap on the thin music lane picks the song", async ({ page }, info) => {
  const phone = phoneOf(info);
  await fourLanes(page, phone);
  const tops = await laneTops(page), canvas = page.getByTestId("timeline-canvas"), box = (await canvas.boundingBox())!;
  const heights = tops.slice(1).map((t, i) => t - tops[i]!);
  expect(heights.filter((h) => h === 60)).toHaveLength(1); // the main track
  if (phone) {
    // M5F-7: on touch every side lane is a 44 px target and the timeline scrolls vertically when they do not fit.
    expect(heights.filter((h) => h === 44)).toHaveLength(3); // title, camera sound, music
    expect(RULER + tops[tops.length - 1]!).toBeGreaterThan(box.height);
    return;
  }
  expect(heights.filter((h) => h < 30)).toHaveLength(3); // title, camera sound, music
  expect(RULER + tops[tops.length - 1]!).toBeLessThanOrEqual(box.height + 0.5); // every lane in view
  await expect(canvas).toHaveAttribute("data-scrolly", "0");
  // The music is the bottom row: a tap in the middle of it, a little right of where time 0 is drawn.
  const songId = (await project(page)).media.find((m) => m.name.startsWith("overcut-r9-song"))!.id;
  const song = (await lane(page, "audio")).find((c) => c.media === songId)!;
  const g = Number(await canvas.getAttribute("data-gutter")), sx = Number(await canvas.getAttribute("data-scrollx"));
  const x = box.x + Math.max(g + 10, g - sx + 10), y = box.y + RULER + (tops[tops.length - 2]! + tops[tops.length - 1]!) / 2;
  if (phone) await page.touchscreen.tap(x, y); else await page.mouse.click(x, y);
  await expect.poll(() => selection(page)).toEqual([song.id]);
});

test("thin side lanes on a laptop: the Mute and Solo switches of the thin music lane sit inside its row", async ({ page }, info) => {
  test.skip(phoneOf(info), "switches are painted on the wide (mouse) headers");
  await fourLanes(page, false);
  const tops = await laneTops(page), box = (await page.getByTestId("timeline-canvas").boundingBox())!;
  const names = (await project(page)).sequences[0]!.tracks;
  const music = names.filter((t) => t.kind === "audio").map((t) => t.name).find((n) => n !== undefined && n !== "A1") ?? "A2";
  const b = (await page.getByTestId(`track-mute-${music}`).boundingBox())!;
  const rowTop = box.y + RULER + tops[tops.length - 2]!, rowEnd = box.y + RULER + tops[tops.length - 1]!;
  expect(b.y + b.height / 2).toBeGreaterThan(rowTop);
  expect(b.y + b.height / 2).toBeLessThan(rowEnd);
});
