import { expect, test, type Page } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { reveal } from "./phone-tools"; // M5 B0-17: a phone sheet shows one part of a long tool at a time

/**
 * Editing polish round 7 (docs/m4/editing-polish.md), room and reach, from the third persona audit (docs/m4/editing-polish/omer.md, grace.md):
 * O19 each cut of the main track has a transition button; G11 Details values are one row each on a laptop; G17 / O18 music's fades come first;
 * O10 a picked speed ramp shows its graph whole; O9 why Freeze frame and Loop are off under a ramp is said; O26 the export's first screen at 360 px.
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


/** A 30 s tone as a WAV file: music that runs on past a 3 s video. */
function songFile(seconds = 30): string {
  const rate = 8000, n = rate * seconds, b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((i / rate) * 2 * Math.PI * 330) * 6000), 44 + i * 2);
  const path = join(tmpdir(), `overcut-r7-song-${process.pid}.wav`);
  writeFileSync(path, b);
  return path;
}

/** Screen point of the cut after V1's first clip, at the lane's middle (the main track is the top row here). */
async function cutPoint(page: Page): Promise<{ x: number; y: number }> {
  const canvas = page.getByTestId("timeline-canvas");
  let pps = 0;
  const at = async () => `${await canvas.getAttribute("data-pps")},${await canvas.getAttribute("data-scrollx")}`;
  await expect.poll(async () => { const a = await at(); await page.waitForTimeout(200); pps = Number(await canvas.getAttribute("data-pps")); return a === (await at()) && pps > 0; }).toBe(true);
  const c = (await lane(page, "video"))[0]!;
  const [g, sx] = await Promise.all([canvas.getAttribute("data-gutter"), canvas.getAttribute("data-scrollx")]);
  const box = (await canvas.boundingBox())!;
  return { x: box.x + Number(g ?? 48) - Number(sx ?? 0) + sec(c.start + c.duration) * pps, y: box.y + 30 + 30 };
}

test("O19: a tap on the button at a cut of the main track opens the Transition tab for the clip after it", async ({ page }, info) => {
  const phone = phoneOf(info);
  await boot(page, phone, [A_FILE, B_FILE]);
  await page.keyboard.press("Escape");
  // The phone's centred playhead: bring the cut under it (it sat off the right edge).
  const c0 = (await lane(page, "video"))[0]!;
  if (phone) await page.evaluate((f) => (window as unknown as { __overcutStore: { setPlayhead(f: number): void } }).__overcutStore.setPlayhead(f), Math.round(sec(c0.start + c0.duration) * 30) - 10);
  const p = await cutPoint(page);
  if (!phone) { // audit 4 (M6): the button says what a click does
    await page.mouse.move(p.x, p.y);
    await expect(page.getByTestId("timeline-canvas")).toHaveAttribute("title", /Add a transition/);
  }
  if (phone) await page.touchscreen.tap(p.x, p.y); else await page.mouse.click(p.x, p.y);
  const second = (await lane(page, "video"))[1]!.id;
  await expect.poll(async () => page.evaluate(() => [...(window as unknown as { __overcutStore: { getState(): { selection: Set<string> } } }).__overcutStore.getState().selection])).toContain(second);
  await expect(page.getByTestId("fx-tab-transition")).toHaveAttribute("aria-selected", "true");
  // M4 sim 8: the playhead goes to the cut (it stayed at 0:00, "Playhead is off this clip"), and the search does not take the keys: Space plays.
  const at = await page.evaluate(() => { const s = (window as unknown as { __overcutStore: { getState(): { playhead: number; project: { sequences: { frame_rate: { num: number; den: number }; tracks: { kind: string; clips: { start: number }[] }[] }[] } } } }).__overcutStore.getState(); const q = s.project.sequences[0]!; return { ph: s.playhead, cut: Math.ceil((q.tracks.find((t) => t.kind === "video")!.clips[1]!.start * q.frame_rate.num) / (705_600_000 * q.frame_rate.den) - 1e-9) }; });
  expect(at.ph).toBe(at.cut);
  await expect(page.getByTestId("transition-search")).not.toBeFocused();
  if (!phone) {
    await page.keyboard.press("Space");
    await expect.poll(() => page.evaluate(async () => ((await (window as unknown as { __overcutPreview: { rpc(r: unknown): Promise<{ playing: boolean }> } }).__overcutPreview.rpc({ name: "position" })).playing))).toBe(true);
    await page.keyboard.press("Space");
  }
  // A mouse drag at the same cut still trims (DESK-1): the button only takes a click.
  if (!phone) {
    await page.keyboard.press("Escape");
    const before = JSON.stringify(await lane(page, "video"));
    const q = await cutPoint(page);
    await page.mouse.move(q.x + 2, q.y); await page.mouse.down(); await page.mouse.move(q.x + 14, q.y, { steps: 6 }); await page.mouse.up();
    await expect.poll(async () => JSON.stringify(await lane(page, "video"))).not.toBe(before);
  }
});

