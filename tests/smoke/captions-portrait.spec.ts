import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { serveModel, useModelsAt } from "./serve-model";

/**
 * M3 FP-1 (`docs/features/captions.md` "Fit to the canvas"), phone 390x844: auto captions on a 1080x1920 project fit the picture. Import
 * `tests/fixtures/speech/ftu-portrait.mp4` (the FTU speech, 11 s of JFK, over a plain dark 1080x1920 picture), Auto captions with whisper-tiny
 * (served as in `captions.spec.ts`). Every cue is at most two caption lines; in the preview at each cue's middle and in the exported file
 * at the same moments, the caption's bright pixels lie inside the frame (a margin from every edge) and are no taller than two lines. Before
 * the fix the first cue (59 characters) took five lines at 5.5% of the height and its last line was cut by the bottom edge.
 * The 16:9 case is `ftu.spec.ts` and `captions.spec.ts` (unchanged).
 */
const CLIP = resolve("tests/fixtures/speech/ftu-portrait.mp4");
const MODEL = "whisper-tiny_timestamped";
const TICKS = 705_600_000;
test.use({ serviceWorkers: "block" });

type Cue = { start: number; duration: number; text: { text: string; size: number } };
type Px = { width: number; height: number; data: number[] | Uint8ClampedArray };
/** The picture (pixels brighter than the letterbox) and the caption (near-white pixels) in one RGBA image. */
const boxes = (p: Px) => {
  const pic = { top: p.height, bottom: -1, left: p.width, right: -1 };
  const txt = { top: p.height, bottom: -1, left: p.width, right: -1, n: 0 };
  for (let y = 0; y < p.height; y++) for (let x = 0; x < p.width; x++) {
    const i = (y * p.width + x) * 4;
    const [r, g, b] = [p.data[i]!, p.data[i + 1]!, p.data[i + 2]!];
    if (r + g + b > 60) { pic.top = Math.min(pic.top, y); pic.bottom = Math.max(pic.bottom, y); pic.left = Math.min(pic.left, x); pic.right = Math.max(pic.right, x); }
    if (r > 200 && g > 200 && b > 200) { txt.n++; txt.top = Math.min(txt.top, y); txt.bottom = Math.max(txt.bottom, y); txt.left = Math.min(txt.left, x); txt.right = Math.max(txt.right, x); }
  }
  return { pic, txt };
};
/** The caption is inside the picture and at most two lines tall (bright height under 2.7 font sizes: two lines are about 2.1, three 3.3). */
type Boxes = ReturnType<typeof boxes>;
function fits(b: Boxes, size: number, what: string) {
  const { pic, txt } = b;
  const h = pic.bottom - pic.top + 1;
  const margin = Math.max(1, h * 0.01);
  const res = { picture: [pic.left, pic.top, pic.right, pic.bottom], text: [txt.left, txt.top, txt.right, txt.bottom], lit: txt.n, heightInSizes: +((txt.bottom - txt.top + 1) / (h * size)).toFixed(2) };
  console.log(`${what}: ${JSON.stringify(res)}`);
  expect(txt.n, `${what}: the caption is drawn`).toBeGreaterThan(20);
  expect(txt.top, `${what}: top inside the frame`).toBeGreaterThanOrEqual(pic.top + margin);
  expect(txt.bottom, `${what}: bottom inside the frame`).toBeLessThanOrEqual(pic.bottom - margin);
  expect(txt.left, `${what}: left inside`).toBeGreaterThanOrEqual(pic.left + margin);
  expect(txt.right, `${what}: right inside`).toBeLessThanOrEqual(pic.right - margin);
  expect(res.heightInSizes, `${what}: at most two lines`).toBeLessThan(2.7);
}

