import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { reveal, stripTool } from "./phone-tools"; // M5 B0-13: Edit, Crop, Replace, Extend, Detach, Group and Keyframe open from the strip's More

/**
 * Editing polish round 3 (docs/m4/editing-polish.md): EP-17, the selected clip's length at the top of Details, one tap from typing an exact length.
 * Desktop (1280x800, docked Details) and phone (390x844, the Edit sheet).
 */
const CLIP = resolve("crates/media/tests/fixtures/flash_click.mp4"); // 3 s, 30 fps, picture + sound
const phoneOf = (info: { project: { name: string } }) => info.project.name === "phone";

async function boot(page: Page, phone: boolean): Promise<void> {
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  if (phone && (await page.getByRole("button", { name: "Close panel" }).isVisible())) await page.getByRole("button", { name: "Close panel" }).click();
}

test("EP-17: Details shows the clip's length; a tap on it types an exact length (one undo step)", async ({ page }, info) => {
  const phone = phoneOf(info);
  test.setTimeout(90_000);
  await boot(page, phone);
  await page.evaluate(() => {
    const s = (window as unknown as { __overcutStore: { getState(): { project: { sequences: { tracks: { kind: string; clips: { id: string }[] }[] }[] } }; setSelection(s: Set<string>): void } }).__overcutStore;
    s.setSelection(new Set([s.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!.id]));
  });
  if (phone) await stripTool(page, "edit");
  const len = page.getByTestId("insp-length");
  await expect(len).toBeVisible();
  await expect(len).toHaveText("3 s");
  await expect(len).toHaveAccessibleName(/^Length 3 s/);
  // Measured once the phone sheet has settled: mid-slide the box reads 43.99997 (a transform's rounding).
  if (phone) await expect.poll(async () => Math.round((await len.boundingBox())!.height * 100) / 100).toBeGreaterThanOrEqual(44);
  await len.click();
  await expect(page.getByTestId("timing-dialog")).toBeVisible();
  await page.getByTestId("timing-duration").fill("00:02:00");
  await page.getByTestId("timing-set-duration").click();
  await expect(len).toHaveText("2 s");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /^Undo/ }).first().click();
  await expect(len).toHaveText("3 s");
});

test("EP-18: Fit, Fill and Stretch sit at the top of Details (they were in the closed Crop & flip section); Fill is one tap", async ({ page }, info) => {
  const phone = phoneOf(info);
  test.setTimeout(90_000);
  await boot(page, phone);
  await page.evaluate(() => {
    const s = (window as unknown as { __overcutStore: { getState(): { project: { sequences: { tracks: { kind: string; clips: { id: string }[] }[] }[] } }; setSelection(s: Set<string>): void } }).__overcutStore;
    s.setSelection(new Set([s.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!.id]));
  });
  if (phone) await stripTool(page, "edit");
  const fill = page.getByTestId("insp-fit-cover");
  await expect(fill).toBeVisible(); // no section to open first
  await expect(page.getByTestId("insp-fit-contain")).toHaveAttribute("aria-pressed", "true");
  await fill.click();
  await expect(fill).toHaveAttribute("aria-pressed", "true");
  const fit = await page.evaluate(() => {
    const s = (window as unknown as { __overcutStore: { getState(): { project: { sequences: { tracks: { kind: string; clips: { transform?: { fit?: string } }[] }[] }[] } } } }).__overcutStore;
    return s.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!.transform?.fit;
  });
  expect(fit).toBe("cover");
});

test("EP-19: the export sheet shows size and frame rate outside Advanced, right under the destinations (lane L: tiles lead so WhatsApp is on the first screen)", async ({ page }, info) => {
  test.setTimeout(90_000);
  await boot(page, phoneOf(info));
  await page.getByTestId("export-open").click();
  await expect(page.getByTestId("export-dialog")).toBeVisible();
  for (const id of ["export-resolution", "export-fps"]) {
    const row = page.getByTestId(id);
    await expect(row).toBeVisible(); // not inside the closed Advanced section
    expect(await row.evaluate((el) => !el.closest("details"))).toBe(true);
  }
  // Lane L (N5): the destinations lead; size and frame rate follow them directly (no longer on the first screen of a short phone, but one short scroll away).
  const tiles = (await page.locator(".export-presets").boundingBox())!;
  const size = (await page.getByTestId("export-resolution").boundingBox())!;
  expect(size.y).toBeGreaterThan(tiles.y);
});

type W15 = { __overcutStore: { getState(): { project: { sequences: { tracks: { kind: string; clips: { id: string; transition?: { effect: string } }[] }[] }[] }; selection: Set<string> }; setSelection(s: Set<string>): void } };
const vclips = (page: Page) => page.evaluate(() => (window as unknown as W15).__overcutStore.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips);

