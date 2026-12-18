import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { stripTool } from "./phone-tools"; // M5 B0-13: Edit, Crop, Replace, Extend, Detach, Group and Keyframe open from the strip's More

/**
 * Editing polish round 6 (docs/m4/editing-polish.md), from the third persona audit (docs/m4/editing-polish/omer.md, grace.md):
 * O1 a first import on a phone opens at a readable zoom and Fit fits the picture, not a song running on; G2 the Length dialog types into Length;
 * G1 an overlay goes into a corner with one tap; G7 the black after the video is named for what it is; O25 a tall project exports for TikTok / Shorts first;
 * O5 Split with nothing selected cuts the picture and its sound, not the music; O17 a music clip says, with a button, that it runs past the video.
 */
const A_FILE = resolve("crates/media/tests/fixtures", "flash_click.mp4"); // 3 s, picture + sound
const B_FILE = resolve("crates/media/tests/fixtures", "h264_aac.mp4"); // picture + sound
const TONE_FILE = resolve("crates/media/tests/fixtures", "tone.wav"); // sound only: music
const sec = (t: number) => Math.round((t / 705_600_000) * 100) / 100;
const phoneOf = (info: { project: { name: string } }) => info.project.name === "phone";

interface Clip { id: string; media: string; start: number; duration: number; transform?: { position_y?: { value: number } } }
interface Track { kind: string; clips: Clip[] }
type Proj = { media: { id: string; name: string }[]; sequences: { tracks: Track[] }[] };
type Hook = { __overcutStore?: { getState(): { project: Proj | null } } };
const project = async (page: Page): Promise<Proj> => (await page.evaluate(() => (window as unknown as Hook).__overcutStore?.getState().project ?? null)) ?? { media: [], sequences: [{ tracks: [] }] };
const lane = async (page: Page, kind: string) => (await project(page)).sequences[0]!.tracks.filter((t) => t.kind === kind).flatMap((t) => t.clips);

async function boot(page: Page, phone: boolean, files: string[], videos = files.length): Promise<void> {
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(files);
  await expect.poll(async () => (await lane(page, "video")).length, { timeout: 30_000 }).toBe(videos);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  const close = page.getByRole("button", { name: "Close panel" }).first();
  if (phone && (await close.isVisible())) await close.click({ timeout: 5_000 }).catch(() => undefined); // it may be closing by itself
}

async function selectFirst(page: Page): Promise<void> {
  await page.evaluate(() => {
    const s = (window as unknown as { __overcutStore: { getState(): { project: { sequences: { tracks: { kind: string; clips: { id: string }[] }[] }[] } }; setSelection(s: Set<string>): void } }).__overcutStore;
    s.setSelection(new Set([s.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!.id]));
  });
}

const sel = (page: Page, ids: string[]) => page.evaluate((ids) => (window as unknown as { __overcutStore: { setSelection(s: Set<string>): void } }).__overcutStore.setSelection(new Set(ids)), ids);
const tracksOf = async (page: Page) => (await project(page)).sequences[0]!.tracks as (Track & { id: string })[];

// Fit fitting the picture is unit-tested (tests/unit/editing-polish-r6.test.ts): the fixtures here are too short to tell the two apart.
test("O1: a first import on a phone opens at a readable zoom (at least 24 px a second)", async ({ page }, info) => {
  test.skip(!phoneOf(info), "the phone's centred playhead");
  await boot(page, true, [A_FILE, TONE_FILE], 1);
  const canvas = page.getByTestId("timeline-canvas");
  await expect.poll(async () => Number(await canvas.getAttribute("data-pps")), { timeout: 10_000 }).toBeGreaterThanOrEqual(24);
});

test("G2: the Length dialog has the cursor in Length: type 2, Enter, and the clip is 2 s", async ({ page }, info) => {
  const phone = phoneOf(info);
  await boot(page, phone, [A_FILE, B_FILE]);
  await selectFirst(page);
  if (phone) await stripTool(page, "edit");
  await page.getByTestId("insp-length").click();
  await expect(page.getByTestId("timing-duration")).toBeFocused();
  await page.keyboard.type("2");
  await page.keyboard.press("Enter");
  await expect.poll(async () => sec((await lane(page, "video"))[0]!.duration)).toBe(2);
});

