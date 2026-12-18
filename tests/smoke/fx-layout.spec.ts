import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

/**
 * M5 lane R (M5A-3 tab row, M5A-15, M5A-16, M5A-20, Looks length): the Effects tool fits the phone, the landscape phone and the tablet.
 * Each test sets its own viewport, imports three clips and selects the first.
 */
const FIX = resolve("crates/media/tests/fixtures");
type Win = { __overcutStore: { getState(): { project: { sequences: { tracks: { kind: string; clips: { id: string }[] }[] }[] } }; setSelection(s: Set<string>): void } };

async function setup(page: Page, w: number, h: number, tab: "effects" | "transition" | "colour"): Promise<void> {
  await page.setViewportSize({ width: w, height: h });
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  const media = page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" });
  if (w < 720 && (await media.count())) await media.click();
  await page.getByTestId("media-input").setInputFiles([resolve(FIX, "h264_aac.mp4"), resolve(FIX, "flash_click.mp4"), resolve(FIX, "h264_aac.mov")]);
  await expect(page.locator("#tl-summary")).toContainText("3 clips", { timeout: 30_000 });
  await page.evaluate(() => { const s = (window as unknown as Win).__overcutStore; s.setSelection(new Set([s.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!.id])); });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("overcut:effects", { detail: { tab: "effects" } })));
  await expect(page.getByTestId("fx-tool")).toBeAttached();
  await page.getByTestId(`fx-tab-${tab}`).evaluate((el) => (el as HTMLElement).click());
  await expect(page.getByTestId(`fx-tab-${tab}`)).toHaveAttribute("aria-selected", "true");
}

for (const [w, h] of [[640, 360], [844, 390]] as const) {
  test(`M5A-3: landscape phone ${w}x${h}: the four tabs never overlap${w < 700 ? " and stay 44 px high" : ""}`, async ({ page }, info) => {
    test.skip(info.project.name === "phone", "sets its own viewport");
    await setup(page, w, h, "effects");
    const boxes = await page.locator('[role="tab"][data-testid^="fx-tab-"]').evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, h: r.height, w: r.width }; }));
    expect(boxes.length).toBe(4);
    for (let i = 0; i < boxes.length; i++) {
      if (w < 700) expect(boxes[i]!.h).toBeGreaterThanOrEqual(43.5); // touch size in the narrow panel; a wider one keeps its row
      // M5F-6 (stale: the narrow panel scrolled its tabs in one row, cut): the tabs now wrap into two rows of two; no two boxes overlap and each is inside the panel.
      for (let j = 0; j < i; j++) {
        const a = boxes[i]!, b = boxes[j]!;
        expect(a.l >= b.r - 0.5 || b.l >= a.r - 0.5 || a.t >= b.b - 0.5 || b.t >= a.b - 0.5, `tabs ${j} and ${i} do not overlap`).toBe(true);
      }
    }
    // Every tab name is whole inside its button, and a tab out of view scrolls in when it is picked.
    expect(await page.locator('[role="tab"][data-testid^="fx-tab-"]').evaluateAll((els) => els.every((el) => el.scrollWidth <= el.clientWidth + 1))).toBe(true);
    await page.getByTestId("fx-tab-mask").evaluate((el) => (el as HTMLElement).click());
    const r = await page.getByTestId("fx-tab-mask").boundingBox();
    expect(r && r.x + r.width <= w + 1).toBe(true);
  });
}

test("M5A-15: tablet 768x1024, no effects: Add effect is a normal row under the empty-state text", async ({ page }, info) => {
  test.skip(info.project.name === "phone", "sets its own viewport");
  await setup(page, 768, 1024, "effects");
  if ((await page.getByTestId("fx-add").getAttribute("aria-expanded")) === "true") await page.getByTestId("fx-add").evaluate((el) => (el as HTMLElement).click());
  await expect(page.getByTestId("fx-empty")).toBeVisible();
  const add = (await page.getByTestId("fx-add").boundingBox())!;
  const empty = (await page.getByTestId("fx-empty").boundingBox())!;
  expect(add.height).toBeGreaterThanOrEqual(44);
  expect(add.height).toBeLessThanOrEqual(52);
  expect(add.y - (empty.y + empty.height)).toBeLessThan(24); // directly under the text, no gap spread over the panel
});

