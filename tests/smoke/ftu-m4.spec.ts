import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * M4 exit criterion FTU (docs/m4/LEDGER.md): a first-timer's "import, add a transition, a look and a colour tweak, export" in under 3 minutes, through
 * the UI only, at 1280x800 and 390x844. Two plain clips, the Effects tool (rail on desktop, bottom strip on the phone), Dissolve at the cut, the
 * Noir look, an Exposure tweak, export with the dialog's defaults. One frame of the saved file must carry the look (Noir has no colour: the
 * colourful source is grey in the file) and the whole journey must finish in under 3 minutes.
 */
const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4"); // 160x120, 30 fps, 1 s
const FTU_MS = 180_000;
test.use({ serviceWorkers: "block" });

type Win = { __overcutStore: { getState(): { project: { sequences: { tracks: { kind: string; clips: { id: string; effects?: { effect: string }[]; transition?: { effect: string } }[] }[] }[] } }; setSelection(s: Set<string>): void } };
const videoClips = (page: Page) => page.evaluate(() => (window as unknown as Win).__overcutStore.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips);
const click = (page: Page, id: string) => page.getByTestId(id).first().evaluate((el) => (el as HTMLElement).click()); // a phone sheet may still be settling

/** The average channel spread (max - min of r, g, b) of the frame at `seconds` of an exported video: 0 is a grey picture. */
const spread = (page: Page, base64: string, mime: string, seconds: number) =>
  page.evaluate(async ([b64, mime, seconds]) => {
    const v = document.createElement("video");
    v.muted = true;
    v.src = URL.createObjectURL(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: mime }));
    await new Promise<void>((ok, bad) => { v.onloadeddata = () => ok(); v.onerror = () => bad(new Error("the exported file does not play")); });
    await new Promise<void>((ok) => { v.onseeked = () => ok(); v.currentTime = seconds; });
    const c = document.createElement("canvas");
    c.width = v.videoWidth; c.height = v.videoHeight;
    const g = c.getContext("2d", { willReadFrequently: true })!;
    g.drawImage(v, 0, 0);
    const px = g.getImageData(0, 0, c.width, c.height).data;
    let sum = 0, tot = 0;
    for (let i = 0; i < px.length; i += 4) {
      const s = Math.max(px[i]!, px[i + 1]!, px[i + 2]!) - Math.min(px[i]!, px[i + 1]!, px[i + 2]!);
      sum += s;
      tot += px[i]! + px[i + 1]! + px[i + 2]!;
    }
    return { spread: sum / (px.length / 4), mean: tot / (px.length / 4) / 3, width: c.width, height: c.height };
  }, [base64, mime, seconds] as const);

test("FTU (M4): import, add a transition, a look and a colour tweak, export in under 3 minutes, with the look in the file", async ({ page }, info) => {
  test.setTimeout(300_000);
  await page.addInitScript(() => { delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker; });
  const phone = info.project.name === "phone";
  const t0 = Date.now();
  const lap: Record<string, number> = {};
  const mark = (k: string) => { lap[k] = Math.round((Date.now() - t0) / 100) / 10; };

  // Import two clips.
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles([CLIP, CLIP]);
  await expect(page.locator("#tl-summary")).toContainText("2 clips", { timeout: 30_000 });
  await expect(page.getByRole("status").filter({ hasText: /files? imported/ })).toBeAttached({ timeout: 30_000 });
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  if (phone) await page.keyboard.press("Escape"); // the Media sheet
  mark("import");
  const [a, b] = await videoClips(page);
  expect(a && b).toBeTruthy();

  // The Effects tool: a transition into the second clip.
  if (phone) await page.getByTestId("strip-effects").click();
  else await page.getByRole("navigation", { name: /tools/i }).getByRole("button", { name: "Effects", exact: true }).click();
  await click(page, "fx-tool-select");
  await click(page, "fx-tab-transition"); // EP-15: on the first clip, the tab works on the cut after it
  await expect(page.getByTestId("transition-picker")).toBeAttached();
  await click(page, "transition-dissolve");
  await expect.poll(async () => (await videoClips(page))[1]!.transition?.effect).toBe("overcut.dissolve");
  mark("transition");

  // A look and a colour tweak on the second clip: the user selects it (the transition left the first one selected).
  await page.evaluate((id) => { const s = (window as unknown as Win).__overcutStore; s.setSelection(new Set([id])); }, b!.id);
  await click(page, "fx-tab-colour");
  await click(page, "col-look-overcut.look-noir");
  await expect.poll(async () => (await videoClips(page))[1]!.effects?.map((e) => e.effect)).toEqual(["overcut.look-noir"]);
  await page.getByTestId("col-quick-overcut.colour-exposure").press("ArrowRight"); // EP-16: Brightness in Adjust adds Exposure
  await expect.poll(async () => (await videoClips(page))[1]!.effects?.map((e) => e.effect)).toEqual(["overcut.look-noir", "overcut.colour-exposure"]);
  mark("look");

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
  console.log(`FTU M4 (${info.project.name}): ${(total / 1000).toFixed(1)} s total, laps ${JSON.stringify(lap)}, ${name}`);
  info.annotations.push({ type: "ftu", description: JSON.stringify({ totalMs: total, lap, file: name }) });
  expect(total).toBeLessThan(FTU_MS);

  // The file: the first clip (0.3 s) is untouched and colourful; at 1.8 s the second clip carries Noir, so its colour is mostly gone.
  const mime = name.endsWith(".mp4") ? "video/mp4" : "video/webm";
  const b64 = readFileSync(path).toString("base64");
  const plain = await spread(page, b64, mime, 0.3);
  const noir = await spread(page, b64, mime, 1.8);
  console.log(`FTU M4 (${info.project.name}): ${noir.width}x${noir.height}, average channel spread ${plain.spread.toFixed(1)} before the look, ${noir.spread.toFixed(1)} with it`);
  expect(plain.spread).toBeGreaterThan(10);
  expect(noir.spread).toBeLessThan(plain.spread * 0.5);
});