test("EP-15: select the first clip, Transition: it plays across the cut after it; one tap puts it at the clip's own start instead", async ({ page }, info) => {
  const phone = phoneOf(info);
  test.setTimeout(90_000);
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles([CLIP, CLIP]);
  await expect(page.locator("#tl-summary")).toContainText("2 clips", { timeout: 30_000 });
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  if (phone && (await page.getByRole("button", { name: "Close panel" }).isVisible())) await page.getByRole("button", { name: "Close panel" }).click();
  const [a, b] = await vclips(page);
  await page.evaluate((id) => (window as unknown as W15).__overcutStore.setSelection(new Set([id])), a!.id);
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Effects", exact: true }).click();
  await page.getByTestId("fx-tab-transition").click();
  await expect(page.getByTestId("fx-transition-into")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("fx-transition-none")).toContainText("into the next one");
  if (phone) expect((await page.getByTestId("fx-transition-into").boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await page.getByTestId("transition-dissolve").click();
  await expect.poll(async () => (await vclips(page))[1]!.transition?.effect).toBe("overcut.dissolve");
  expect((await vclips(page))[0]!.transition).toBeUndefined();
  await expect(page.getByTestId("fx-transition-current")).toBeVisible();
  // The first clip stays selected (no jump to the second one).
  expect(await page.evaluate(() => [...(window as unknown as W15).__overcutStore.getState().selection])).toEqual([a!.id]);
  // "At this clip's start": a fade in from nothing on the first clip; the cut keeps its dissolve.
  await page.getByTestId("fx-transition-start").click();
  await expect(page.getByTestId("fx-transition-none")).toContainText("fades in from nothing");
  await page.getByTestId("transition-dissolve").click();
  await expect.poll(async () => (await vclips(page))[0]!.transition?.effect).toBe("overcut.dissolve");
  expect((await vclips(page))[1]!.transition?.effect).toBe("overcut.dissolve");
  // The second clip's own Transition tab shows the same dissolve (one transition per cut, wherever it was picked).
  await page.evaluate((id) => (window as unknown as W15).__overcutStore.setSelection(new Set([id])), b!.id);
  await expect(page.getByTestId("fx-transition-current")).toBeVisible();
  await expect(page.getByTestId("fx-transition-into")).toHaveCount(0);
});

const COLOURFUL = resolve("crates/media/tests/fixtures/h264_aac.mp4"); // 160x120, 1 s, a colour pattern
type Shot = { width: number; height: number; data: Uint8ClampedArray };
/** Mean colour spread (max - min channel) of the preview's current frame: near 0 for black and white. */
const previewSpread = (page: Page) => page.evaluate(async () => {
  const s = await (window as unknown as { __overcutPreview: { shot(): Promise<Shot> } }).__overcutPreview.shot();
  let sum = 0;
  for (let i = 0; i < s.data.length; i += 4) sum += Math.max(s.data[i]!, s.data[i + 1]!, s.data[i + 2]!) - Math.min(s.data[i]!, s.data[i + 1]!, s.data[i + 2]!);
  return sum / (s.data.length / 4);
});
type W16 = { __overcutStore: { getState(): { project: { sequences: { tracks: { kind: string; clips: { id: string; effects?: { effect: string; values: { value: number }[] }[] }[] }[] }[] } }; setSelection(s: Set<string>): void } };
const fx16 = (page: Page) => page.evaluate(() => (window as unknown as W16).__overcutStore.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!.effects ?? []);

test("EP-16: Colour opens on Adjust (Warmth one move away), looks filter by Warm / Cool / B&W, and holding Compare shows the clip before", async ({ page }, info) => {
  const phone = phoneOf(info);
  test.setTimeout(90_000);
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(COLOURFUL);
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  if (phone && (await page.getByRole("button", { name: "Close panel" }).isVisible())) await page.getByRole("button", { name: "Close panel" }).click();
  await page.evaluate(() => { const s = (window as unknown as W16).__overcutStore; s.setSelection(new Set([s.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!.id])); });
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Effects", exact: true }).click();
  await page.getByTestId("fx-tab-colour").click();

  // Adjust is the first thing in Colour, in view; Warmth adds Temperature and tint with its first value set.
  const warmth = page.getByTestId("col-quick-overcut.colour-temperature");
  await expect(page.getByTestId("col-adjust")).toBeInViewport();
  await expect(page.getByTestId("col-compare")).toBeDisabled(); // nothing to compare yet
  await warmth.press("ArrowRight");
  await warmth.press("ArrowRight");
  await expect.poll(async () => (await fx16(page)).map((e) => [e.effect, e.values[0]!.value])).toEqual([["overcut.colour-temperature", 0.02]]);
  await expect(page.getByTestId("col-add-overcut.colour-temperature")).toHaveCount(0); // not a chip as well
  if (phone) expect((await page.getByTestId("col-quick-more-overcut.colour-temperature").boundingBox())!.height).toBeGreaterThanOrEqual(44);

  // Black & white keeps the three mono looks; Noir drains the colour from the preview.
  await reveal(page.getByTestId("col-group-mono")); // M5 B0-16: open its part of the phone sheet
  await page.getByTestId("col-group-mono").click();
  await expect(page.locator(".col-grid .col-look")).toHaveCount(3);
  const before = await previewSpread(page);
  expect(before).toBeGreaterThan(40);
  await page.getByTestId("col-look-overcut.look-noir").click();
  await expect.poll(() => previewSpread(page), { timeout: 10_000 }).toBeLessThan(before / 4);

  // Hold Compare: "Before" on the picture, the colour comes back; let go: Noir again. The project never changed.
  const compare = page.getByTestId(phone ? "col-compare-looks" : "col-compare"); // M5 B0-16: a phone sheet's Looks part has its own Compare
  await compare.scrollIntoViewIfNeeded();
  const box = (await compare.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(page.getByTestId("compare-badge")).toBeVisible();
  await expect.poll(() => previewSpread(page), { timeout: 10_000 }).toBeGreaterThan(before * 0.8);
  expect((await fx16(page)).map((e) => e.effect)).toEqual(["overcut.colour-temperature", "overcut.look-noir"]);
  await page.mouse.up();
  await expect(page.getByTestId("compare-badge")).toHaveCount(0);
  await expect.poll(() => previewSpread(page), { timeout: 10_000 }).toBeLessThan(before / 4);
});

test("EP-18: Overlay offers the device's picker first; the chosen file lands as the overlay on a new track, selected", async ({ page }, info) => {
  test.skip(phoneOf(info), "the Overlay picker is the same dialog on the phone (from the timeline's More)");
  test.setTimeout(90_000);
  await boot(page, false);
  await page.getByTestId("tl-overlay-btn").click();
  await expect(page.getByTestId("overlay-picker")).toBeVisible();
  await expect(page.getByTestId("overlay-device")).toBeVisible();
  await page.getByTestId("overlay-input").setInputFiles(COLOURFUL);
  await expect(page.getByTestId("overlay-picker")).toHaveCount(0);
  type W18 = { __overcutStore: { getState(): { project: { sequences: { tracks: { kind: string; clips: { id: string }[] }[] }[] }; selection: Set<string> } } };
  const shape = () => page.evaluate(() => { const st = (window as unknown as W18).__overcutStore.getState(); const v = st.project.sequences[0]!.tracks.filter((t) => t.kind === "video"); return { tracks: v.map((t) => t.clips.length), top: v.at(-1)!.clips[0]?.id ?? "", sel: [...st.selection] }; });
  await expect.poll(async () => (await shape()).tracks, { timeout: 20_000 }).toEqual([1, 1]);
  const s = await shape();
  expect(s.sel).toContain(s.top);
  await expect(page.getByRole("status").filter({ hasText: /added to Media/i })).toHaveCount(0);
});

test.describe("export download", () => {
test.use({ serviceWorkers: "block" }); // the saved file comes as a download event (as in ftu-m4.spec.ts)
test("EP-19: a project smaller than 1080p exports at 1080p when asked (made larger)", async ({ page }, info) => {
  test.skip(phoneOf(info), "the same export sheet; one export run is enough");
  test.setTimeout(120_000);
  await page.addInitScript(() => { delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker; }); // Save = a download
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.getByTestId("media-input").setInputFiles(COLOURFUL); // 160x120: the project is 160x120
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  await page.getByTestId("export-open").click();
  const up = page.getByTestId("export-resolution-1440x1080");
  await expect(up).toBeVisible();
  await expect(up).toHaveText("1080p");
  await up.click();
  await page.getByTestId("export-go").click();
  await expect(page.getByTestId("export-done")).toBeVisible({ timeout: 90_000 });
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-save").click()]);
  const b64 = (await import("node:fs")).readFileSync((await download.path())!).toString("base64");
  const mime = download.suggestedFilename().endsWith(".mp4") ? "video/mp4" : "video/webm";
  const size = await page.evaluate(async ([b, m]) => {
    const v = document.createElement("video");
    v.muted = true;
    v.src = URL.createObjectURL(new Blob([Uint8Array.from(atob(b!), (c) => c.charCodeAt(0))], { type: m }));
    await new Promise<void>((ok, bad) => { v.onloadedmetadata = () => ok(); v.onerror = () => bad(new Error("the file does not play")); });
    return [v.videoWidth, v.videoHeight];
  }, [b64, mime]);
  expect(size).toEqual([1440, 1080]);
});
});
