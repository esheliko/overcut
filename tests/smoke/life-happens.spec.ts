import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";

/**
 * M5 lane AM, "life happens" (`docs/features/persistence.md`, `voice-over.md`): real family use is interrupted, careless and long.
 *  1. The tab crashes (CDP Page.crash) while a voice-over records: the take was written to the device as it recorded, so the next open lands
 *     it on the timeline and says so.
 *  2. OverCut goes to the background (a call, another app) while recording: the take ends and is kept; while playing: playback pauses.
 *  3. A nearly full device: an import that has no room for its on-device copy says so at once (not only after a reload asks for the file).
 *  4. A seeded monkey: taps, drags, long-presses, keys and undo/redo storms. No page error, undo reaches the empty project, a reload reopens it.
 */
const FAKE_MIC = ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"];
test.use({ launchOptions: { ...(process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {}), args: ["--no-sandbox", ...FAKE_MIC] }, permissions: ["microphone"] });

const TICKS = 705_600_000;
const FIX = resolve("crates/media/tests/fixtures");
type Proj = { id: string; media: { id: string; name: string; uri: string }[]; sequences: { id: string; tracks: { id: string; kind: string; clips: { id: string; media: string; start: number; duration: number }[] }[] }[] };
type W = { __overcutStore: { getState(): { project: Proj | null; canUndo: boolean; undoSteps: unknown[] }; undo(): Promise<void>; apply(o: unknown): Promise<void> } };
const project = (page: Page): Promise<Proj> => page.evaluate(() => (window as unknown as W).__overcutStore.getState().project!);
const takes = async (page: Page) => {
  const p = await project(page);
  return p.media.filter((m) => /^Voice-over \d+\.wav$/.test(m.name)).map((m) => ({ m, clip: p.sequences[0]!.tracks.flatMap((t) => t.clips).find((c) => c.media === m.id) }));
};

async function open(page: Page) {
  page.on("dialog", (d) => void d.dismiss().catch(() => undefined));
  // Right after a renderer crash Chromium can hand the new tab to the dying process and abort its first navigation: one more try.
  await page.goto("/?e2e=bare", { timeout: 20_000 }).catch(() => page.goto("/?e2e=bare"));
  await page.waitForFunction(() => !!(window as unknown as W).__overcutStore?.getState().project, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
}
async function importClip(page: Page) {
  await page.getByTestId("preview-input").setInputFiles(resolve(FIX, "h264_aac.mp4"));
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  if ((page.viewportSize()?.width ?? 0) < 720) await page.keyboard.press("Escape");
}
async function recordFor(page: Page, ms: number) {
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Audio", exact: true }).click();
  await page.getByTestId("audio-voiceover").click();
  await page.getByTestId("record-main").click();
  await page.getByTestId("record-allow").click({ timeout: 2_000 }).catch(() => undefined); // containers read the fake mic as already allowed
  await expect(page.getByTestId("voiceover")).toHaveAttribute("data-phase", "recording", { timeout: 10_000 });
  await page.waitForTimeout(ms);
}
const setVisibility = (page: Page, s: "hidden" | "visible") => page.evaluate((s) => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => s });
  Object.defineProperty(document, "hidden", { configurable: true, get: () => s === "hidden" });
  document.dispatchEvent(new Event("visibilitychange"));
}, s);

