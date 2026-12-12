import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { originShift } from "./timeline-geometry";

/**
 * Editing polish round 4 (docs/m4/editing-polish.md), from the second persona audit (audit2/ruth.md, lior.md):
 * R6 a typed minus sign stays; R4 a plain number in the timing dialog is seconds; R5 a typed length ripples on the magnetic track like a dragged edge;
 * R7 a picture dropped on the main track goes in where it was dropped, not at the end.
 */
const A_FILE = resolve("crates/media/tests/fixtures", "flash_click.mp4"); // 3 s, picture + sound
const B_FILE = resolve("crates/media/tests/fixtures", "h264_aac.mp4"); // picture + sound
const TPS = 705_600_000;
const phoneOf = (info: { project: { name: string } }) => info.project.name === "phone";

interface Clip { id: string; media: string; start: number; duration: number; transform?: { position_y?: { value: number } } }
interface Track { kind: string; clips: Clip[] }
type Proj = { media: { id: string; name: string }[]; sequences: { tracks: Track[] }[] };
type Hook = { __overcutStore?: { getState(): { project: Proj | null } } };
const project = async (page: Page): Promise<Proj> => (await page.evaluate(() => (window as unknown as Hook).__overcutStore?.getState().project ?? null)) ?? { media: [], sequences: [{ tracks: [] }] };
const lane = async (page: Page, kind: string) => (await project(page)).sequences[0]!.tracks.filter((t) => t.kind === kind).flatMap((t) => t.clips);
const sec = (t: number) => Math.round((t / TPS) * 100) / 100;

async function boot(page: Page, phone: boolean, files: string[]): Promise<void> {
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(files);
  await expect.poll(async () => (await lane(page, "video")).length, { timeout: 30_000 }).toBe(files.length);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  if (phone && (await page.getByRole("button", { name: "Close panel" }).isVisible())) await page.getByRole("button", { name: "Close panel" }).click();
}

async function selectFirst(page: Page): Promise<void> {
  await page.evaluate(() => {
    const s = (window as unknown as { __overcutStore: { getState(): { project: { sequences: { tracks: { kind: string; clips: { id: string }[] }[] }[] } }; setSelection(s: Set<string>): void } }).__overcutStore;
    s.setSelection(new Set([s.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!.id]));
  });
}

test("R6: typing -38 into Position Y gives -38 (the minus sign was dropped while typing)", async ({ page }, info) => {
  const phone = phoneOf(info);
  test.setTimeout(90_000);
  await boot(page, phone, [A_FILE]);
  await selectFirst(page);
  if (phone) await page.getByTestId("strip-edit").click();
  const y = page.getByTestId("insp-position_y");
  await expect(y).toBeVisible();
  await expect(y).not.toHaveAttribute("inputmode", "decimal"); // iOS's decimal pad has no minus key
  await y.click();
  await y.press("ControlOrMeta+a");
  await y.pressSequentially("-38");
  await expect(y).toHaveValue("-38");
  await y.press("Tab");
  await expect(y).toHaveValue("-38");
  await expect.poll(async () => Math.round(((await lane(page, "video"))[0]!.transform?.position_y?.value ?? 0) * 100)).toBe(-38);
});

test("R4 + R5: a plain 2 in Length means 2 seconds, and the next clip follows (no gap on the magnetic track)", async ({ page }, info) => {
  const phone = phoneOf(info);
  test.setTimeout(90_000);
  await boot(page, phone, [A_FILE, B_FILE]);
  await selectFirst(page);
  if (phone) await page.getByTestId("strip-edit").click();
  await page.getByTestId("insp-length").click();
  await expect(page.getByTestId("timing-dialog")).toBeVisible();
  await expect(page.getByTestId("timing-dialog")).toContainText("Type seconds");
  await expect(page.getByTestId("timing-duration")).toHaveValue("3 s");
  await page.getByTestId("timing-duration").fill("2");
  await page.getByTestId("timing-set-duration").click();
  await expect(page.getByTestId("timing-duration")).toHaveValue("2 s");
  await expect.poll(async () => (await lane(page, "video")).map((c) => [sec(c.start), sec(c.duration)])[0]).toEqual([0, 2]);
  const v = await lane(page, "video");
  expect(sec(v[1]!.start)).toBe(2); // B moved up with it: no black hole behind the shortened clip
  const a = await lane(page, "audio");
  expect(a.map((c) => sec(c.start))).toEqual([0, 2]); // and the sound stays under its picture
  await page.getByTestId("timing-duration").fill("2.5");
  await page.getByTestId("timing-set-duration").click();
  await expect(page.getByTestId("timing-duration")).toHaveValue("2.5 s");
  await expect.poll(async () => sec((await lane(page, "video"))[1]!.start)).toBe(2.5);
});

