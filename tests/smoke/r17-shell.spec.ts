import { expect, test, type Browser, type Page } from "@playwright/test";
import { resolve } from "node:path";

/**
 * UX round 17, lane L1 (shell and layout stability): nothing in the editor shell jumps, gets cut off or covers the work, at phone, tablet and
 * desktop (docs/m2.1/ux-r17-ledger.md, M2.1-UX-1 to UX-7). Each test measures the exact quality its item names.
 */
const dir = resolve("crates/media/tests/fixtures");
const video = resolve(dir, "h264_aac.mp4");
const FIVE = ["h264_aac.mp4", "vp9_opus.webm", "rotated90.mp4", "tone.mp3", "still_red.png"].map((f) => resolve(dir, f));

type Box = { x: number; y: number; width: number; height: number };
const box = async (page: Page, sel: string): Promise<Box> => (await page.locator(sel).first().boundingBox())!;
const meets = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

async function ready(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
}
async function withClip(page: Page, files: string | string[] = video) {
  await ready(page);
  await page.getByTestId("media-input").setInputFiles(files);
  await expect(page.locator("#tl-summary")).toContainText(/\d+ clips?/, { timeout: 30_000 });
  await expect(page.getByTestId("bin-item")).toHaveCount(Array.isArray(files) ? files.length : 1, { timeout: 30_000 });
  await page.waitForTimeout(800); // thumbnails and the first frame settle
}
/** A page with its own viewport and touch (the tablet and landscape shapes are not projects of their own). */
async function shaped(browser: Browser, width: number, height: number, mobile = false): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: mobile, baseURL: test.info().project.use.baseURL });
  return ctx.newPage();
}
type ProxyItem = { id: string; state: string; progress: number; reason: string; mode: string; source: string };
const setProxy = (page: Page, items: ProxyItem[] | null) =>
  page.evaluate((it) => (window as unknown as { __overcutPreview: { proxyStatus(s: unknown): void } }).__overcutPreview.proxyStatus(it ? { items: it, bytes: 0, capBytes: 1 } : null), items);
const item = (state: string, source: string, progress = 0.4): ProxyItem => ({ id: "r17", state, progress, reason: "resolution", mode: "auto", source });

test("UX-1: Play, Pause, a lighter copy in progress and one in use never move the timeline top or the Play button; the shape chip stays put", async ({ page }) => {
  await withClip(page);
  // EP-12: a phone's player row has no shape chip (Canvas is on the tool strip); its right-hand Redo must stay put the same way.
  const chip = (await page.getByTestId("canvas-open").isVisible()) ? "[data-testid=canvas-open]" : "[data-testid=pb-redo-btn]";
  const where = async () => ({ tl: (await box(page, ".workspace .timeline")).y, play: (await box(page, ".transport .play")).x, ratio: await box(page, chip) });
  const stage = await box(page, ".stage");
  const base = await where();
  const same = async (what: string) => {
    const now = await where();
    expect(Math.abs(now.tl - base.tl), `${what}: timeline top`).toBeLessThanOrEqual(0.5);
    expect(Math.abs(now.play - base.play), `${what}: Play x`).toBeLessThanOrEqual(0.5);
    expect(Math.abs(now.ratio.x - base.ratio.x), `${what}: shape chip x`).toBeLessThanOrEqual(0.5);
    expect(now.ratio.x + now.ratio.width, `${what}: shape chip inside the preview`).toBeLessThanOrEqual(stage.x + stage.width + 0.5);
  };
  await page.locator(".transport .play").click();
  await expect(page.locator(".transport .play")).toHaveAttribute("aria-label", /Pause/);
  await same("playing");
  await page.locator(".transport .play").click();
  await expect(page.locator(".transport .play")).toHaveAttribute("aria-label", /Play/);
  await same("paused");
  await setProxy(page, [item("building", "original")]);
  await expect(page.getByTestId("proxy-hint")).toBeVisible();
  await same("lighter copy 40%");
  await setProxy(page, [item("ready", "proxy", 1)]);
  await expect(page.getByTestId("quality-full")).toHaveCount(0); // full UX pass: "Full-quality stills" is an app-menu switch, not a player-bar chip
  await same("lighter copy in use");
  await setProxy(page, null);
  await same("status gone");
});