test("a crash while recording a voice-over: the next open puts what was recorded on the timeline and says so", async ({ page, context }) => {
  await open(page);
  await importClip(page);
  await recordFor(page, 2_500);
  const cdp = await context.newCDPSession(page);
  const crashed = page.waitForEvent("crash", { timeout: 10_000 }).catch(() => undefined);
  void cdp.send("Page.crash").catch(() => undefined);
  await crashed;
  await page.close().catch(() => undefined);
  await new Promise((r) => setTimeout(r, 1_000)); // the dead renderer is gone before the next tab opens

  const again = await context.newPage();
  const errors: string[] = [];
  again.on("pageerror", (e) => errors.push(e.message));
  await open(again);
  const note = again.getByTestId("record-recovered");
  await expect(note).toBeVisible({ timeout: 20_000 });
  await expect(note).toContainText("cut short");
  await expect(note).toContainText(/The 0:0\d recorded is back on the timeline/);
  const [take] = await takes(again);
  expect(take?.clip).toBeTruthy();
  expect(take!.clip!.duration / TICKS).toBeGreaterThan(1.4); // flushed every half second: at most that is lost of the 2.5 s
  expect(take!.m.uri).toMatch(/^kept:/);
  // Landed once: the pending files are gone, so another open does not add it again.
  expect(await again.evaluate(async () => { const d = await (await navigator.storage.getDirectory()).getDirectoryHandle("voiceover-pending", { create: true }); const names: string[] = []; for await (const k of (d as unknown as { keys(): AsyncIterable<string> }).keys()) names.push(k); return names.length; })).toBe(0);
  await again.reload();
  await again.waitForFunction(() => !!(window as unknown as W).__overcutStore?.getState().project, undefined, { timeout: 30_000 });
  await again.waitForTimeout(1_500);
  expect(await takes(again)).toHaveLength(1);
  expect(errors).toEqual([]);
});

test("leaving OverCut mid-take keeps the take; leaving while it plays pauses playback", async ({ page }) => {
  await open(page);
  await importClip(page);
  const play = page.getByRole("button", { name: "Play", exact: true });
  await play.click();
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await setVisibility(page, "hidden");
  await setVisibility(page, "visible");
  await expect(play).toBeVisible(); // paused, and it stays paused on return
  const at = await page.evaluate(() => (window as unknown as { __overcutStore: { getState(): { playhead: number } } }).__overcutStore.getState().playhead);
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => (window as unknown as { __overcutStore: { getState(): { playhead: number } } }).__overcutStore.getState().playhead)).toBe(at);

  await recordFor(page, 1_500);
  await setVisibility(page, "hidden");
  await expect.poll(async () => (await takes(page)).length, { timeout: 15_000 }).toBe(1);
  await setVisibility(page, "visible");
  await expect(page.getByTestId("voiceover")).toHaveAttribute("data-phase", "idle");
  const [take] = await takes(page);
  expect(take!.clip!.duration / TICKS).toBeGreaterThan(1);
});

test("a nearly full device: an import with no room for its copy says so at once", async ({ page }) => {
  // The browser reports 4 MB free: less than a copy must leave for the project. (The real quota, shrunk with CDP Storage.overrideQuotaForOrigin,
  // was checked by hand on the built app: lane AM findings. Here the estimate is pinned so the check does not depend on the machine.)
  await page.addInitScript(() => {
    const real = navigator.storage.estimate.bind(navigator.storage);
    navigator.storage.estimate = async () => { const e = await real(); return { ...e, quota: (e.usage ?? 0) + 4 * 1024 * 1024 }; };
  });
  await open(page);
  await page.getByTestId("preview-input").setInputFiles(resolve(FIX, "h264_aac.mp4"));
  await expect(page.getByTestId("keep-no-room")).toContainText("No room on this device to keep h264_aac.mp4", { timeout: 20_000 });
  const p = await project(page);
  expect(p.media[0]!.uri).toMatch(/^file:/); // honest: not claimed as kept
});

