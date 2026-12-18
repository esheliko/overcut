import { expect, test, type Locator, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { reveal } from "./phone-tools"; // M5 B0-17: a phone sheet shows one part of a long tool at a time

/**
 * M3 T3-01 (`docs/features/text.md`): text templates and saved styles, desktop 1280x800 and phone 390x844. Add a title from a template (and on
 * desktop every template, so the engine takes each), recolour it, save its look as a style, add a plain title and apply the style to it; the
 * project holds the look on both, the style is in this device's storage, and the preview draws the lower third where the template puts it.
 * `TEXT_SHOTS=<dir>` saves the template picker.
 */
const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4");
const SHOTS = process.env.TEXT_SHOTS;
type TextClip = { text?: { text: string; colour?: number[]; background?: { colour: number[] } | null; motion?: unknown }; transform?: { position_y?: { value: number } } };
type Hook = { player: { seek(f: number): void }; stats(): Promise<{ scrubMs: number[] }>; shot(): Promise<{ width: number; height: number; data: Uint8ClampedArray }> };

const titles = (page: Page) => page.evaluate(async () => {
  const { session } = (window as unknown as { __overcut: { session: { editing: { project(): Promise<{ sequences: { tracks: { clips: TextClip[] }[] }[] }> } } } }).__overcut;
  return (await session.editing.project()).sequences[0]!.tracks.flatMap((t) => t.clips).filter((c) => c.text);
});

/** A screenshot for the PR: the phone at 360 x 640 (the test itself runs at 390 x 844), the desktop as it is. */
async function snap(page: Page, path: string, phone: boolean, show?: Locator): Promise<void> {
  if (phone) { await page.setViewportSize({ width: 360, height: 640 }); await page.waitForTimeout(600); }
  await show?.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await page.screenshot({ path });
  if (phone) { await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(300); }
}

async function open(page: Page): Promise<void> {
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await page.evaluate(() => localStorage.removeItem("overcut.textStyles"));
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  // A 640 x 360 canvas so the title is big enough to find (the clip is fitted inside).
  await page.evaluate(async () => {
    const { session } = (window as unknown as { __overcut: { session: { editing: { project(): Promise<{ sequences: { id: string }[] }> } } } }).__overcut;
    const store = (window as unknown as { __overcutStore: { apply(o: unknown[]): Promise<unknown> } }).__overcutStore;
    const seq = (await session.editing.project()).sequences[0]!;
    await store.apply([{ op: "set_canvas", sequence: seq.id, frame_rate: { num: 30, den: 1 }, resolution: { width: 640, height: 360 }, size_fixed: true, rate_fixed: false }]);
  });
}

async function textTool(page: Page, phone: boolean): Promise<void> {
  if (phone) {
    // EP-12: an open sheet lies over the strip (CapCut's model): close it first. With a clip selected the strip shows the clip's tools: back to the tools.
    const close = page.getByRole("button", { name: "Close panel" });
    if (await close.isVisible()) { await close.click(); await expect(page.locator('.library[data-open="true"][data-detent]')).toHaveCount(0); }
    if (!(await page.getByTestId("strip-text").isVisible())) await page.locator(".tool-back").click();
    await page.getByTestId("strip-text").click();
  } else await page.getByRole("navigation", { name: /tools/i }).getByRole("button", { name: "Text" }).click();
  await expect(page.getByTestId("text-templates")).toBeVisible();
}

/** Red pixels in the bottom 40% and the top 40% of the preview at frame 20. */
async function redWhere(page: Page): Promise<{ low: number; high: number }> {
  return page.evaluate(async () => {
    const h = (window as unknown as { __overcutPreview: Hook }).__overcutPreview;
    const n = (await h.stats()).scrubMs.length;
    h.player.seek(20);
    const until = performance.now() + 15_000;
    while ((await h.stats()).scrubMs.length <= n && performance.now() < until) await new Promise((r) => setTimeout(r, 25));
    const s = await h.shot();
    let low = 0, high = 0;
    for (let y = 0; y < s.height; y++) for (let x = 0; x < s.width; x++) {
      const i = (y * s.width + x) * 4;
      if (s.data[i]! > 180 && s.data[i + 1]! < 70 && s.data[i + 2]! < 70) { if (y > s.height * 0.6) low++; else if (y < s.height * 0.4) high++; }
    }
    return { low, high };
  });
}

test("templates and saved styles: add a lower third, save its look, apply it to another title", async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const phone = info.project.name === "phone";
  await open(page);
  await textTool(page, phone);

  // Desktop: every template is a title the engine takes.
  if (!phone) {
    for (const id of ["big_title", "caption", "quote", "call_to_action", "countdown", "end_card", "label"]) {
      await page.getByTestId(`text-template-${id}`).click();
      await textTool(page, phone);
    }
    await expect.poll(async () => (await titles(page)).length).toBe(7);
    await page.evaluate(async () => {
      const { session } = (window as unknown as { __overcut: { session: { editing: { project(): Promise<{ sequences: { tracks: { clips: { id: string; text?: unknown }[] }[] }[] }> } } } }).__overcut;
      const store = (window as unknown as { __overcutStore: { apply(o: unknown[]): Promise<unknown> } }).__overcutStore;
      const ids = (await session.editing.project()).sequences[0]!.tracks.flatMap((t) => t.clips).filter((c) => c.text).map((c) => c.id);
      await store.apply(ids.map((clip) => ({ op: "delete", clip })));
    });
    await expect.poll(async () => (await titles(page)).length).toBe(0);
    await textTool(page, phone);
  }

  // The picture without a title (the test pattern has a red bar): the lower third's red is counted on top of it.
  const base = await redWhere(page);
  await page.evaluate(() => (window as unknown as { __overcutPreview: Hook }).__overcutPreview.player.seek(0)); // the title starts at the playhead
  await page.getByTestId("text-template-lower_third").click();
  await expect.poll(async () => (await titles(page)).length).toBe(1);
  const lower = (await titles(page))[0]!;
  expect(lower.text!.background).toBeTruthy();
  expect(lower.text!.motion).toBeTruthy();
  expect(lower.transform?.position_y?.value).toBeCloseTo(0.3);
  await reveal(page.getByTestId("text-colour")); // M5 B0-17: open its part of the phone sheet
  await page.getByTestId("text-colour").fill("#ff0000");
  await expect.poll(async () => (await titles(page))[0]!.text!.colour?.slice(0, 3)).toEqual([255, 0, 0]);

  // The lower third sits low on the canvas (after its slide-in: frame 20 of 30 fps).
  await expect.poll(async () => (await redWhere(page)).low - base.low, { timeout: 20_000 }).toBeGreaterThan(150);
  const where = await redWhere(page);
  expect(Math.abs(where.high - base.high) * 10).toBeLessThan(where.low - base.low);

  // Save its look.
  await reveal(page.getByTestId("text-section").getByTestId("text-style-name")); // M5 B0-17: open its part of the phone sheet
  await page.getByTestId("text-section").getByTestId("text-style-name").fill("Red lower");
  await page.getByTestId("text-section").getByTestId("text-style-save").click();
  await expect(page.getByTestId("text-section").getByTestId("text-style")).toHaveCount(1);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("overcut.textStyles") ?? "[]") as { name: string; look: { text?: string } }[]);
  expect(stored.map((s) => s.name)).toEqual(["Red lower"]);
  expect(stored[0]!.look.text).toBeUndefined();

  // A plain title, then apply the saved style to it (one undo step).
  await textTool(page, phone);
  await page.getByTestId("text-add").click();
  await expect.poll(async () => (await titles(page)).length).toBe(2);
  await reveal(page.getByTestId("text-section").getByTestId("text-style-name")); // M5 B0-17: open its part of the phone sheet
  await page.getByTestId("text-section").getByRole("button", { name: "Apply style Red lower to the selected titles" }).click();
  await expect.poll(async () => (await titles(page)).map((c) => `${c.text!.colour?.slice(0, 3).join(",")}|${!!c.text!.background}`)).toEqual(["255,0,0|true", "255,0,0|true"]);
  const plain = (await titles(page)).find((c) => c.text!.text !== lower.text!.text)!;
  expect(plain.text!.text).toBe("Your text");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await titles(page)).filter((c) => !!c.text!.background).length).toBe(1);

  // Rename and delete.
  await page.getByTestId("text-section").getByTestId("text-style-rename").click();
  await page.getByTestId("text-section").getByTestId("text-style-rename-name").fill("Lower red");
  await page.getByTestId("text-section").getByTestId("text-style-rename-ok").click();
  await expect(page.getByTestId("text-section").getByRole("button", { name: "Apply style Lower red to the selected titles" })).toBeVisible();
  await page.getByTestId("text-section").getByTestId("text-style-delete").click();
  await expect(page.getByTestId("text-section").getByTestId("text-style")).toHaveCount(0);
  expect(errors).toEqual([]);
  if (SHOTS) { await textTool(page, phone); await snap(page, `${SHOTS}/text-templates-${info.project.name}.png`, phone, page.locator("#text-templates-label")); }
});