test("O19 / sim9 P2: a mouse click 11 px either side of the cut's small transition button still opens it (24 px target); a drag there still trims", async ({ page }, info) => {
  test.skip(phoneOf(info), "the mouse target");
  await boot(page, false, [A_FILE, B_FILE]);
  await page.keyboard.press("Escape");
  const second = (await lane(page, "video"))[1]!.id;
  const tab = page.getByTestId("fx-tab-transition");
  for (const dx of [11, -11]) {
    await sel(page, []);
    await expect(tab).toHaveCount(0);
    const p = await cutPoint(page);
    await page.mouse.move(p.x + dx, p.y);
    await expect(page.getByTestId("timeline-canvas"), `hover ${dx} px off`).toHaveAttribute("title", /Add a transition/);
    await page.mouse.click(p.x + dx, p.y);
    await expect(tab, `click ${dx} px off`).toHaveAttribute("aria-selected", "true");
    await expect.poll(async () => page.evaluate(() => [...(window as unknown as { __overcutStore: { getState(): { selection: Set<string> } } }).__overcutStore.getState().selection]), { message: `selection ${dx}` }).toContain(second);
    await page.keyboard.press("Escape");
  }
  // A drag 6 px right of the cut still trims the clip after it (DESK-1): the wider button takes only a click.
  await sel(page, []);
  const before = JSON.stringify(await lane(page, "video"));
  const q = await cutPoint(page);
  await page.mouse.move(q.x + 6, q.y); await page.mouse.down(); await page.mouse.move(q.x + 20, q.y, { steps: 6 }); await page.mouse.up();
  await expect.poll(async () => JSON.stringify(await lane(page, "video"))).not.toBe(before);
});

test("G11 / G17: on a laptop a Details value is one row, and music's Volume and fades come before Lower under voices", async ({ page }, info) => {
  test.skip(phoneOf(info), "the mouse layout; touch had one row already");
  await boot(page, false, [A_FILE, TONE_FILE], 1);
  await selectFirst(page);
  const x = page.getByTestId("insp-position_x"), slider = page.getByTestId("insp-slider-position_x");
  await expect(x).toBeVisible();
  const [a, b] = [(await x.boundingBox())!, (await slider.boundingBox())!];
  expect(Math.abs((a.y + a.height / 2) - (b.y + b.height / 2))).toBeLessThan(8);
  const toneId = (await project(page)).media.find((m) => m.name === "tone.wav")!.id;
  const music = (await lane(page, "audio")).find((c) => c.media === toneId)!;
  await sel(page, [music.id]);
  await page.getByRole("tab", { name: "Audio" }).first().click().catch(() => undefined);
  const vol = page.getByTestId("audio-volume"), fin = page.getByTestId("audio-fadeIn"), duck = page.getByTestId("audio-duck");
  await expect(duck).toBeVisible();
  const [v, f, d, vs] = await Promise.all([vol.boundingBox(), fin.boundingBox(), duck.boundingBox(), page.getByTestId("audio-slider-volume").boundingBox()]);
  expect(f!.y).toBeLessThan(d!.y);
  expect(v!.y).toBeLessThan(f!.y);
  expect(Math.abs((v!.y + v!.height / 2) - (vs!.y + vs!.height / 2))).toBeLessThan(8);
});

