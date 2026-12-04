import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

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
  await page.getByTestId("text-colour").fill("#ff0000");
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

test("subtitles: a malformed .srt is refused with the line that is wrong", async ({ page }) => {
  test.setTimeout(90_000);
  await open(page);
  await page.getByTestId("media-input").setInputFiles({ name: "bad.srt", mimeType: "application/x-subrip", buffer: Buffer.from("1\n00:00:01,000 -> 00:00:02,000\nx\n", "utf8") });
  await expect(page.getByText(/bad\.srt could not be read as subtitles \(line 2: expected a time range/)).toBeVisible({ timeout: 10_000 });
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
});
