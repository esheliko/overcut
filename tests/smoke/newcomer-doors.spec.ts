import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

/**
 * M5 lane N, newcomer doors and plain words (docs/features/editor-layouts.md "M5 lane N", audit docs/m5/journeys-mid.md):
 * - M5A-1: a selected clip's phone strip has Length; its bar makes the clip shorter or longer in seconds (minus, plus, typed), both ends on screen.
 * - M5A-29: with nothing selected the phone strip is six tools and More, every label whole, no sideways scroll from 360 px.
 * - M5A-10: two splits in a row say "the part between your last two splits is selected" in plain words (no timecode).
 * - M5A-14: Add music closes the Audio sheet so the music track shows; the mixer names what each track holds.
 * - M5A-17: the AI model card offers one recommended "Download (152 MB, once)"; the other model waits under More choices. No network is used.
 * - M5A-25: a letter key that edits outside a field says what it did, with Undo; the key keeps its meaning.
 * Needs a build with the engine.
 */
const CLIP = resolve("crates/media/tests/fixtures/flash_click.mp4"); // 3 s, picture and sound
const TONE = resolve("crates/media/tests/fixtures/tone.mp3");
const phone = () => test.info().project.name === "phone";

type S = { getState(): { project: { sequences: { tracks: { kind: string; clips: { id: string; duration: number }[] }[] }[] }; selection: Set<string> }; setSelection(s: Set<string>): void };
const firstVideo = (page: Page) => page.evaluate(() => {
  const st = (window as unknown as { __overcutStore: S }).__overcutStore;
  const c = st.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!;
  return { id: c.id, seconds: Math.round((c.duration / 705_600_000) * 100) / 100 };
});
const select = (page: Page, id: string) => page.evaluate((id) => (window as unknown as { __overcutStore: S }).__overcutStore.setSelection(new Set([id])), id);

async function boot(page: Page, files: string[] = [CLIP]) {
  await page.addInitScript(() => { try { localStorage.setItem("overcut.hint.trim", "1"); } catch { /* fresh */ } });
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 20_000 });
  await page.getByTestId("preview-input").setInputFiles(files);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 30_000 });
  // The summary counts a picture and its linked sound as one clip; wait for both lanes in the project.
  await expect(page.locator("#tl-summary")).toContainText(files.length === 1 ? "1 clip," : `${files.length} clips`, { timeout: 30_000 });
  await expect.poll(() => page.evaluate(() => {
    const t = (window as unknown as { __overcutStore: S }).__overcutStore.getState().project.sequences[0]!.tracks;
    return ["video", "audio"].map((k) => t.filter((x) => x.kind === k).flatMap((x) => x.clips).length).join(",");
  }), { timeout: 30_000 }).toBe(`${files.length},${files.length}`);
}

test("M5A-1: Length on the phone strip makes the clip shorter and longer in seconds, both ends on screen", async ({ page }) => {
  test.skip(!phone(), "the phone strip");
  await page.setViewportSize({ width: 360, height: 640 });
  await boot(page);
  const clip = await firstVideo(page);
  expect(clip.seconds).toBe(3);
  await select(page, clip.id);
  await page.getByTestId("strip-length").click();
  const bar = page.getByTestId("length-bar");
  await expect(bar).toBeVisible();
  await expect(page.getByTestId("tool-strip")).toHaveAttribute("data-mode", "length");
  await expect(page.getByTestId("length-hint")).toHaveText("or drag the ends");
  await expect(page.getByTestId("timeline-canvas")).toHaveAttribute("data-cues", ""); // no end off screen: both ends can be dragged
  const input = page.getByTestId("length-input");
  await expect(input).toHaveValue("3");
  await page.getByTestId("length-shorter").click();
  await expect(input).toHaveValue("2.5");
  await expect.poll(async () => (await firstVideo(page)).seconds).toBe(2.5);
  await input.fill("1.5");
  await input.press("Enter");
  await expect(input).toHaveValue("1.5");
  await expect.poll(async () => (await firstVideo(page)).seconds).toBe(1.5);
  await page.getByTestId("length-longer").click();
  await expect.poll(async () => (await firstVideo(page)).seconds).toBe(2);
  for (const b of await bar.locator("button, input").all()) expect(Math.min(...Object.values((await b.boundingBox())!).slice(2))).toBeGreaterThanOrEqual(43.5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await page.getByTestId("length-done").click();
  await expect(page.getByTestId("tool-strip")).toHaveAttribute("data-mode", "clip");
  await expect(page.getByTestId("strip-length")).toBeFocused();
});

test("M5A-29: nothing selected, the phone strip is six tools and More with whole labels; Edit and Add as overlay are under More, Split is in the timeline's bar", async ({ page }) => {
  test.skip(!phone(), "the phone strip");
  for (const width of [360, 390]) {
    await page.setViewportSize({ width, height: 700 });
    if (width === 360) await boot(page);
    const strip = page.getByTestId("tool-strip");
    await expect(strip).toHaveAttribute("data-mode", "global");
    const ids = await strip.locator("button").evaluateAll((bs) => bs.map((b) => b.getAttribute("data-testid")));
    expect(ids).toEqual(["strip-media", "strip-audio", "strip-text", "strip-effects", "strip-captions", "strip-canvas", "strip-more"]);
    expect(await strip.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), `${width}: no sideways scroll`).toBe(true);
    // Every label is whole: its text is no wider than its button.
    const cut = await strip.locator("button > span").evaluateAll((ss) => ss.filter((s) => s.scrollWidth > (s.parentElement as HTMLElement).clientWidth + 1).map((s) => s.textContent));
    expect(cut, `${width}: no cut label`).toEqual([]);
  }
  await page.getByTestId("strip-more").click();
  const menu = page.getByTestId("strip-more-menu");
  await expect(menu).toHaveAccessibleName("More tools");
  for (const id of ["edit", "overlay"]) await expect(menu.getByTestId(`strip-${id}`)).toBeVisible();
  await page.keyboard.press("Escape");
  // Split at the playhead is one tap in the timeline's bar while nothing is selected, and gives way to the clip strip's own Split.
  const bar = page.getByTestId("tl-split");
  await expect(bar).toBeVisible();
  expect((await bar.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
  await expect(page.getByRole("button", { name: "Split at playhead" })).toHaveCount(1);
  await select(page, (await firstVideo(page)).id);
  await expect(bar).toBeHidden();
  await expect(page.getByTestId("strip-split")).toBeVisible();
});

test("M5A-10: a second split in a row says in plain words that the part between is selected", async ({ page }) => {
  await page.addInitScript(() => { try { localStorage.setItem("overcut.hint.trim", "1"); } catch { /* fresh */ } });
  await boot(page);
  const clip = await firstVideo(page);
  await select(page, clip.id);
  const split = (frame: number) => page.evaluate(async (f) => {
    (window as unknown as { __overcutStore: { setPlayhead(n: number): void } }).__overcutStore.setPlayhead(f);
    await new Promise((r) => setTimeout(r, 200));
    window.dispatchEvent(new CustomEvent("overcut:command", { detail: { c: "split" } }));
  }, frame);
  await split(30);
  await expect(page.locator("#tl-summary")).toContainText("2 clips"); // the picture with its sound, in two (a linked pair counts once)
  await split(60);
  const note = page.getByTestId("tl-split-between");
  await expect(note).toBeVisible();
  await expect(note).toContainText("Split again: the part between your last two splits is selected, so Delete removes it");
  await expect(note).not.toContainText(/\d\d:\d\d/);
  // Round 2 journey: once Delete ran, "...so Delete removes it" goes (it stayed over the picture after the piece was gone).
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("overcut:command", { detail: { c: "delete" } })));
  await expect(page.locator("#tl-summary")).toContainText("2 clips");
  await expect(note).toBeHidden();
});