test("O10 / O9: a picked speed ramp shows its whole graph, in touch words on a phone; Freeze frame and Loop say why they are off", async ({ page }, info) => {
  const phone = phoneOf(info);
  await boot(page, phone, [B_FILE]);
  await selectFirst(page);
  if (phone) { await page.getByTestId("strip-more").click(); await page.getByTestId("strip-speed").click(); } // M5 lane N: Speed opens from More now
  else await page.getByRole("tab", { name: "Speed" }).first().click();
  await reveal(page.locator("[data-testid^=ramp-preset-]")); // M5 B0-17: open its part of the phone sheet
  await page.locator("[data-testid^=ramp-preset-]").nth(1).click();
  const graph = page.getByTestId("ramp-graph");
  await expect(graph).toBeInViewport({ ratio: 0.9 });
  const vw = page.viewportSize()!.width;
  const pts = page.locator("[data-testid^=ramp-point-]");
  for (const i of [0, (await pts.count()) - 1]) {
    const b = (await pts.nth(i).boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(vw);
  }
  if (phone) await expect(page.getByTestId("ramp-keys")).toContainText("Drag a point");
  else await expect(page.getByTestId("ramp-keys")).toContainText("arrow keys");
  await reveal(page.getByTestId("ramp-frozen-note")); // M5 B0-17: open its part of the phone sheet
  await expect(page.getByTestId("ramp-frozen-note")).toBeVisible();
});

test("O26: at 360 px the export kinds share one row and the black-after-the-video warning has its two buttons on one row", async ({ page }, info) => {
  test.skip(!phoneOf(info), "a 360 px phone");
  await page.setViewportSize({ width: 360, height: 640 });
  await boot(page, true, [A_FILE, songFile()], 1);
  // M5 BL-4: the import cut the song to the picture; Undo puts the whole song back so the black tail is there to work with.
  await expect(page.getByTestId("tl-fit-done")).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press("ControlOrMeta+Z");
  await page.getByTestId("export-open").click();
  const tops = await page.locator(".ex-kind button").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
  expect(tops.length).toBeGreaterThanOrEqual(3);
  expect(new Set(tops).size).toBe(1);
  const show = page.getByTestId("export-show-gap"), fit = page.getByTestId("export-fit-music");
  await expect(show).toHaveText("Show it");
  const [a, b] = [(await show.boundingBox())!, (await fit.boundingBox())!];
  expect(Math.abs(a.y - b.y)).toBeLessThan(4);
});

test("O12: Add text puts the cursor in its words, and Size has a slider next to its number", async ({ page }, info) => {
  const phone = phoneOf(info);
  await boot(page, phone, [A_FILE]);
  await page.keyboard.press("Escape");
  if (phone) await page.getByTestId("strip-text").click();
  else await page.getByRole("button", { name: /^Text$/ }).first().click();
  await page.getByText("Add text", { exact: true }).first().click();
  await expect(page.getByTestId("text-words")).toBeFocused();
  const slider = page.getByTestId("text-slider-size"), size = page.getByTestId("text-size");
  await expect(slider).toBeAttached();
  const before = Number(await size.inputValue());
  await reveal(slider); // M5 B0-17: open its part of the phone sheet
  await slider.focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => Number(await size.inputValue())).toBe(before + 1);
});

test("O3: on a phone a slow drag on the clips moves the playhead by exactly what the finger travelled, with no coast after it lifts", async ({ page }, info) => {
  test.skip(!phoneOf(info), "the phone's centred playhead");
  await boot(page, true, [B_FILE, A_FILE]);
  await page.keyboard.press("Escape");
  const cv = page.getByTestId("timeline-canvas");
  await page.evaluate(() => (window as unknown as { __overcutStore: { setPlayhead(f: number): void } }).__overcutStore.setPlayhead(30));
  await expect(cv).toHaveAttribute("aria-valuenow", "30");
  await page.waitForTimeout(300);
  const b = (await cv.boundingBox())!, pps = Number(await cv.getAttribute("data-pps"));
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", x: number) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y: b.y + 60 }] });
  const x0 = b.x + b.width / 2 + 40, dx = 40; // a drag to the left brings later time under the line
  await touch("touchStart", x0);
  for (let k = 1; k <= 8; k++) { await touch("touchMove", x0 - (dx * k) / 8); await page.waitForTimeout(30); }
  await touch("touchEnd", x0 - dx); // lifted while still moving, slowly (about 0.17 px/ms)
  await cdp.detach();
  await page.waitForTimeout(600);
  const want = 30 + Math.round((dx / pps) * 30);
  const got = Number(await cv.getAttribute("aria-valuenow"));
  expect(Math.abs(got - want)).toBeLessThanOrEqual(1);
});
