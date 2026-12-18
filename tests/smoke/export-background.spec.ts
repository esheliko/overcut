import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

/**
 * M5 lane B (MB-06, EX-08 on phones, MB-10):
 *  1. The page goes to the background while an export runs (visibilitychange, as a phone does when the person switches apps) and comes back: the export
 *     is not restarted, the dialog says in one plain line that it was paused in the background and is continuing, and the file is finished.
 *  2. On Android, Share is the first and main button of the done card, Save second.
 *  3. Drag a finished export, and a bin item, out of the window: both put a `DownloadURL` on the drag (Chromium writes the file where it is dropped).
 * BG_SHOTS=<folder> saves the paused line and the done sheet at 360x640 and 1280x800.
 */
const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4"); // 160x120, 30 fps, 1 s
const TICKS = 705_600_000;
const SHOTS = process.env.BG_SHOTS;
const ANDROID = "Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36";

type Hooks = { __overcut: { engine: { editing: { project(): Promise<unknown> } } }; __overcutStore: { apply(o: unknown[]): Promise<unknown> } };

async function boot(page: Page, copies: number) {
  await page.addInitScript(() => {
    delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker;
    try { localStorage.removeItem("overcut.export.image"); localStorage.removeItem("overcut.export.kind"); } catch { /* fresh profile */ }
  });
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  if (copies < 2) return;
  await page.evaluate(async ({ TICKS, copies }) => {
    const w = window as unknown as Hooks;
    type P = { media: { id: string }[]; sequences: { id: string; tracks: { id: string; kind: string }[] }[] };
    const p = (await w.__overcut.engine.editing.project()) as P;
    const seq = p.sequences[0]!;
    const v1 = seq.tracks.find((t) => t.kind === "video")!;
    const id = (n: number) => n.toString(16).padStart(32, "0");
    const ops: unknown[] = [{ op: "set_canvas", sequence: seq.id, frame_rate: { num: 30, den: 1 }, resolution: { width: 640, height: 360 }, size_fixed: true, rate_fixed: false }];
    for (let k = 1; k < copies; k++) ops.push({ op: "insert_clip", track: v1.id, clip: { id: id(0x9000 + k), media: p.media[0]!.id, start: k * TICKS, source_in: 0, duration: TICKS } });
    await w.__overcutStore.apply(ops);
  }, { TICKS, copies });
  await expect(page.locator("#tl-summary")).toContainText(`${copies} clips`);
}

const setVisibility = (page: Page, state: "hidden" | "visible") => page.evaluate((s) => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => s });
  document.dispatchEvent(new Event("visibilitychange"));
}, state);

async function shoot(page: Page, name: string) {
  if (!SHOTS) return;
  const phone = (page.viewportSize()?.width ?? 0) < 720;
  if (phone) await page.setViewportSize({ width: 360, height: 640 });
  await page.getByTestId("export-dialog").screenshot({ path: `${SHOTS}/${name}-${phone ? "phone-360x640" : "desktop-1280x800"}.png` });
  if (phone) await page.setViewportSize({ width: 390, height: 844 });
}