test("a seeded monkey (taps, drags, long-presses, keys, undo storms): no page error, undo reaches the empty project, a reload reopens it", async ({ page }) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("filechooser", () => undefined);
  await open(page);
  const empty = JSON.stringify(await project(page));
  const id = (await project(page)).id;
  await importClip(page);
  const phone = (page.viewportSize()?.width ?? 0) < 720;
  let s = phone ? 0x5eed2 : 0x5eed1;
  const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  const KEYS = ["Space", "s", "Delete", "ArrowLeft", "ArrowRight", "Home", "End", "j", "k", "l", "Escape", "ControlOrMeta+z", "ControlOrMeta+Shift+z", "ControlOrMeta+c", "ControlOrMeta+v", "ControlOrMeta+d", "ControlOrMeta+a", "+", "-", "m", "Tab", "Enter"];
  const { width: W, height: H } = page.viewportSize()!;
  const tap = (x: number, y: number) => (phone ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
  for (let i = 0; i < 120; i++) {
    const r = rnd();
    const box = await page.getByTestId("timeline-canvas").boundingBox().catch(() => null);
    if (r < 0.3) {
      // a control on top at its centre, never one that leaves this project or deletes one
      const targets = await page.evaluate(() => [...document.querySelectorAll("button, [role=tab], [role=menuitem], [role=option]")].flatMap((e) => {
        const b = e.getBoundingClientRect(), t = (e.getAttribute("aria-label") || e.textContent || "").trim().toLowerCase();
        if (b.width < 2 || (e as HTMLButtonElement).disabled || /projects|new project|open|delete|remove|clear|reset|sample|import|choose|export/.test(t)) return [];
        const x = b.x + b.width / 2, y = b.y + b.height / 2, top = document.elementFromPoint(x, y);
        return top && (top === e || e.contains(top)) ? [{ x, y }] : [];
      }));
      const t = targets[Math.floor(rnd() * targets.length)];
      if (t) await tap(t.x, t.y).catch(() => undefined);
    } else if (r < 0.55) await page.keyboard.press(KEYS[Math.floor(rnd() * KEYS.length)]!);
    else if (r < 0.75 && box) await tap(box.x + rnd() * box.width, box.y + rnd() * box.height).catch(() => undefined);
    else if (r < 0.88 && box) {
      const x = box.x + rnd() * box.width, y = box.y + rnd() * box.height;
      await page.mouse.move(x, y);
      await page.mouse.down();
      if (rnd() < 0.4) await page.waitForTimeout(550); // a long-press first
      await page.mouse.move(x + (rnd() - 0.5) * 300, y + (rnd() - 0.5) * 100, { steps: 6 });
      await page.mouse.up();
    } else if (r < 0.95) for (let k = 0; k < 10; k++) await page.keyboard.press(rnd() < 0.7 ? "ControlOrMeta+z" : "ControlOrMeta+Shift+z");
    else await tap(rnd() * W, rnd() * H).catch(() => undefined);
    await page.waitForTimeout(40);
    expect(errors, `step ${i}`).toEqual([]);
    const overflow = await page.evaluate(() => document.scrollingElement!.scrollWidth - innerWidth);
    expect(overflow, `step ${i}: the page scrolls sideways`).toBeLessThanOrEqual(1);
  }
  for (let k = 0; k < 4; k++) await page.keyboard.press("Escape");
  expect((await project(page)).id).toBe(id); // still the same project (nothing above replaces it)
  // Undo all the way: the empty project it started as.
  const undone = await page.evaluate(async () => { const S = (window as unknown as W).__overcutStore; let n = 0; while (S.getState().canUndo && n < 3000) { await S.undo(); n++; } return JSON.stringify(S.getState().project); });
  expect(undone).toBe(empty);
  await page.evaluate(() => (window as unknown as { __overcut: { session: { whenDurable(): Promise<void> } } }).__overcut.session.whenDurable()); // acknowledged = on disk
  await page.reload();
  await page.waitForFunction(() => !!(window as unknown as W).__overcutStore?.getState().project, undefined, { timeout: 30_000 });
  expect(JSON.stringify(await project(page))).toBe(empty);
  expect(errors).toEqual([]);
});