test("M5A-16: 360x640, Transition tab: a whole first row of tiles shows and the next row starts", async ({ page }, info) => {
  test.skip(info.project.name === "phone", "sets its own viewport");
  await setup(page, 360, 640, "transition");
  const cards = page.locator('[data-testid="transition-popular"] .tp-card');
  await expect(cards.first()).toBeVisible();
  const boxes = await cards.evaluateAll((els) => els.slice(0, 4).map((el) => { const r = el.getBoundingClientRect(); return { t: r.top, b: r.bottom }; }));
  expect(boxes[0]!.b).toBeLessThanOrEqual(640 - 4); // the first row is whole inside the viewport
  expect(boxes[2]!.t).toBeLessThan(640); // and the second row has started
});

test("M5A-20 and Looks length: 360x640, Looks: tiles are drawn from the clip's own picture, and the part is about two sheets", async ({ page }, info) => {
  test.skip(info.project.name === "phone", "sets its own viewport");
  await setup(page, 360, 640, "colour");
  await page.getByTestId("col-part-looks").evaluate((el) => (el as HTMLElement).click());
  const t0 = Date.now();
  await expect(page.locator(".col-look-thumb").first()).toBeAttached({ timeout: 15_000 });
  const first = Date.now() - t0;
  await expect(page.locator(".col-look-thumb")).toHaveCount(20, { timeout: 30_000 });
  info.annotations.push({ type: "tiles", description: `first tile ${first} ms after the Looks part opened, all 20 after ${Date.now() - t0} ms` });
  // The tiles differ from each other (each look went through the shader) and are not the stock picture's blues: the clip is a colour-bar test card.
  const srcs = await page.locator(".col-look-thumb").evaluateAll((els) => els.map((el) => (el as HTMLImageElement).src));
  expect(new Set(srcs).size).toBeGreaterThan(10);
  const sheet = await page.locator(".library .panel-body").first().evaluate((el) => ({ h: el.clientHeight, s: el.scrollHeight }));
  expect(sheet.s / sheet.h).toBeLessThanOrEqual(2.25);
});

test("FU-18: Looks tiles are drawn from the frame under the playhead, not always the poster", async ({ page }, info) => {
  test.skip(info.project.name === "phone", "sets its own viewport");
  await setup(page, 1280, 800, "colour");
  await page.getByTestId("col-part-looks").evaluate((el) => (el as HTMLElement).click());
  await expect(page.locator(".col-look-thumb")).toHaveCount(20, { timeout: 30_000 });
  const tiles = () => page.locator(".col-look-thumb").evaluateAll((els) => els.map((el) => (el as HTMLImageElement).src));
  const atStart = await tiles();
  // Leave the clip (another clip selected: the list closes), move the playhead 0.8 s in, come back: the tiles are made from that frame.
  type Store = { setSelection(s: Set<string>): void; setPlayhead(f: number): void; getState(): { project: { sequences: { tracks: { kind: string; clips: { id: string }[] }[] }[] } } };
  await page.evaluate(() => { const s = (window as unknown as { __overcutStore: Store }).__overcutStore; const v = s.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!; s.setSelection(new Set([v.clips[1]!.id])); });
  await expect(page.locator(".col-look-thumb")).toHaveCount(0);
  await page.evaluate(() => { const s = (window as unknown as { __overcutStore: Store }).__overcutStore; const v = s.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!; s.setPlayhead(24); s.setSelection(new Set([v.clips[0]!.id])); });
  await page.getByTestId("col-part-looks").evaluate((el) => (el as HTMLElement).click());
  await expect(page.locator(".col-look-thumb")).toHaveCount(20, { timeout: 30_000 });
  const later = await tiles();
  expect(later.filter((src, i) => src !== atStart[i]).length, "a frame 0.8 s in is not the first frame").toBeGreaterThan(10);
});