test("background mid-export: one plain line, no restart, the file still finishes", async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await boot(page, 9);
  const dialog = page.getByTestId("export-dialog");
  await page.getByTestId("export-open").click();
  await page.getByTestId("export-go").click();
  await expect(dialog).toHaveAttribute("data-phase", "running", { timeout: 30_000 });
  await expect(page.getByTestId("export-awake")).not.toContainText("paused in the background");
  await page.evaluate(() => {
    const seen: number[] = ((window as unknown as { __bar: number[] }).__bar = []);
    new MutationObserver(() => {
      const v = document.querySelector('[data-testid="export-progress"]')?.getAttribute("aria-valuenow");
      if (v != null) seen.push(Number(v));
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-valuenow"] });
  });
  await setVisibility(page, "hidden");
  await page.waitForTimeout(400);
  await setVisibility(page, "visible");
  await expect(page.getByTestId("export-awake")).toHaveText("Export paused while OverCut was in the background, continuing.");
  await expect(page.getByTestId("export-notify-ask")).toBeVisible(); // the opt-in is a button, never a prompt on load
  // M5A-8: it sits in the action row above the footer buttons: nothing covers it, and it is a full touch target.
  const askBox = (await page.getByTestId("export-notify-ask").boundingBox())!;
  expect(askBox.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-testid="export-notify-ask"]') !== null, { x: askBox.x + askBox.width / 2, y: askBox.y + askBox.height / 2 })).toBe(true);
  const cancelBox = (await page.getByTestId("export-cancel").boundingBox())!;
  expect(askBox.y + askBox.height, "above the Cancel row").toBeLessThanOrEqual(cancelBox.y + 1);
  await shoot(page, "paused-line");
  // M5 lane AK sweep: a tap on the opt-in is answered either way (it used to vanish without a word).
  await page.getByTestId("export-notify-ask").click();
  await expect(page.getByTestId("export-notify-state")).toContainText(/We will tell you when it is finished|Notifications are blocked for this site/);
  await expect(dialog).toHaveAttribute("data-phase", "done", { timeout: 180_000 });
  const bar = await page.evaluate(() => (window as unknown as { __bar: number[] }).__bar);
  for (let i = 1; i < bar.length; i++) expect(bar[i]!, "the bar never goes back").toBeGreaterThanOrEqual(bar[i - 1]!);
  expect(errors).toEqual([]);
});

test.describe("Android", () => {
  test.use({ userAgent: ANDROID });
  // M5P-3: Chrome for Android refuses `new Notification()`; the finished-export notice must go through the service worker registration.
  test("Tell me when it's done: the notice is shown through the service worker, not the Notification constructor", async ({ page }, info) => {
    test.skip(info.project.name !== "phone", "a phone");
    test.setTimeout(180_000);
    await page.addInitScript(() => {
      const w = window as unknown as Record<string, unknown>;
      w.__noticeLog = [];
      class Refusing { static permission = "granted"; static requestPermission = async () => "granted"; constructor() { (w.__noticeLog as string[]).push("ctor"); throw new TypeError("Illegal constructor. Use ServiceWorkerRegistration.showNotification() instead."); } }
      Object.defineProperty(window, "Notification", { configurable: true, value: Refusing });
      const reg = { showNotification: async (t: string) => { (w.__noticeLog as string[]).push("worker:" + t); } };
      Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { getRegistration: async () => reg, register: () => new Promise(() => undefined), ready: new Promise(() => undefined), addEventListener() {}, controller: null } });
      try { localStorage.setItem("overcut.export.notify", "1"); } catch { /* fresh profile */ }
    });
    await boot(page, 9);
    await page.getByTestId("export-open").click();
    await page.getByTestId("export-go").click();
    await expect(page.getByTestId("export-dialog")).toHaveAttribute("data-phase", "running", { timeout: 30_000 });
    await setVisibility(page, "hidden");
    await expect(page.getByTestId("export-dialog")).toHaveAttribute("data-phase", "done", { timeout: 180_000 });
    const log = await page.evaluate(() => (window as unknown as { __noticeLog: string[] }).__noticeLog);
    expect(log).toEqual(["worker:Export finished"]);
  });

  test("done card: Share first, then Save", async ({ page }, info) => {
    test.skip(info.project.name !== "phone", "a phone");
    test.setTimeout(120_000);
    const { stubShare } = await import("./share-stubs");
    await stubShare(page);
    await boot(page, 1);
    await page.getByTestId("export-open").click();
    await expect(page.getByTestId("export-go")).toBeEnabled({ timeout: 20_000 });
    await page.getByTestId("export-go").click();
    await expect(page.getByTestId("export-done")).toBeVisible({ timeout: 90_000 });
    const order = await page.locator(".export-done-footer .export-actions").first().locator("button").evaluateAll((b) => b.map((x) => x.getAttribute("data-testid")));
    expect(order).toEqual(["export-share", "export-save"]);
    await expect(page.getByTestId("export-share")).toHaveClass(/primary/);
    await shoot(page, "done-sheet");
  });
});

test("drag out: a finished export and a bin item carry a DownloadURL", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "dragging to the desktop is a desktop gesture");
  test.setTimeout(120_000);
  await boot(page, 1);
  const grab = async (testid: string) => {
    const dt = await page.evaluateHandle(() => new DataTransfer());
    await page.getByTestId(testid).first().dispatchEvent("dragstart", { dataTransfer: dt });
    return dt.evaluate((d) => d.getData("DownloadURL"));
  };
  await page.getByTestId("bin-item").first().hover(); // the card fetches its file when the pointer arrives
  await page.waitForTimeout(300);
  expect(await grab("bin-item")).toMatch(/^video\/mp4:.+\.mp4:blob:/);
  await page.getByTestId("export-open").click();
  await expect(page.getByTestId("export-go")).toBeEnabled({ timeout: 20_000 });
  await page.getByTestId("export-go").click();
  await expect(page.getByTestId("export-done")).toBeVisible({ timeout: 90_000 });
  expect(await grab("export-dragout")).toMatch(/^video\/(webm|mp4):.+\.(webm|mp4):blob:/);
  await shoot(page, "done-sheet");
});