test("O5: Split with nothing selected cuts the picture under the playhead and its sound; the music stays whole", async ({ page }, info) => {
  const phone = phoneOf(info);
  await boot(page, phone, [A_FILE, TONE_FILE], 1);
  await expect.poll(async () => (await tracksOf(page)).length, { timeout: 20_000 }).toBe(3);
  await sel(page, []);
  await page.getByTestId("timeline-canvas").focus();
  await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowRight"); // 3 frames in: inside A and the tone
  await page.keyboard.press("s");
  await expect.poll(async () => (await tracksOf(page)).map((t) => t.clips.length).join()).toBe("2,2,1");
});

test("O17: a music clip running past the video says so in its Volume, and one tap ends it with the video (one undo step)", async ({ page }, info) => {
  const phone = phoneOf(info);
  await boot(page, phone, [B_FILE, TONE_FILE], 1);
  await expect.poll(async () => (await tracksOf(page)).length, { timeout: 20_000 }).toBe(3);
  // The tone is the music; shorten the picture under it so the music runs on (one edit, as a person trimming would).
  const v = (await lane(page, "video"))[0]!;
  const music = (await tracksOf(page)).find((t) => t.kind === "audio" && t.clips.some((c) => !(c as Clip & { link?: string | null }).link))!.clips[0]!;
  const end = Math.min(v.duration, music.duration) / 2;
  await page.evaluate(({ id, end }) => (window as unknown as { __overcutStore: { apply(ops: unknown[]): Promise<unknown> } }).__overcutStore.apply([{ op: "trim_out", clip: id, end }]), { id: v.id, end: v.start + Math.round(end) });
  const close = page.getByRole("button", { name: "Close panel" }).first();
  if (phone && (await close.isVisible())) await close.click({ timeout: 5_000 }).catch(() => undefined);
  if (phone) await expect.poll(async () => { await sel(page, [music.id]); await page.waitForTimeout(300); return page.getByTestId("strip-volume").isVisible(); }).toBe(true);
  else await sel(page, [music.id]);
  if (phone) await page.getByTestId("strip-volume").click();
  else await page.getByRole("tab", { name: "Audio" }).click();
  const btn = page.getByTestId("audio-end-with-video");
  await expect(btn).toContainText("End with the video");
  await btn.click();
  await expect.poll(async () => { const m = (await tracksOf(page)).flatMap((t) => t.clips).find((c) => c.id === music.id)!; return m.start + m.duration; }).toBe(v.start + Math.round(end));
  await expect(btn).toBeDisabled(); // audit 4 (Y11): the row stays, done, so nothing jumps up under the next tap
  await expect(btn).toHaveText(/Ends with the video/);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await tracksOf(page)).flatMap((t) => t.clips).find((c) => c.id === music.id)!.duration).toBe(music.duration);
});

test("G1: an overlay goes small into a corner with one tap (fitted whole, a margin from both edges), one undo step", async ({ page }, info) => {
  test.skip(phoneOf(info), "the desktop Overlay button; the phone shares the same Details row");
  await boot(page, false, [A_FILE]);
  await page.getByTestId("media-input").setInputFiles([B_FILE]); // into the bin: the project has a picture already
  // The tile's own Overlay button (the toolbar's Overlay opens a chooser instead).
  await page.getByRole("button", { name: /^Add as overlay: h264_aac\.mp4/ }).click();
  await expect.poll(async () => (await tracksOf(page)).filter((t) => t.kind === "video").length, { timeout: 20_000 }).toBe(2);
  const ov = await page.evaluate(() => {
    const s = (window as unknown as { __overcutStore: { getState(): { project: Proj }; setSelection(s: Set<string>): void } }).__overcutStore;
    const vt = s.getState().project.sequences[0]!.tracks.filter((t) => t.kind === "video");
    const c = vt[vt.length - 1]!.clips[0]!;
    s.setSelection(new Set([c.id]));
    return c.id;
  });
  const corners = page.getByTestId("insp-corners");
  await expect(corners).toBeVisible();
  await page.getByTestId("insp-corner-tr").click();
  type T = { position_x?: { value: number }; position_y?: { value: number }; scale_x?: { value: number } };
  const tf = async () => (await tracksOf(page)).flatMap((t) => t.clips).find((c) => c.id === ov)!.transform as T | undefined;
  await expect.poll(async () => (await tf())?.scale_x?.value ?? 1).toBeLessThan(0.5);
  const t = (await tf())!;
  expect(t.position_x!.value).toBeGreaterThan(0.25); // right
  expect(t.position_y!.value).toBeLessThan(-0.25); // top
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await tf())?.scale_x?.value ?? 1).toBe(1);
  // The main track's clip has no corner row: it is the picture, not something on it.
  await selectFirst(page);
  await expect(page.getByTestId("inspector-fields")).toBeVisible();
  await expect(page.getByTestId("insp-corners")).toHaveCount(0);
});