test("R7: a card dropped early on V1 goes in there (the clips after it move on), not at the end", async ({ page }, info) => {
  test.skip(phoneOf(info), "the phone adds from the Media sheet; dragging a card is the desktop's way");
  test.setTimeout(90_000);
  await boot(page, false, [A_FILE, B_FILE]);
  const media = (await project(page)).media;
  const b = media.find((m) => m.name === "h264_aac.mp4")!.id;
  const before = await lane(page, "video");
  const canvas = page.getByTestId("timeline-canvas");
  let pps = 0;
  await expect.poll(async () => { const x = Number(await canvas.getAttribute("data-pps")); await page.waitForTimeout(150); pps = Number(await canvas.getAttribute("data-pps")); return x === pps && pps > 0; }).toBe(true);
  const box = (await canvas.boundingBox())!;
  const p = { x: box.x + 48 + (await originShift(page)) + 0.6 * pps, y: box.y + 60 }; // 0.6 s: before the middle of A (0-3 s)
  const fire = (type: string) => page.evaluate(({ type, x, y, id }) => {
    const d = new DataTransfer();
    d.setData("application/x-overcut-media", id);
    document.querySelector("[data-testid=timeline-canvas]")!.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: d }));
  }, { type, x: p.x, y: p.y, id: b });
  await fire("dragover");
  await fire("drop");
  await expect.poll(async () => (await lane(page, "video")).length).toBe(3);
  const v = await lane(page, "video");
  expect(v[0]!.media).toBe(b); // B went in first, at 0:00
  expect(sec(v[0]!.start)).toBe(0);
  expect(v.slice(1).map((c) => c.id)).toEqual(before.map((c) => c.id)); // A and B moved on, in order
  expect(sec(v[1]!.start)).toBe(sec(v[0]!.duration));
  const a = await lane(page, "audio");
  expect(a.length).toBe(3);
  expect(a.map((c) => sec(c.start))).toEqual(v.map((c) => sec(c.start))); // every sound stays under its picture
  await page.keyboard.press("ControlOrMeta+z"); // one undo step
  await expect.poll(async () => (await lane(page, "video")).map((c) => c.id)).toEqual(before.map((c) => c.id));
});

const STILL = resolve("crates/media/tests/fixtures", "still_blue_portrait.jpg"); // 200x300, portrait

test("R1: a photo picked before a video does not set the canvas; the video does, and the notice names it", async ({ page }, info) => {
  const phone = phoneOf(info);
  test.setTimeout(90_000);
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles([STILL, A_FILE]); // the photo first, as the title card
  await expect.poll(async () => (await lane(page, "video")).length, { timeout: 30_000 }).toBe(2);
  const res = await page.evaluate(() => (window as unknown as { __overcutStore: { getState(): { project: { sequences: { resolution: { width: number; height: number } }[] } } } }).__overcutStore.getState().project.sequences[0]!.resolution);
  expect(res).toEqual({ width: 320, height: 180 }); // the video's 16:9, not the photo's 2:3
  await expect(page.getByTestId("canvas-toast")).toHaveCount(0); // 16:9 is the default shape: nothing changed, nothing to say
});

test("R14: every card's picture shows after a reload (a photo's came back broken)", async ({ page }, info) => {
  test.skip(phoneOf(info), "the same bin code; the desktop bin stays open after the reload");
  test.setTimeout(90_000);
  await page.goto("/");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.getByTestId("media-input").setInputFiles([A_FILE, STILL]);
  await expect(page.getByTestId("bin-item")).toHaveCount(2, { timeout: 30_000 });
  const loaded = () => page.evaluate(() => [...document.querySelectorAll("[data-testid=bin-item] img")].map((i) => (i as HTMLImageElement).complete && (i as HTMLImageElement).naturalWidth > 0));
  await expect.poll(loaded, { timeout: 20_000 }).toEqual([true, true]);
  await page.waitForTimeout(1500); // the posters are written to the device in the background
  await page.reload();
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await expect(page.getByTestId("bin-item")).toHaveCount(2, { timeout: 30_000 });
  await expect.poll(loaded, { timeout: 20_000 }).toEqual([true, true]);
  await page.waitForTimeout(1000); // later edits re-read the project: a picture must not break then either
  expect(await loaded()).toEqual([true, true]);
});