async function previewAt(page: Page, seconds: number): Promise<Px> {
  return page.evaluate(async (t) => {
    const h = (window as unknown as { __overcutPreview: { player: { seek(f: number): void }; stats(): Promise<{ scrubMs: number[] }>; shot(): Promise<{ width: number; height: number; data: Uint8ClampedArray }> } }).__overcutPreview;
    const n = (await h.stats()).scrubMs.length;
    h.player.seek(Math.round(t * 30));
    const until = performance.now() + 15_000;
    while ((await h.stats()).scrubMs.length <= n && performance.now() < until) await new Promise((r) => setTimeout(r, 25));
    const s = await h.shot();
    return { width: s.width, height: s.height, data: Array.from(s.data) };
  }, seconds);
}

/** Frames of the exported file at `times` (seconds), decoded by the browser and measured there (`boxes`: full frames are too big to return). */
const framesOf = (page: Page, base64: string, mime: string, times: number[]) =>
  page.evaluate(async ([b64, mime, times, measure]) => {
    const boxesOf = (0, eval)(measure) as (p: { width: number; height: number; data: Uint8ClampedArray }) => Boxes;
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const v = document.createElement("video");
    v.muted = true;
    v.src = URL.createObjectURL(new Blob([bytes], { type: mime }));
    await new Promise<void>((ok, bad) => { v.onloadeddata = () => ok(); v.onerror = () => bad(new Error("the exported file does not play")); });
    const out: { width: number; height: number; boxes: Boxes }[] = [];
    for (const t of times) {
      await new Promise<void>((ok) => { v.onseeked = () => ok(); v.currentTime = t; });
      const c = document.createElement("canvas");
      c.width = v.videoWidth; c.height = v.videoHeight;
      const g = c.getContext("2d", { willReadFrequently: true })!;
      g.drawImage(v, 0, 0);
      out.push({ width: c.width, height: c.height, boxes: boxesOf({ width: c.width, height: c.height, data: g.getImageData(0, 0, c.width, c.height).data }) });
    }
    return out;
  }, [base64, mime, times, `(${boxes.toString()})`] as const);

test("auto captions on a 9:16 project: every cue at most two lines and inside the frame, in the preview and the export", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "a phone check (390x844); the 16:9 case is ftu.spec.ts and captions.spec.ts");
  test.setTimeout(300_000);
  test.skip(!(await serveModel(page, MODEL)), "offline: the speech model could not be downloaded");
  await page.addInitScript(() => { delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker; });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("clip", { timeout: 30_000 });
  await expect(page.getByRole("status").filter({ hasText: "1 file imported" })).toBeAttached({ timeout: 30_000 });
  const res = await page.evaluate(() => (window as unknown as { __overcutStore: { getState(): { project: { sequences: { resolution: { width: number; height: number } }[] } } } }).__overcutStore.getState().project.sequences[0]!.resolution);
  expect(res).toEqual({ width: 1080, height: 1920 });

  await useModelsAt(page, "__overcutCaptions");
  await page.getByTestId("strip-captions").click();
  await expect(page.getByTestId("captions-run")).toBeVisible({ timeout: 10_000 });
  await page.getByTestId("captions-run").click();
  await page.waitForFunction(() => !!(window as unknown as { __overcutCaptions: { last: unknown } }).__overcutCaptions.last, undefined, { timeout: 150_000 });
  let cues: Cue[] = [];
  await expect.poll(async () => {
    cues = await page.evaluate(() => {
      type T = { subtitle_style?: unknown; clips: unknown[] };
      const st = (window as unknown as { __overcutStore: { getState(): { project: { sequences: { tracks: T[] }[] } } } }).__overcutStore;
      return (st.getState().project.sequences[0]!.tracks.find((t) => t.subtitle_style)?.clips ?? []) as never;
    });
    return cues.length;
  }, { timeout: 10_000 }).toBeGreaterThan(1);
  console.log(`cues (${cues.length}): ${JSON.stringify(cues.map((c) => [c.start / TICKS, (c.start + c.duration) / TICKS, c.text.text]))}`);
  for (const c of cues) expect(c.text.size, "caption size from the short side").toBeCloseTo(0.0309, 4);

  // Preview: the sheet closed so the picture is as large as the phone shows it.
  await page.keyboard.press("Escape");
  const mids = cues.map((c) => (c.start + c.duration / 2) / TICKS);
  for (const [i, t] of mids.entries()) {
    let p: Px = { width: 0, height: 0, data: [] };
    await expect.poll(async () => { p = await previewAt(page, t); return boxes(p).txt.n; }, { timeout: 20_000 }).toBeGreaterThan(20);
    fits(boxes(p), cues[i]!.text.size, `preview cue ${i + 1} at ${t.toFixed(2)} s (${p.width}x${p.height})`);
    if (process.env.CAP_SHOTS && i === 0) await page.screenshot({ path: `${process.env.CAP_SHOTS}/captions-portrait-390x844.png` });
  }

  // The exported file (the dialog's defaults, burned in), decoded at the same moments.
  await page.getByTestId("export-open").click();
  await page.getByTestId("export-go").click();
  await expect(page.getByTestId("export-done")).toBeVisible({ timeout: 180_000 });
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-save").click()]);
  const name = download.suggestedFilename();
  // Decoded in a blank page of its own: a phone's Save can move the editor page on (its download navigation).
  const viewer = await page.context().newPage();
  await viewer.goto("about:blank");
  const frames = await framesOf(viewer, readFileSync((await download.path())!).toString("base64"), name.endsWith(".mp4") ? "video/mp4" : "video/webm", mids);
  await viewer.close();
  for (const [i, f] of frames.entries()) {
    expect([f.width, f.height]).toEqual([1080, 1920]);
    fits(f.boxes, cues[i]!.text.size, `export cue ${i + 1} at ${mids[i]!.toFixed(2)} s`);
  }
  expect(errors).toEqual([]);
});