test("O25: the first export of a tall project starts on TikTok / Shorts; a remembered choice still wins", async ({ page }, info) => {
  test.skip(phoneOf(info), "the same dialog on a phone");
  await boot(page, false, [A_FILE]);
  await page.evaluate(async () => {
    const s = (window as unknown as { __overcutStore: { getState(): { project: { sequences: { id: string; frame_rate: unknown }[] } }; apply(ops: unknown[]): Promise<unknown> } }).__overcutStore;
    const q = s.getState().project.sequences[0]!;
    await s.apply([{ op: "set_sequence_format", sequence: q.id, frame_rate: q.frame_rate, resolution: { width: 2160, height: 3840 } }]);
    localStorage.removeItem("overcut.export");
  });
  // Lane L (A19, N5): a tall project that TikTok only shrinks (4K) starts on TikTok; 720x1280 would be made larger, so it starts on Original (export-defaults.spec).
  await page.getByTestId("export-open").click();
  await expect(page.getByTestId("export-preset-vertical")).toBeChecked();
  await page.keyboard.press("Escape");
  await page.evaluate(() => localStorage.setItem("overcut.export", JSON.stringify({ preset: "small" })));
  await page.getByTestId("export-open").click();
  await expect(page.getByTestId("export-preset-small")).toBeChecked();
});

test("G7: the black after the last picture says what it is (sound running on) and offers Trim to the video, not Close gap", async ({ page }, info) => {
  test.skip(phoneOf(info), "a mouse click on the lane");
  await boot(page, false, [B_FILE, TONE_FILE], 1);
  await expect.poll(async () => (await tracksOf(page)).length, { timeout: 20_000 }).toBe(3);
  const v = (await lane(page, "video"))[0]!;
  const music = (await tracksOf(page)).find((t) => t.kind === "audio" && t.clips.some((c) => !(c as Clip & { link?: string | null }).link))!.clips[0]!;
  const end = v.start + Math.round(Math.min(v.duration, music.duration) / 2);
  await page.evaluate(({ id, end }) => (window as unknown as { __overcutStore: { apply(ops: unknown[]): Promise<unknown> } }).__overcutStore.apply([{ op: "trim_out", clip: id, end }]), { id: v.id, end });
  await sel(page, []);
  const canvas = page.getByTestId("timeline-canvas");
  await page.keyboard.press("0"); // fit
  const box = (await canvas.boundingBox())!;
  const pps = Number(await canvas.getAttribute("data-pps")), g = Number(await canvas.getAttribute("data-gutter")), sx = Number(await canvas.getAttribute("data-scrollx"));
  const tail = (end + (music.start + music.duration - end) / 2) / 705_600_000; // the middle of the black after the picture
  const vRow = (await tracksOf(page)).findIndex((t) => t.kind === "video");
  await page.mouse.click(box.x + g + tail * pps - sx, box.y + 30 + vRow * 60 + 30);
  await expect(page.getByTestId("gap-details")).toContainText("After the video");
  await expect(page.getByTestId("gap-close")).toHaveText("Trim to the video");
});