test("M5A-14: Add music closes the Audio sheet so the music shows; the mixer says what each track holds", async ({ page }) => {
  test.skip(!phone(), "the phone sheet");
  await boot(page);
  await page.getByTestId("strip-audio").click();
  await expect(page.locator('.library[data-open="true"][data-tool="audio"]')).toBeVisible();
  await page.getByTestId("audio-input").setInputFiles(TONE);
  await expect(page.locator("#tl-summary")).toContainText("2 clips", { timeout: 30_000 }); // the video with its sound is one clip, the music another
  await expect(page.locator('.library[data-open="true"]')).toHaveCount(0);
  await page.getByTestId("strip-audio").click();
  await expect(page.getByTestId("mixer-holds-A1")).toHaveText(" · Video sound");
  await expect(page.getByTestId("mixer-holds-A2")).toHaveText(" · Music");
  await expect(page.getByTestId("mixer-mute-A1")).toHaveText("Mute");
});

test("M5A-17: AI models offers one recommended download; the other model waits under More choices", async ({ page, context, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  const out: string[] = [];
  context.on("request", (r) => { if (!r.url().startsWith(origin) && !r.url().startsWith("data:") && !r.url().startsWith("blob:")) out.push(r.url()); });
  if (phone()) await page.setViewportSize({ width: 360, height: 640 });
  await page.goto("/?e2e");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("overcut:open-models", { detail: null })));
  const dialog = page.getByTestId("models-dialog");
  await expect(dialog.getByTestId("model-recommended")).toHaveCount(1);
  await expect(dialog.getByTestId("model-download").first()).toHaveText(/^Download \(\d+\sMB, once\)$/);
  const more = dialog.getByTestId("models-more");
  await expect(more).toBeVisible();
  await expect(more.getByTestId("model-download")).toBeHidden(); // folded
  await more.locator("summary").click();
  await expect(more.getByTestId("model-download")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  expect(out).toEqual([]);
});

test("M5A-25: a letter key that edits outside a field says what it did, with Undo; T still means 2x", async ({ page }) => {
  test.skip(phone(), "a hardware keyboard");
  await boot(page);
  const clip = await firstVideo(page);
  await select(page, clip.id);
  await page.locator("body").press("t");
  const note = page.getByTestId("key-notice");
  await expect(note).toContainText("Speed: 2× (selected clip) · key T");
  await expect.poll(async () => (await firstVideo(page)).seconds).toBe(1.5);
  await page.getByTestId("key-notice-undo").click();
  await expect.poll(async () => (await firstVideo(page)).seconds).toBe(3);
  await page.locator("body").press("u");
  await expect(note).toContainText("Slide tool · key U");
  await page.locator("body").press("v"); // the plain arrow tool: quiet
  await page.waitForTimeout(400);
  await expect(note).toContainText("Slide tool");
});