test("an imported .srt with a long cue on a 9:16 project: split into cues of at most two lines, each inside the frame", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "a phone check (390x844)");
  test.setTimeout(120_000);
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.getByRole("status").filter({ hasText: "1 file imported" })).toBeAttached({ timeout: 30_000 });
  // The audit's first cue (59 characters: five lines before the fix), as one .srt cue of 4 s.
  const SRT = "1\n00:00:00,500 --> 00:00:04,500\nAnd so my fellow Americans ask not what your country can do\n";
  await page.getByTestId("media-input").setInputFiles({ name: "long.srt", mimeType: "application/x-subrip", buffer: Buffer.from(SRT, "utf8") });
  let cues: Cue[] = [];
  await expect.poll(async () => {
    cues = await page.evaluate(() => {
      type T = { subtitle_style?: unknown; clips: unknown[] };
      const st = (window as unknown as { __overcutStore: { getState(): { project: { sequences: { tracks: T[] }[] } } } }).__overcutStore;
      return (st.getState().project.sequences[0]!.tracks.find((t) => t.subtitle_style)?.clips ?? []) as never;
    });
    return cues.length;
  }, { timeout: 10_000 }).toBeGreaterThan(1);
  console.log(`srt cues: ${JSON.stringify(cues.map((c) => [c.start / TICKS, (c.start + c.duration) / TICKS, c.text.text]))}`);
  expect(cues.map((c) => c.text.text).join(" ")).toBe("And so my fellow Americans ask not what your country can do");
  expect(cues[0]!.start / TICKS).toBeCloseTo(0.5, 3);
  expect((cues.at(-1)!.start + cues.at(-1)!.duration) / TICKS).toBeCloseTo(4.5, 3);
  await page.keyboard.press("Escape");
  for (const [i, c] of cues.entries()) {
    const t = (c.start + c.duration / 2) / TICKS;
    let p: Px = { width: 0, height: 0, data: [] };
    await expect.poll(async () => { p = await previewAt(page, t); return boxes(p).txt.n; }, { timeout: 20_000 }).toBeGreaterThan(20);
    fits(boxes(p), c.text.size, `preview srt cue ${i + 1} at ${t.toFixed(2)} s (${p.width}x${p.height})`);
    if (process.env.CAP_SHOTS && i === 0) await page.screenshot({ path: `${process.env.CAP_SHOTS}/captions-srt-390x844.png` });
  }
});
