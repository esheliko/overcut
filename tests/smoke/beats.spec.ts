import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { writeBandLoop } from "./music-fixture";

/**
 * M3 T3-03 **beats** (`docs/features/markers.md` "Beat markers"), desktop 1280x800 and phone 390x844:
 * - a 20 s band loop at 120 BPM (rendered, `music-fixture.ts`) on A2 and four 3 s pictures on V1;
 * - select the music, More > Detect beats: beat markers appear (~40), each within one frame of the true beat;
 * - select the four pictures, More > Cut to beat (every beat): each now starts and ends on a beat marker (within one frame), one undo
 *   takes the whole cut back.
 * Screenshots at 1280x800 and 360x640 go to the test output.
 */
const VIDEO = resolve("crates/media/tests/fixtures/flash_click.mp4"); // 3 s, picture and sound
const T = 705_600_000;
const FRAME = T / 30;

type Clip = { id: string; media: string; start: number; duration: number; source_in: number; link?: string | null };
type P = { media: { id: string; kind: string; name: string }[]; sequences: { id: string; markers?: { time: number; kind?: string }[]; tracks: { id: string; kind: string; name: string; clips: Clip[] }[] }[] };
type Win = { __overcut: { engine: { editing: { project(): Promise<unknown> } } }; __overcutStore: { apply(o: unknown[] | unknown): Promise<unknown>; setSelection(s: Set<string>): void } };

const project = (page: Page) => page.evaluate(async () => (await (window as unknown as Win).__overcut.engine.editing.project()) as P);
const select = (page: Page, ids: string[]) => page.evaluate((ids) => (window as unknown as Win).__overcutStore.setSelection(new Set(ids)), ids);

async function setUp(page: Page, music: string): Promise<{ musicClip: Clip; musicStart: number; pictures: string[] }> {
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  const phone = (page.viewportSize()?.width ?? 1000) < 600;
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles([VIDEO, music]);
  await expect.poll(async () => (await project(page)).sequences[0]!.tracks.reduce((n, t) => n + t.clips.length, 0), { timeout: 30_000 }).toBeGreaterThanOrEqual(3);
  // Setup through the store (the same path the UI edits through): the video three more times on V1, 3 s apart, unlinked; the music at 0.
  const p = await project(page);
  const seq = p.sequences[0]!;
  const vmedia = p.media.find((m) => m.kind === "video")!.id;
  const amedia = p.media.find((m) => m.kind === "audio")!.id;
  const v1 = seq.tracks.find((t) => t.kind === "video")!;
  const first = v1.clips[0]!;
  const musicClip = seq.tracks.flatMap((t) => t.clips).find((c) => c.media === amedia)!;
  const musicTrack = seq.tracks.find((t) => t.clips.some((c) => c.id === musicClip.id))!;
  const ids = await page.evaluate(() => Array.from({ length: 3 }, () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("")));
  const ops: unknown[] = [];
  // Pictures at 3, 6, 9 s (the imported one stays at 0); the music after them, out of their way.
  ids.forEach((id, i) => ops.push({ op: "insert_clip", track: v1.id, clip: { id, media: vmedia, start: (i + 1) * 3 * T, source_in: 0, duration: 3 * T } }));
  ops.push({ op: "set_clip", clip: musicClip.id, start: 13 * T, source_in: 0, duration: (p.media.find((m) => m.kind === "audio") as unknown as { duration: number }).duration }); // M5 BL-4: the import cut the song to the 3 s picture; the whole song goes back for the beats
  await page.evaluate((ops) => (window as unknown as Win).__overcutStore.apply([{ op: "batch", ops }]), ops);
  await expect.poll(async () => (await project(page)).sequences[0]!.tracks.find((t) => t.id === v1.id)!.clips.length).toBe(4);
  void musicTrack;
  return { musicClip, musicStart: 13 * T, pictures: [first.id, ...ids] };
}

async function more(page: Page, id: string): Promise<void> {
  await page.getByTestId("tl-more").click();
  const row = page.getByTestId(id);
  await expect(row).not.toHaveAttribute("aria-disabled", "true");
  const b = (await row.boundingBox())!;
  expect(b.x + b.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  if (page.viewportSize()!.width < 600) expect(b.height).toBeGreaterThanOrEqual(44);
  await row.click();
}

async function shot(page: Page, phone: boolean, path: string): Promise<void> {
  const before = page.viewportSize()!;
  if (phone) await page.setViewportSize({ width: 360, height: 640 });
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path });
  if (phone) await page.setViewportSize(before);
  console.log(`screenshot: ${path}`);
}

test("detect beats on a music clip, then cut four clips to the beat in one undo step", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  test.setTimeout(180_000);
  const music = info.outputPath("band-120.wav");
  writeBandLoop(music, 120, 20);
  const { musicClip, musicStart, pictures } = await setUp(page, music);
  const live = page.locator('[data-announcer="polite"]');

  await select(page, [musicClip.id]);
  const t0 = Date.now();
  await more(page, "tl-beats-detect");
  await expect(live).toContainText("BPM", { timeout: 60_000 });
  const beats = async () => ((await project(page)).sequences[0]!.markers ?? []).filter((m) => m.kind === "beat").map((m) => m.time);
  const found = await beats();
  console.log(`detect beats (${info.project.name}): ${found.length} beats in ${Date.now() - t0} ms; ${(await live.textContent()) ?? ""}`);
  expect(found.length).toBeGreaterThanOrEqual(36);
  for (const b of found) {
    const k = Math.round((b - musicStart) / (T / 2));
    expect(Math.abs(b - (musicStart + k * (T / 2))), `beat at ${b / T} s`).toBeLessThanOrEqual(FRAME);
  }
  await shot(page, phone, info.outputPath(`beats-${phone ? "360x640" : "1280x800"}.png`));

  // Cut to beat needs beats AND a selection; the pictures are 0-12 s, the beats start at 13 s, so the cut starts at the first beat.
  await select(page, pictures);
  const before = await project(page);
  await more(page, "tl-beats-cut1");
  await expect(live).toContainText("cut to the beat");
  const after = await project(page);
  const v1 = after.sequences[0]!.tracks.find((t) => t.kind === "video")!;
  const set = new Set(found);
  const near = (t: number) => found.some((b) => Math.abs(b - t) <= FRAME);
  for (const id of pictures) {
    const c = v1.clips.find((x) => x.id === id)!;
    expect(near(c.start) && near(c.start + c.duration), `${id} at ${c.start / T}-${(c.start + c.duration) / T} s is on beats`).toBe(true);
    expect(set.has(c.start)).toBe(true);
  }
  const starts = pictures.map((id) => v1.clips.find((x) => x.id === id)!.start).sort((a, b) => a - b);
  expect(starts[0]).toBe(found[0]);
  await shot(page, phone, info.outputPath(`cut-to-beat-${phone ? "360x640" : "1280x800"}.png`));

  // One undo takes the whole cut back.
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => JSON.stringify((await project(page)).sequences[0]!.tracks.map((t) => t.clips.map((c) => [c.id, c.start, c.duration])))).toBe(JSON.stringify(before.sequences[0]!.tracks.map((t) => t.clips.map((c) => [c.id, c.start, c.duration]))));
});