test("the same project in a second tab: it says so, nothing can be changed there, and it opens by itself once the first tab closes", async ({ page, context }) => {
  await open(page);
  const seq = (await project(page)).sequences[0]!.id;
  const mark = (p: Page, name: string) => p.evaluate(([seq, name]) => (window as unknown as W).__overcutStore.apply({ op: "add_marker", sequence: seq, marker: { id: Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) => x.toString(16).padStart(2, "0")).join(""), time: 0, name } }), [seq, name] as const);
  await mark(page, "from the first tab");
  await page.evaluate(() => (window as unknown as { __overcut: { session: { whenDurable(): Promise<void> } } }).__overcut.session.whenDurable());

  const second = await context.newPage();
  await second.goto("/?e2e=bare");
  await expect(second.getByTestId("save-problem")).toContainText("open in another tab or window", { timeout: 15_000 });
  expect(await second.evaluate(() => (window as unknown as { __overcutStore: { getState(): { readOnly: boolean } } }).__overcutStore.getState().readOnly)).toBe(true);

  await page.close();
  // The first tab is gone: the second one opens the project by itself, with the first tab's work, and can edit it.
  await expect.poll(() => second.evaluate(() => (window as unknown as W).__overcutStore.getState().project?.sequences[0]?.id), { timeout: 15_000 }).toBe(seq);
  await expect(second.getByTestId("save-problem")).toHaveCount(0);
  await expect.poll(async () => ((await project(second)) as unknown as { sequences: { markers?: { name: string }[] }[] }).sequences[0]!.markers?.map((m) => m.name)).toEqual(["from the first tab"]);
  await mark(second, "from the second tab");
  await expect.poll(async () => ((await project(second)) as unknown as { sequences: { markers?: unknown[] }[] }).sequences[0]!.markers?.length).toBe(2);
});

test("a phone turned sideways mid-export: the buttons never cover the percentage, and the done card's buttons share one row", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "a phone held sideways");
  test.setTimeout(150_000);
  await page.addInitScript(() => { delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker; });
  await open(page);
  await importClip(page);
  await page.evaluate(async (TICKS) => { // nine seconds of the one-second clip, so the export runs long enough to turn the phone
    const w = window as unknown as W;
    const p = w.__overcutStore.getState().project!;
    const v1 = p.sequences[0]!.tracks.find((t) => t.kind === "video")!;
    const ops: unknown[] = [];
    for (let k = 1; k < 9; k++) ops.push({ op: "insert_clip", track: v1.id, clip: { id: (0x9100 + k).toString(16).padStart(32, "0"), media: p.media[0]!.id, start: k * TICKS, source_in: 0, duration: TICKS } });
    await w.__overcutStore.apply(ops);
  }, TICKS);
  const dialog = page.getByTestId("export-dialog");
  await page.getByTestId("export-open").click();
  await page.getByTestId("export-go").click();
  await expect(dialog).toHaveAttribute("data-phase", "running", { timeout: 30_000 });
  await setVisibility(page, "hidden"); // a phone pauses the export in the background: it holds still while the phone turns
  const clear = () => page.evaluate(() => {
    const box = (s: string) => document.querySelector(s)!.getBoundingClientRect();
    const pct = box('[data-testid="export-percent"]'), acts = box('[data-testid="export-dialog"] .export-body > .export-actions');
    const hit = document.elementFromPoint(pct.left + pct.width / 2, pct.top + pct.height / 2);
    return { below: Math.round(acts.top - pct.bottom), self: !!hit?.closest('[data-testid="export-percent"]') };
  });
  for (const [width, height] of [[640, 360], [667, 375], [844, 390]] as const) {
    await page.setViewportSize({ width, height });
    if (await dialog.getAttribute("data-phase") !== "running") break;
    const c = await clear();
    expect(c.below, `${width}x${height}`).toBeGreaterThanOrEqual(0);
    expect(c.self, `${width}x${height}`).toBe(true);
  }
  await setVisibility(page, "visible");
  await expect(dialog).toHaveAttribute("data-phase", "done", { timeout: 90_000 });
  for (const [width, height] of [[640, 360], [844, 390]] as const) {
    await page.setViewportSize({ width, height });
    const tops = await page.locator(".export-done-footer button").evaluateAll((bs) => bs.map((b) => Math.round(b.getBoundingClientRect().top)));
    expect(new Set(tops).size, `${width}x${height}: one row`).toBe(1);
    await expect(page.getByTestId("export-filename")).toBeInViewport();
  }
});
