import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { canvasOpen } from "./canvas-open";

/**
 * UX r17, lane L4 (export and canvas): the canvas choice is never a surprise, export offers the sizes and frame rates people expect, no false alarms.
 * M2.1-UX-15 canvas toast · M2.1-UX-16 Advanced chips, plain sizes, 24-60 fps · M2.1-UX-17 trailing gap, sound caveat, ETA, Tab trap · M2.1-UX-18 one ratio control.
 */
const FIX = resolve("crates/media/tests/fixtures");
const TICKS = 705_600_000;
type Hooks = { __overcut: { engine: { editing: { project(): Promise<unknown> } } }; __overcutStore: { apply(o: unknown[]): Promise<unknown> } };
type P = { media: { id: string }[]; sequences: { id: string; tracks: { id: string; kind: string; clips: { id: string }[] }[] }[] };

const hasFfprobe = (() => { try { execFileSync("ffprobe", ["-version"], { stdio: "ignore" }); return true; } catch { return false; } })();

async function boot(page: Page) {
  await page.addInitScript(() => {
    delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker;
    try { localStorage.removeItem("overcut.export"); localStorage.removeItem("overcut.export.kind"); } catch { /* fresh profile */ }
  });
  await page.goto("/");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if ((page.viewportSize()?.width ?? 0) < 720) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
}

/** A plain PNG of `w` x `h`, drawn by the page (no fixture needed for the shape under test). */
async function png(page: Page, w: number, h: number): Promise<Buffer> {
  const url = await page.evaluate(([w, h]) => { const c = document.createElement("canvas"); c.width = w!; c.height = h!; const g = c.getContext("2d")!; g.fillStyle = "#3a7"; g.fillRect(0, 0, w!, h!); return c.toDataURL("image/png"); }, [w, h]);
  return Buffer.from(url.split(",")[1]!, "base64");
}

/** The 1 s fixture repeated `copies` times on V1 on a fixed `width` x `height` canvas at `fps` (the bare test page: no autosave in the way). */
async function edit(page: Page, copies: number, width: number, height: number, fps = 30) {
  await page.addInitScript(() => {
    delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker;
    try { localStorage.removeItem("overcut.export"); localStorage.removeItem("overcut.export.kind"); } catch { /* fresh profile */ }
  });
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.getByTestId("media-input").setInputFiles(resolve(FIX, "vp9_opus.webm"));
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  await page.evaluate(async ({ TICKS, copies, width, height, fps }) => {
    const w = window as unknown as Hooks;
    const p = (await w.__overcut.engine.editing.project()) as P;
    const seq = p.sequences[0]!;
    const v1 = seq.tracks.find((t) => t.kind === "video")!;
    const ops: unknown[] = [{ op: "set_canvas", sequence: seq.id, frame_rate: { num: fps, den: 1 }, resolution: { width, height }, size_fixed: true, rate_fixed: true }];
    for (const t of seq.tracks) for (const c of t.clips) ops.push({ op: "trim_out", clip: c.id, end: TICKS });
    for (let k = 1; k < copies; k++) ops.push({ op: "insert_clip", track: v1.id, clip: { id: (0xa000 + k).toString(16).padStart(32, "0"), media: p.media[0]!.id, start: k * TICKS, source_in: 0, duration: TICKS } });
    await w.__overcutStore.apply(ops);
  }, { TICKS, copies, width, height, fps });
  await expect(page.locator("#tl-summary")).toContainText(copies === 1 ? "1 clip" : `${copies} clips`);
}

/** Trims the picture (V1's first clip) to end `cut` seconds before the sound does. */
async function shortenPicture(page: Page, seconds: number) {
  await page.evaluate(async ({ TICKS, seconds }) => {
    const w = window as unknown as Hooks;
    const p = (await w.__overcut.engine.editing.project()) as P;
    const v = p.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!;
    await w.__overcutStore.apply([{ op: "trim_out", clip: v.id, end: Math.round(TICKS * seconds) }]);
  }, { TICKS, seconds });
}

const openAdvanced = async (page: Page) => {
  await page.getByTestId("export-open").click();
  await expect(page.getByTestId("export-go")).toBeVisible();
  await page.getByText("Advanced").click();
  await expect(page.getByTestId("export-fps")).toBeVisible();
};

