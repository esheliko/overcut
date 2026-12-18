import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { reveal } from "./phone-tools"; // M5 B0-17: a phone sheet shows one part of a long tool at a time

/**
 * M3 T1-05 / T2-06 (`docs/features/subtitles.md`): import an .srt, edit one cue (its words, the track's colour, its start), export the video
 * through the dialog and check a decoded frame shows the subtitle, then save the .srt sidecar and check it holds the edited cues. Desktop and phone.
 */
const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4"); // 160x120, 30 fps, 1 s
const FRAME = 15; // 0.5 s: inside the first cue
/** `SUB_SHOTS=<dir>` also saves a screenshot of the editor with the subtitle (1440 x 900 on desktop, 390 x 844 on the phone) for the PR. */
const SHOTS = process.env.SUB_SHOTS;
const SRT = "1\r\n00:00:00,000 --> 00:00:00,800\r\nHello <i>world</i>\r\n\r\n2\r\n00:00:00,800 --> 00:00:01,000\r\nمرحبا\r\n";

type Px = { width: number; height: number; data: number[] };
type Doc = { sequences: { tracks: { kind: string; subtitle_style?: { colour?: number[] }; clips: { start: number; duration: number; text?: { text: string; colour?: number[] } }[] }[] }[] };

const redCount = (d: ArrayLike<number>): number => {
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i]! > 180 && d[i + 1]! < 70 && d[i + 2]! < 70) n++;
  return n;
};

async function open(page: Page): Promise<void> {
  // Saves go through the download path (the File System Access picker cannot be answered headless).
  await page.addInitScript(() => { delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker; });
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  // A 640 x 360 canvas so the subtitle is big enough to look at (the clip is fitted inside).
  await page.evaluate(async () => {
    const { session } = (window as unknown as { __overcut: { session: { editing: { project(): Promise<{ sequences: { id: string }[] }> } } } }).__overcut;
    const store = (window as unknown as { __overcutStore: { apply(o: unknown[]): Promise<unknown> } }).__overcutStore;
    const seq = (await session.editing.project()).sequences[0]!;
    await store.apply([{ op: "set_canvas", sequence: seq.id, frame_rate: { num: 30, den: 1 }, resolution: { width: 640, height: 360 }, size_fixed: true, rate_fixed: false }]);
  });
}

async function doc(page: Page): Promise<Doc> {
  return page.evaluate(async () => {
    const { session } = (window as unknown as { __overcut: { session: { editing: { project(): Promise<unknown> } } } }).__overcut;
    return (await session.editing.project()) as Doc;
  });
}

async function shotAt(page: Page, f: number): Promise<Px> {
  return page.evaluate(async (f) => {
    const h = (window as unknown as { __overcutPreview: { player: { seek(f: number): void }; stats(): Promise<{ scrubMs: number[] }>; shot(): Promise<{ width: number; height: number; data: Uint8ClampedArray }> } }).__overcutPreview;
    const n = (await h.stats()).scrubMs.length;
    h.player.seek(f);
    const until = performance.now() + 15_000;
    while ((await h.stats()).scrubMs.length <= n && performance.now() < until) await new Promise((r) => setTimeout(r, 25));
    const s = await h.shot();
    return { width: s.width, height: s.height, data: Array.from(s.data) };
  }, f);
}