test("UX-2: adding lanes up to five does not resize the preview at 1440 x 900 (lanes scroll inside the timeline)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "desktop size");
  await page.setViewportSize({ width: 1440, height: 900 });
  await withClip(page);
  const h0 = (await box(page, ".stage")).height;
  const tl0 = (await box(page, ".workspace .timeline")).height;
  const canvas = page.getByTestId("timeline-canvas");
  await canvas.focus();
  await page.keyboard.press("Enter"); // the clip at the playhead (and its linked sound)
  let tracks = 2;
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press("Alt+ArrowUp"); // a new video lane above, as dragging above the top lane does
    await expect.poll(async () => Number(/(\d+) tracks/.exec((await page.locator("#tl-summary").textContent()) ?? "")?.[1] ?? 0)).toBeGreaterThan(tracks);
    tracks = Number(/(\d+) tracks/.exec((await page.locator("#tl-summary").textContent()) ?? "")?.[1] ?? 0);
    expect(Math.abs((await box(page, ".stage")).height - h0), `${tracks} lanes: preview height`).toBeLessThanOrEqual(0.5);
    expect(Math.abs((await box(page, ".workspace .timeline")).height - tl0), `${tracks} lanes: timeline height`).toBeLessThanOrEqual(0.5);
  }
  expect(tracks).toBeGreaterThanOrEqual(5);
});

for (const [w, h] of [[1024, 768], [768, 1024]] as const) {
  test(`UX-3: tablet ${w}x${h}: two whole media cards show and no empty band over 24 px sits under the last lane`, async ({ browser }, info) => {
    test.skip(info.project.name !== "desktop", "one run is enough: its own tablet viewport");
    const page = await shaped(browser, w, h);
    await withClip(page, FIVE);
    const wholeCards = async () => {
      const lib = await box(page, ".library");
      const cards = await page.getByTestId("bin-item").evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { y: r.y, b: r.bottom, x: r.x, r: r.right }; }));
      return cards.filter((c) => c.y >= lib.y - 0.5 && c.b <= lib.y + lib.height + 0.5 && c.x >= lib.x - 0.5 && c.r <= lib.x + lib.width + 0.5).length;
    };
    await expect.poll(wholeCards, { message: "whole cards in the Media panel", timeout: 5_000 }).toBeGreaterThanOrEqual(2);
    const band = async () => {
      const tracks = Number(/(\d+) tracks/.exec((await page.locator("#tl-summary").textContent()) ?? "")?.[1] ?? 0);
      const tl = await box(page, ".workspace .timeline"), cv = await box(page, "[data-testid=timeline-canvas]");
      const lanesEnd = cv.y + 30 + Math.min(tracks, Math.floor((cv.height - 30) / 60)) * 60; // ruler 30, lanes 60 (timeline/draw.ts)
      // M2.1-UX-38 (changed): a touch tablet reserves the overview strip's row at the timeline's foot as the notice row; the band is what is left
      // between the last lane and that row.
      const row = await page.locator(".workspace[data-notice-row] .tl-overview").boundingBox();
      return (row ? row.y : tl.y + tl.height) - lanesEnd;
    };
    await expect.poll(band, { message: "empty band under the last lane", timeout: 5_000 }).toBeLessThanOrEqual(24);
    await page.context().close();
  });
}

test("UX-4: the Projects back link is at least 44 x 44 on touch (tablet, landscape phone)", async ({ browser }, info) => {
  test.skip(info.project.name !== "desktop", "own touch viewports");
  for (const [w, h, mobile] of [[1024, 768, false], [768, 1024, false], [844, 390, true]] as const) {
    const page = await shaped(browser, w, h, mobile);
    await ready(page);
    const b = await box(page, "[data-testid=topbar-projects]");
    expect(b.height, `${w}x${h} height`).toBeGreaterThanOrEqual(44);
    expect(b.width, `${w}x${h} width`).toBeGreaterThanOrEqual(44);
    await page.context().close();
  }
});