test("L2-L4: a 720x1280 project: TikTok / Reels / Shorts is the second tile and makes Full HD; the 1080p chip lights it, 60 fps keeps it lit", async ({ page }, info) => {
  const phone = phoneOf(info);
  test.setTimeout(90_000);
  await boot(page, phone, [A_FILE]);
  await page.evaluate(async () => {
    const s = (window as unknown as { __overcutStore: { getState(): { project: { sequences: { id: string }[] } }; apply(op: unknown): Promise<unknown> } }).__overcutStore;
    await s.apply({ op: "set_sequence_format", sequence: s.getState().project.sequences[0]!.id, frame_rate: { num: 30, den: 1 }, resolution: { width: 720, height: 1280 } });
  });
  await page.getByTestId("export-open").click();
  const tiles = page.locator(".export-presets input[type=radio]");
  await expect(tiles.first()).toHaveAttribute("data-testid", "export-preset-original", { timeout: 20_000 });
  await expect(tiles.nth(1)).toHaveAttribute("data-testid", "export-preset-vertical");
  const tiktok = page.locator(".export-chip-choice", { has: page.getByTestId("export-preset-vertical") });
  await expect(tiktok).toContainText("1080×1920, made larger from your 720×1280 project");
  await expect(tiktok).toContainText("Same file as YouTube 1080p");
  await page.getByTestId("export-resolution").getByText(/^1080p/).click();
  await expect(tiktok).toHaveAttribute("data-checked", "true"); // was: no tile lit, every tile still saying 720x1280
  await expect(page.getByTestId("export-summary")).toContainText("1080×1920");
  await page.getByTestId("export-fps").getByText("60", { exact: true }).click();
  await expect(tiktok).toHaveAttribute("data-checked", "true");
  await expect(tiktok).toContainText("Your choice: 1080×1920 · 60 fps");
});

test("L6: with the effect list open, the button says it hides the list (it said Add effect and closed the list, so the tap seemed to do nothing)", async ({ page }, info) => {
  const phone = phoneOf(info);
  test.setTimeout(90_000);
  await boot(page, phone, [A_FILE]);
  await selectFirst(page);
  if (phone) await page.getByTestId("strip-effects").click();
  else await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Effects" }).click();
  const add = page.getByTestId("fx-add"), wrap = page.getByTestId("fx-picker-wrap");
  // M4 drawer rethink: a phone sheet with no effect yet opens on the catalogue without the "Hide the list" row (the sheet's close does that), so
  // the phone checks the wording once the clip has an effect.
  if (phone) { await expect(add).toBeHidden(); await page.getByTestId("fx-pick-overcut.vignette").click(); await expect(add).toHaveText("Add effect"); }
  if ((await add.getAttribute("aria-expanded")) !== "true") await add.click();
  await expect(wrap).toHaveCount(1);
  await expect(add).toHaveText("Hide the list");
  await add.click();
  await expect(wrap).toHaveCount(0);
  await expect(add).toHaveText("Add effect");
  await add.click();
  await expect(wrap).toHaveCount(1);
});

function wav(seconds: number): Buffer {
  const rate = 8000, n = rate * seconds, b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((i / rate) * 2 * Math.PI * 330) * 6000), 44 + i * 2);
  return b;
}

test("L5 + R13: music 1 s longer than the video is said as that, the button is plain Export; the timeline's offer leaves once a clip makes the video longer", async ({ page }, info) => {
  const phone = phoneOf(info);
  test.setTimeout(120_000);
  await boot(page, phone, [A_FILE]); // 3 s
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles({ name: "song.wav", mimeType: "audio/wav", buffer: wav(4) });
  await expect.poll(async () => (await lane(page, "audio")).length, { timeout: 30_000 }).toBe(2);
  if (phone && (await page.getByRole("button", { name: "Close panel" }).isVisible())) await page.getByRole("button", { name: "Close panel" }).click();
  await expect(page.getByTestId("tl-fit-toast")).toBeVisible({ timeout: 10_000 });
  // A second clip makes the pictures longer than the song: the "Sound runs 1 s past the video" offer must not stay up, wrong (it lived out its 5 s).
  await page.evaluate(async () => {
    const s = (window as unknown as { __overcutStore: { getState(): { project: { sequences: { tracks: { id: string; kind: string; clips: { id: string; media: string; start: number; duration: number }[] }[] }[] } }; apply(o: unknown): Promise<unknown> } }).__overcutStore;
    const v1 = s.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!;
    const a = v1.clips[0]!;
    await s.apply({ op: "insert_clip", track: v1.id, clip: { id: "ab".repeat(16), media: a.media, start: a.start + a.duration, source_in: 0, duration: a.duration } });
  });
  await expect(page.getByTestId("tl-fit-toast")).toHaveCount(0, { timeout: 1_500 });
  await page.getByRole("button", { name: /^Undo/ }).first().click(); // the song runs past again
  await expect.poll(async () => (await lane(page, "video")).length).toBe(1);
  await page.getByTestId("export-open").click();
  await expect(page.getByTestId("export-warning")).toContainText("The sound runs 1 s past your last clip, so the end is black");
  await expect(page.getByTestId("export-fit-music")).toBeVisible();
  await expect(page.getByTestId("export-go")).toHaveText("Export");
});