test("subtitles: import an .srt, edit a cue, export with the subtitle burned in and as a .srt sidecar", async ({ page }, info) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const phone = info.project.name === "phone";
  if (SHOTS && !phone) await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);

  // Import: the .srt becomes a subtitle track of two cues; the first is selected and Details opens on its Text tab.
  await page.getByTestId("media-input").setInputFiles({ name: "film.srt", mimeType: "application/x-subrip", buffer: Buffer.from(SRT, "utf8") });
  await expect(page.locator("#tl-summary")).toContainText("3 clips");
  const words = page.getByTestId("text-words");
  await expect(words).toBeVisible();
  await expect(words).toHaveValue("Hello world");
  await expect(page.getByTestId("cue-start")).toHaveValue("0.000");
  await expect(page.getByTestId("cue-end")).toHaveValue("0.800");

  // Edit the cue: new words (Hebrew), a red track style, a later start.
  await words.fill("Hola שלום");
  await words.blur();
  await reveal(page.getByTestId("text-colour")); // M5 B0-17: open its part of the phone sheet
  await page.getByTestId("text-colour").fill("#ff0000");
  await reveal(page.getByTestId("cue-start")); // M5 B0-17: back to the words part
  await page.getByTestId("cue-start").fill("0.1");
  await page.getByTestId("cue-start").press("Enter");
  await expect.poll(async () => {
    const tr = (await doc(page)).sequences[0]!.tracks.find((t) => t.subtitle_style);
    return tr ? JSON.stringify([tr.subtitle_style!.colour, tr.clips.map((c) => [c.start, c.duration, c.text?.text, c.text?.colour])]) : "";
  }, { timeout: 10_000 }).toBe(JSON.stringify([[255, 0, 0], [[70_560_000, 493_920_000, "Hola שלום", [255, 0, 0]], [564_480_000, 141_120_000, "مرحبا", [255, 0, 0]]]]));

  // The preview draws it (fonts load on demand: poll until the red subtitle is there).
  let shot: Px = { width: 0, height: 0, data: [] };
  await expect.poll(async () => { shot = await shotAt(page, FRAME); return redCount(shot.data); }, { timeout: 20_000 }).toBeGreaterThan(100);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/subtitles-${info.project.name}.png` });

  // Export through the dialog; decode the saved file again: the frame has the red subtitle burned in.
  await page.getByTestId("export-open").click();
  await page.getByTestId("export-go").click();
  await expect(page.getByTestId("export-done")).toBeVisible({ timeout: 90_000 });
  const [video] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-save").click()]);
  const videoName = video.suggestedFilename();
  const bytes = readFileSync((await video.path())!).toString("base64");
  const r = await page.evaluate(async ({ bytes, f }) => {
    type Engine = { media: { open(b: Blob, o: unknown): Promise<{ videoFrame(i: number): Promise<{ rgba: Uint8Array; width: number; height: number; release(): void }>; close(): Promise<void> }> } };
    const { engine } = (window as unknown as { __overcut: { engine: Engine } }).__overcut;
    const h = await engine.media.open(new Blob([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))]), { gpu: false, audioRate: 48_000 });
    const fr = await h.videoFrame(f);
    let red = 0;
    for (let i = 0; i < fr.rgba.length; i += 4) if (fr.rgba[i]! > 180 && fr.rgba[i + 1]! < 70 && fr.rgba[i + 2]! < 70) red++;
    const out = { size: [fr.width, fr.height], red };
    fr.release();
    await h.close();
    return out;
  }, { bytes, f: FRAME });
  console.log(`subtitles export (${info.project.name}):`, JSON.stringify(r));
  expect(r.size).toEqual([640, 360]);
  expect(r.red, "the exported frame has the red subtitle").toBeGreaterThan(100);

  // The sidecar: saved next to the video with its name, holding the edited cues.
  await expect(page.getByTestId("export-sidecar")).toBeVisible();
  const [side] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-sidecar-srt").click()]);
  expect(side.suggestedFilename()).toBe(videoName.replace(/\.[^.]+$/, ".srt"));
  const srt = readFileSync((await side.path())!, "utf8");
  expect(srt).toBe("1\n00:00:00,100 --> 00:00:00,800\nHola שלום\n\n2\n00:00:00,800 --> 00:00:01,000\nمرحبا\n\n");
  await expect(page.getByTestId("export-sidecar-note")).toContainText(".srt");
  expect(errors).toEqual([]);
});

test("subtitles: a malformed .srt is refused with the line that is wrong, as typed (W2A-2)", async ({ page }, info) => {
  test.setTimeout(90_000);
  const phone = info.project.name === "phone";
  await page.setViewportSize(phone ? { width: 360, height: 640 } : { width: 1280, height: 800 });
  await open(page);
  await page.getByTestId("media-input").setInputFiles({ name: "bad.srt", mimeType: "application/x-subrip", buffer: Buffer.from("1\n00:00:01,000 -> 00:00:02,000\nx\n", "utf8") });
  // Phone: the refusals list (kept until dismissed); wider screens: a toast with Dismiss that stays 15 s.
  const box = page.getByTestId(phone ? "refusal-note" : "subtitles-refused");
  await expect(box).toContainText(/bad\.srt could not be read as subtitles \(line 2: expected a time range like 00:00:01,000 --> 00:00:02,500, found "00:00:01,000 -> 00:00:02,000"\)/, { timeout: 10_000 });
  // "-->" and "->" are drawn as typed (Inter turns them into arrows unless contextual alternates are off), so expected and found look different.
  expect(await box.evaluate((el) => getComputedStyle(el).fontVariantLigatures)).toBe("none");
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
  if (!phone) {
    await page.waitForTimeout(8_000); // the old toast was gone within about 7 s
    await expect(box).toBeVisible();
    await page.getByTestId("subtitles-refused-dismiss").click();
    await expect(page.getByTestId("subtitles-refused")).toHaveCount(0);
  }
});

/** Each element is fully inside the dialog's visible box and above its sticky footer, without scrolling (W2A-1, B-11). */
async function aboveFooter(page: Page, ids: string[]): Promise<string[]> {
  return page.evaluate((ids) => {
    const bad: string[] = [];
    const foot = document.querySelector(".export-done-footer")!.getBoundingClientRect();
    let sc: HTMLElement | null = document.querySelector<HTMLElement>(".export-done-footer")!.parentElement;
    while (sc && !(sc.scrollHeight > sc.clientHeight && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
    const top = sc ? sc.getBoundingClientRect().top : 0;
    for (const id of ids) {
      const el = document.querySelector(`[data-testid="${id}"]`);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.top < top - 0.5 || r.bottom > foot.top + 0.5 || r.bottom > innerHeight) bad.push(`${id}: ${Math.round(r.top)}..${Math.round(r.bottom)}, footer at ${Math.round(foot.top)}, view from ${Math.round(top)}`);
    }
    return bad;
  }, ids);
}

/** Saves the finished export, decodes frame FRAME and counts pixels of the subtitle's #ff3b30 (not the fixture's pure red bar, g and b near 0)
 * and, for the second call, pixels that differ from the first call's frame. */
async function savedFrame(page: Page, key: "on" | "off"): Promise<{ tint: number; changed: number }> {
  const [video] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-save").click()]);
  const bytes = readFileSync((await video.path())!).toString("base64");
  return page.evaluate(async ({ bytes, f, key }) => {
    type Engine = { media: { open(b: Blob, o: unknown): Promise<{ videoFrame(i: number): Promise<{ rgba: Uint8Array; release(): void }>; close(): Promise<void> }> } };
    const w = window as unknown as { __overcut: { engine: Engine }; __burnFrame?: Uint8Array };
    const h = await w.__overcut.engine.media.open(new Blob([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))]), { gpu: false, audioRate: 48_000 });
    const fr = await h.videoFrame(f);
    const px = fr.rgba.slice();
    fr.release();
    await h.close();
    let tint = 0, changed = 0;
    const ref = w.__burnFrame;
    for (let i = 0; i < px.length; i += 4) {
      if (px[i]! > 200 && px[i + 1]! > 35 && px[i + 1]! < 85 && px[i + 2]! > 25 && px[i + 2]! < 75) tint++;
      if (ref && Math.abs(px[i]! - ref[i]!) + Math.abs(px[i + 1]! - ref[i + 1]!) + Math.abs(px[i + 2]! - ref[i + 2]!) > 60) changed++;
    }
    if (key === "on") w.__burnFrame = px;
    return { tint, changed };
  }, { bytes, f: FRAME, key });
}

test("subtitles: import focuses the first cue; burn-in off exports a clean video; the sidecar sits above the footer (W2A-4, W2A-3, W2A-1)", async ({ page }, info) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const phone = info.project.name === "phone";
  await page.setViewportSize(phone ? { width: 360, height: 640 } : { width: 1280, height: 800 });
  await open(page);

  // The import puts focus in the first cue's words, caret at the end: typing goes on from there.
  await page.getByTestId("media-input").setInputFiles({ name: "film.srt", mimeType: "application/x-subrip", buffer: Buffer.from(SRT, "utf8") });
  const words = page.getByTestId("text-words");
  await expect(words).toHaveValue("Hello world", { timeout: 10_000 });
  await expect(words).toBeFocused();
  await page.keyboard.type("!");
  await expect(words).toHaveValue("Hello world!");
  await words.blur();
  await reveal(page.getByTestId("text-colour-swatch-red")); // M5 B0-17: open its part of the phone sheet
  await page.getByTestId("text-colour-swatch-red").click(); // #ff3b30: the red the frame check counts
  await expect.poll(async () => JSON.stringify((await doc(page)).sequences[0]!.tracks.find((t) => t.subtitle_style)?.subtitle_style?.colour), { timeout: 10_000 }).toBe("[255,59,48]");
  await expect.poll(async () => redCount((await shotAt(page, FRAME)).data), { timeout: 20_000 }).toBeGreaterThan(100);

  // Export twice: "Burn in subtitles" on (the default), then off. Off, the subtitle's pixels are gone from the frame.
  await page.getByTestId("export-open").click();
  await expect(page.getByTestId("export-burn")).toBeChecked();
  await page.getByTestId("export-go").click();
  await expect(page.getByTestId("export-done")).toBeVisible({ timeout: 90_000 });
  const on = await savedFrame(page, "on");
  await page.getByTestId("export-again").click();
  const burn = page.getByTestId("export-burn");
  await expect(burn).toBeChecked();
  await burn.uncheck();
  await expect(page.getByTestId("export-burn-row")).toContainText("clean video");
  await page.getByTestId("export-go").click();
  await expect(page.getByTestId("export-done")).toBeVisible({ timeout: 90_000 });

  // The sidecar buttons and the notes sit fully above the sticky footer, at this size and the other phone size.
  await expect(page.getByTestId("export-sidecar-vtt")).toBeVisible();
  const ids = ["export-sidecar-srt", "export-sidecar-vtt", "export-done-limited"];
  if (process.env.SUB_SHOTS) await page.screenshot({ path: `${process.env.SUB_SHOTS}/export-done-${phone ? "360x640" : "1280x800"}.png` });
  expect(await aboveFooter(page, ids)).toEqual([]);
  if (phone) {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(200);
    expect(await aboveFooter(page, ids)).toEqual([]);
  }
  const off = await savedFrame(page, "off");
  console.log(`burn-in (${info.project.name}): on ${JSON.stringify(on)}, off ${JSON.stringify(off)}`);
  expect(on.tint, "burned in: the subtitle's colour is in the frame").toBeGreaterThan(300);
  expect(off.tint, "burn-in off: the subtitle's colour is gone").toBeLessThan(on.tint / 2);
  expect(off.changed, "burn-in off: the frames differ where the subtitle was").toBeGreaterThan(300);

  // The sidecar still holds the cues.
  const [side] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-sidecar-srt").click()]);
  expect(readFileSync((await side.path())!, "utf8")).toContain("Hello world!");
  expect(errors).toEqual([]);
});