async function toastClear(page: Page, label: string) {
  // A second video while the timeline has one goes to the bin only: the toast offers to add it (the import result note).
  await page.getByTestId("media-input").setInputFiles(resolve(dir, "vp9_opus.webm"));
  const toast = page.getByTestId("toast");
  await expect(toast).toContainText(/\S/, { timeout: 20_000 });
  await page.waitForTimeout(350); // the toast's slide-in
  const t = await box(page, "[data-testid=toast]");
  const pic = await box(page, ".stage .canvas");
  const transport = await box(page, ".transport");
  const cv = await box(page, "[data-testid=timeline-canvas]");
  // The lanes themselves (60 px each below the ruler). The empty space under the last lane is not a lane: a notice may use it (M2.1-UX-30).
  const tracks = Number(/(\d+) tracks?/.exec((await page.locator("#tl-summary").textContent()) ?? "")?.[1] ?? 0);
  const lanes = { x: cv.x, y: cv.y + 30, width: cv.width, height: Math.min(cv.height - 30, tracks * 60) };
  const vw = page.viewportSize()!.width;
  // M5 BL-2 (stale since): on a phone the notice sits on the picture's foot, never on the timeline; elsewhere the picture stays clear.
  if (label.startsWith("phone")) expect(meets(t, cv), `${label}: toast over the timeline`).toBe(false);
  else expect(meets(t, pic), `${label}: toast over the picture`).toBe(false);
  expect(meets(t, transport), `${label}: toast over the transport`).toBe(false);
  expect(meets(t, lanes), `${label}: toast over a lane`).toBe(false);
  expect(t.x).toBeGreaterThanOrEqual(0);
  expect(t.x + t.width).toBeLessThanOrEqual(vw);
}

test("UX-5: a toast never covers the picture, the transport or a lane (phone, tablet, desktop)", async ({ page, browser }, info) => {
  await withClip(page);
  await toastClear(page, info.project.name);
  if (info.project.name !== "desktop") return;
  const tablet = await shaped(browser, 1024, 768);
  await withClip(tablet);
  await toastClear(tablet, "tablet");
  await tablet.context().close();
});

test("UX-5: a reload after the work was saved says nothing about recovering unsaved changes", async ({ page }) => {
  await withClip(page);
  await page.waitForTimeout(1500); // the import's edits reach durable storage ("Saved on this device")
  await page.reload();
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 }); // the work is there
  await page.waitForTimeout(1500);
  await expect(page.getByTestId("recovery-note")).toHaveCount(0);
});

test("UX-6: toolbar tooltips stay inside the window and never cover the ruler or the top lane", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "hover tooltips need a mouse");
  for (const width of [1280, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await withClip(page);
    const bar = await box(page, ".tl-bar");
    const buttons = page.locator(".tl-bar .tb:visible");
    const n = await buttons.count();
    for (const i of [n - 1, 0, Math.floor(n / 2)]) {
      await buttons.nth(i).hover();
      const tip = buttons.nth(i).locator(".tb-tip");
      await expect(tip).toBeVisible();
      const t = (await tip.boundingBox())!;
      expect(t.x, `${width}: tip ${i} left edge`).toBeGreaterThanOrEqual(0);
      expect(t.x + t.width, `${width}: tip ${i} right edge`).toBeLessThanOrEqual(width);
      expect(t.y + t.height, `${width}: tip ${i} above the ruler`).toBeLessThanOrEqual(bar.y + bar.height);
      await page.mouse.move(0, 0);
    }
  }
});

test("UX-7: the system Back in the editor returns to Projects, never leaves the app", async ({ page }) => {
  await ready(page);
  // The start screen opened the first project: the editor is now a history entry of its own (layout/backStack.ts)
  await expect.poll(() => page.evaluate(() => (history.state as { overcutLayer?: number } | null)?.overcutLayer ?? 0), { timeout: 20_000 }).toBeGreaterThan(0);
  await page.getByTestId("topbar-projects").click();
  await expect(page.getByTestId("projects-home")).toBeVisible();
  await page.getByTestId("project-open").first().click();
  await expect(page.getByTestId("topbar-projects")).toBeVisible({ timeout: 20_000 });
  await page.goBack();
  await expect(page.getByTestId("projects-home")).toBeVisible({ timeout: 20_000 });
  expect(new URL(page.url()).origin).toBe(new URL(test.info().project.use.baseURL!).origin);
});