// ---- M2.1-UX-15 ----
test("UX-15: a portrait first clip sets the canvas and says so once, with Change opening the Canvas dialog", async ({ page }) => {
  test.setTimeout(90_000);
  await boot(page);
  await page.getByTestId("media-input").setInputFiles({ name: "tall.png", mimeType: "image/png", buffer: await png(page, 360, 640) });
  const toast = page.getByTestId("canvas-toast");
  await expect(toast).toContainText("Canvas set to 9:16 from tall.png", { timeout: 30_000 });
  await expect(toast).toHaveCount(1);
  expect((await page.getByTestId("canvas-toast-change").boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await page.getByTestId("canvas-toast-change").click();
  await expect(page.getByTestId("canvas-dialog")).toBeVisible();
  await expect(toast).toHaveCount(0);
  await page.getByTestId("canvas-cancel").click();
  // A later import does not say it again (it lands in Media: the timeline has a clip, so the app offers "Add to timeline").
  await page.getByTestId("media-input").setInputFiles({ name: "square.png", mimeType: "image/png", buffer: await png(page, 400, 400) });
  await expect(page.getByTestId("toast")).toContainText("Added to Media", { timeout: 30_000 });
  await page.getByTestId("toast-action").click();
  await expect(page.locator("#tl-summary")).toContainText("2 clips", { timeout: 30_000 });
  await page.waitForTimeout(500);
  await expect(toast).toHaveCount(0);
});

test("UX-15: a 16:9 first clip into the 16:9 default says nothing", async ({ page }) => {
  test.setTimeout(90_000);
  await boot(page);
  await page.getByTestId("media-input").setInputFiles({ name: "wide.png", mimeType: "image/png", buffer: await png(page, 640, 360) });
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  await page.waitForTimeout(800); // the toast would be up by now
  await expect(page.getByTestId("canvas-toast")).toHaveCount(0);
});

// ---- M2.1-UX-16 ----
test("UX-16: Advanced is chip rows: sizes by plain name up to the project's (marked), 24 to 60 fps; no select", async ({ page }) => {
  test.setTimeout(90_000);
  await edit(page, 1, 1920, 1080);
  await openAdvanced(page);
  const dialog = page.getByTestId("export-dialog");
  await expect(dialog.locator("select")).toHaveCount(0);
  const res = page.getByTestId("export-resolution");
  await expect(res.getByRole("radio")).toHaveText(["1080p · project", "720p", "480p"]);
  await expect(res).toHaveAttribute("data-value", "1920x1080");
  await expect(page.getByTestId("export-fps").getByRole("radio")).toHaveText(["23.976", "24", "25", "29.97", "30 · project", "50", "59.94", "60"]) // M5P-19;
  for (const id of ["export-resolution", "export-fps", "export-format", "export-quality"]) await expect(page.getByTestId(id)).toHaveAttribute("role", "radiogroup");
  for (const chip of await dialog.locator(".ex-adv-chips .ex-chip").all()) expect((await chip.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await page.getByTestId("export-resolution-1280x720").click();
  await expect(page.getByTestId("export-summary")).toContainText("720p");
  // arrow keys move the choice (a radio group)
  await page.getByTestId("export-fps-same").focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("export-fps")).toHaveAttribute("data-value", "50");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

for (const fps of [30, 60]) {
  test(`UX-16: a 2 s clip exports at ${fps} fps (probed)`, async ({ page }, info) => {
    test.skip(info.project.name === "phone", "the encode is the same on both viewports; once is enough");
    test.setTimeout(180_000);
    await edit(page, 2, 640, 360);
    await openAdvanced(page);
    if (fps !== 30) await page.getByTestId(`export-fps-${fps}`).click();
    await expect(page.getByTestId("export-summary")).toContainText(`${fps} fps`);
    const t0 = Date.now();
    await page.getByTestId("export-go").click();
    await expect(page.getByTestId("export-done")).toBeVisible({ timeout: 150_000 });
    const ms = Date.now() - t0;
    info.annotations.push({ type: "export-time", description: `2 s 640x360 at ${fps} fps: ${ms} ms` });
    console.log(`[r17] export 2 s 640x360 at ${fps} fps: ${ms} ms`);
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-save").click()]);
    const file = info.outputPath(download.suggestedFilename());
    await download.saveAs(file);
    test.skip(!hasFfprobe, "ffprobe is not installed here");
    const [frames, rate] = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-count_frames", "-show_entries", "stream=nb_read_frames,avg_frame_rate", "-of", "default=nw=1", file]).toString()
      .split("\n").reduce<[number, number]>((acc, l) => { const [k, v] = l.split("="); if (k === "nb_read_frames") acc[0] = Number(v); if (k === "avg_frame_rate") { const [n, d] = v!.split("/").map(Number); acc[1] = n! / (d || 1); } return acc; }, [0, 0]);
    expect(frames).toBe(2 * fps);
    expect(rate).toBeCloseTo(fps, 0);
  });
}

// ---- M2.1-UX-17 ----
test("UX-17: a 0.1 s black tail is not a warning (the button says Export); 0.5 s is", async ({ page }) => {
  test.setTimeout(90_000);
  await edit(page, 1, 640, 360);
  await shortenPicture(page, 0.9);
  await page.getByTestId("export-open").click();
  await expect(page.getByTestId("export-go")).toBeVisible();
  await expect(page.getByTestId("export-warning")).toHaveCount(0);
  await expect(page.getByTestId("export-go")).toHaveText("Export");
  await page.getByTestId("export-close").click();
  await shortenPicture(page, 0.5);
  await page.getByTestId("export-open").click();
  await expect(page.getByTestId("export-warning")).toContainText("1 gap");
  await expect(page.getByTestId("export-go")).toHaveText("Export anyway");
});

test("UX-17: no sound caveat before export; the time left waits for 5%", async ({ page }, info) => {
  test.skip(info.project.name === "phone", "the progress view is the same on both viewports");
  test.setTimeout(180_000);
  await edit(page, 6, 640, 360);
  await page.getByTestId("export-open").click();
  await expect(page.getByTestId("export-go")).toBeVisible();
  const dialog = page.getByTestId("export-dialog");
  await expect(dialog).not.toContainText("may not play");
  // M5F-2 (lane Y): the one place that may say it before exporting is the WhatsApp choice (where iPhones need AAC); never the figure or the format line.
  await expect(dialog.locator(".ex-hero")).not.toContainText("without sound");
  await expect(dialog.getByTestId("export-format-note")).toHaveCount(0);
  const others = await dialog.locator(".export-chip-choice:not(:has([data-testid=export-preset-whatsapp]))").allInnerTexts();
  expect(others.filter((t) => /without sound/.test(t))).toEqual([]);
  await expect(page.getByTestId("export-format-warning")).toHaveCount(0);
  // Watch every frame of the progress view: a "… left" figure never shows below 5%.
  await page.evaluate(() => {
    const w = window as unknown as { __etaSeen: { pct: number; text: string }[] };
    w.__etaSeen = [];
    const tick = () => {
      const bar = document.querySelector('[data-testid="export-progress"]');
      const meta = document.querySelector(".export-meta");
      if (bar && meta) w.__etaSeen.push({ pct: Number(bar.getAttribute("aria-valuenow")), text: meta.textContent ?? "" });
      if (!document.querySelector('[data-testid="export-done"]')) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.getByTestId("export-go").click();
  await expect(page.getByTestId("export-done")).toBeVisible({ timeout: 150_000 });
  const seen = await page.evaluate(() => (window as unknown as { __etaSeen: { pct: number; text: string }[] }).__etaSeen);
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.filter((s) => s.pct < 5 && /About .* left/.test(s.text))).toEqual([]);
});

test("UX-17: Tab and Shift+Tab stay inside the export dialog", async ({ page }) => {
  test.setTimeout(90_000);
  await edit(page, 1, 640, 360);
  await page.getByTestId("export-open").click();
  await expect(page.getByTestId("export-go")).toBeVisible();
  const inside = () => page.evaluate(() => !!document.activeElement && !!document.querySelector('[data-testid="export-dialog"]')?.contains(document.activeElement) && document.activeElement.tagName !== "DIALOG");
  await page.getByTestId("export-go").focus();
  for (let i = 0; i < 30; i++) { await page.keyboard.press("Tab"); expect(await inside(), `Tab ${i + 1}`).toBe(true); }
  await page.getByTestId("export-close").focus();
  for (let i = 0; i < 30; i++) { await page.keyboard.press("Shift+Tab"); expect(await inside(), `Shift+Tab ${i + 1}`).toBe(true); }
  // the last stop wraps to the first
  await page.getByTestId("export-go").focus();
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("export-close")).toBeFocused();
});

// ---- M2.1-UX-18 ----
test("UX-18: the Canvas dialog shows the ratio once, with Match first clip and Custom beside it", async ({ page }) => {
  test.setTimeout(90_000);
  await edit(page, 1, 1920, 1080);
  await canvasOpen(page).click();
  const dialog = page.getByTestId("canvas-dialog");
  await expect(dialog).toBeVisible();
  const groups = dialog.getByRole("radiogroup").filter({ has: page.getByRole("radio", { name: /9:16/ }) });
  await expect(groups).toHaveCount(1);
  await expect(dialog.getByRole("radio", { name: /9:16/ })).toHaveCount(1);
  await expect(dialog.getByRole("button", { name: /9:16/ })).toHaveCount(0); // no separate one-tap tiles
  const shape = page.getByTestId("canvas-shape");
  await expect(shape.getByRole("radio")).toHaveCount(7);
  await expect(shape.getByRole("radio").first()).toHaveText(/Match first clip/);
  await expect(shape.getByRole("radio").last()).toHaveText(/Custom size/);
  for (const r of await shape.getByRole("radio").all()) expect((await r.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  // Choosing a ratio stages it; Apply makes it one edit.
  await page.getByTestId("canvas-shape-9:16").click();
  await expect(page.getByTestId("canvas-result")).toContainText("1080 × 1920");
  await page.getByTestId("canvas-apply").click();
  await expect(canvasOpen(page)).toHaveAccessibleName(/9:16/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});
