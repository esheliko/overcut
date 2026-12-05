import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { serveModel, useModelsAt } from "./serve-model";

/**
 * M3 T1-11 FTU (docs/features/captions.md "CAP and FTU checks"), desktop 1280x800 and phone 390x844: a first-time user's "import, add captions,
 * export" in under 3 min, through the UI. A fresh project, import a speech clip (`tests/fixtures/speech/ftu-clip.mp4`, H.264 + AAC: 11 s of JFK, public
 * domain, over a plain dark picture), Auto captions with whisper-tiny (the captions test hook serves the pinned model, as `captions.spec.ts`),
 * export with the dialog's defaults (MP4 where the browser encodes it, else WebM), save. One frame of the saved file must show the burned-in
 * captions: bright text pixels in the lower part of a picture that has none (the source is one dark colour).
 */
const CLIP = resolve("tests/fixtures/speech/ftu-clip.mp4");
const MODEL = "whisper-tiny_timestamped";
const FTU_MS = 180_000;
test.use({ serviceWorkers: "block" });

/** Share of bright pixels in the top and bottom halves of the frame at `seconds` of an exported video. */
const brightness = (page: Page, base64: string, mime: string, seconds: number) =>
  page.evaluate(async ([b64, mime, seconds]) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const v = document.createElement("video");
    v.muted = true;
    v.src = URL.createObjectURL(new Blob([bytes], { type: mime }));
    await new Promise<void>((ok, bad) => { v.onloadeddata = () => ok(); v.onerror = () => bad(new Error("the exported file does not play")); });
    await new Promise<void>((ok) => { v.onseeked = () => ok(); v.currentTime = seconds; });
    const c = document.createElement("canvas");
    c.width = v.videoWidth; c.height = v.videoHeight;
    const g = c.getContext("2d", { willReadFrequently: true })!;
    g.drawImage(v, 0, 0);
    const px = g.getImageData(0, 0, c.width, c.height).data;
    let top = 0, bottom = 0;
    for (let i = 0; i < px.length; i += 4) {
      if (px[i]! > 200 && px[i + 1]! > 200 && px[i + 2]! > 200) {
        if (i / 4 / c.width < c.height / 2) top++; else bottom++;
      }
    }
    const half = (c.width * c.height) / 2;
    return { top: top / half, bottom: bottom / half, width: c.width, height: c.height };
  }, [base64, mime, seconds] as const);

test("FTU: import, add captions, export in under 3 minutes, with the captions burned in", async ({ page }, info) => {
  test.setTimeout(300_000);
  test.skip(!(await serveModel(page, MODEL)), "offline: the speech model could not be downloaded, so the journey was not run");
  // Downloads go through the browser's download (Playwright catches it), not the File System Access save picker.
  await page.addInitScript(() => { delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker; });
  const phone = info.project.name === "phone";
  const t0 = Date.now();
  const lap: Record<string, number> = {};
  const mark = (k: string) => { lap[k] = Math.round((Date.now() - t0) / 100) / 10; };

  // A fresh project (`?e2e=bare`: no onboarding), then import.
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  mark("open");
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("clip", { timeout: 30_000 });
  // Import ends with its announcement (and focus moving to the new clip, #352): open the tool only after that, or the tap can race it.
  await expect(page.getByRole("status").filter({ hasText: "1 file imported" })).toBeAttached({ timeout: 30_000 });
  mark("import");

  // Auto captions with the pinned model.
  await useModelsAt(page, "__overcutCaptions");
  if (phone) await page.getByTestId("strip-captions").click();
  else await page.getByRole("navigation", { name: /tools/i }).getByRole("button", { name: "Captions" }).click();
  await expect(page.getByTestId("captions-run")).toBeVisible({ timeout: 10_000 });
  await page.getByTestId("captions-run").click();
  await page.waitForFunction(() => !!(window as unknown as { __overcutCaptions: { last: unknown } }).__overcutCaptions.last, undefined, { timeout: 150_000 });
  if (!phone) await expect(page.getByTestId("captions-note")).toContainText("captions added");
  mark("captions");
  const cues = await page.evaluate(() => (window as unknown as { __overcutCaptions: { last: { cues: { start: number; end: number; text: string }[] } } }).__overcutCaptions.last.cues);
  expect(cues.length).toBeGreaterThan(0);

  // Export with the defaults, save the file.
  await page.getByTestId("export-open").click();
  await page.getByTestId("export-go").click();
  await expect(page.getByTestId("export-done")).toBeVisible({ timeout: 120_000 });
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-save").click()]);
  const name = download.suggestedFilename();
  expect(name).toMatch(/\.(mp4|webm)$/);
  const path = await download.path();
  mark("export");
  const total = Date.now() - t0;
  console.log(`FTU (${info.project.name}): ${(total / 1000).toFixed(1)} s total, laps ${JSON.stringify(lap)}, ${name}, ${cues.length} cues`);
  info.annotations.push({ type: "ftu", description: JSON.stringify({ totalMs: total, lap, file: name }) });
  expect(total).toBeLessThan(FTU_MS);

  // Burned in: at the middle of the first cue the lower half has caption text, the upper half (plain dark picture) none.
  const at = (cues[0]!.start + cues[0]!.end) / 2 / 705_600_000;
  const shot = await brightness(page, readFileSync(path).toString("base64"), name.endsWith(".mp4") ? "video/mp4" : "video/webm", at);
  console.log(`FTU (${info.project.name}): frame at ${at.toFixed(2)} s ${shot.width}x${shot.height}, bright top ${shot.top.toFixed(4)} bottom ${shot.bottom.toFixed(4)}`);
  expect(shot.top).toBeLessThan(0.0005);
  expect(shot.bottom).toBeGreaterThan(0.002);
});
