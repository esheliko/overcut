import { expect, test, type Page } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

/** UX r17 lane L5c (M2.1-UX-34), timeline follow-ups: (a) "Drop media here" is never cut by the phone's centred playhead, (b) the first-run trim hint
 *  shows (3 lanes, 360x640), is marked seen only once shown and never sits on the drop zone, (e) "Trim to the video" fits the zoom, (g) and says so
 *  with Undo, (i) right-click or long-press on a gap opens a menu with Close gap. */
const FIX = resolve("crates/media/tests/fixtures");
const CLIP = resolve(FIX, "flash_click.mp4"); // 3 s of picture and its sound
const TICKS = 705_600_000;
const RULER = 30, LANE = 60;
const cv = (page: Page) => page.getByTestId("timeline-canvas");
const isPhone = () => test.info().project.name === "phone";

type Store = { apply(o: unknown): Promise<unknown>; getState(): { project: P } };
type P = { sequences: { tracks: { id: string; kind: string; clips: { id: string; start: number; duration: number }[] }[] }[] };

/** A mono 8 kHz WAV tone, made here so the test needs no big fixture. */
function song(seconds = 30): Buffer {
  const rate = 8000, n = rate * seconds, b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((i / rate) * 2 * Math.PI * 330) * 6000), 44 + i * 2);
  return b;
}
const SONG = () => ({ name: "song.wav", mimeType: "audio/wav", buffer: song() });

async function ready(page: Page, bare = true) {
  await page.goto(bare ? "/?e2e=bare" : "/");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 20_000 });
  if (bare) await page.waitForFunction(() => !!(window as unknown as { __overcutStore?: Store }).__overcutStore?.getState().project); // the store hook is the bare page's
}
async function importFiles(page: Page, files: Parameters<ReturnType<Page["getByTestId"]>["setInputFiles"]>[0], clips: number) {
  const phone = (page.viewportSize()?.width ?? 0) < 720;
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(files);
  await expect(page.locator("#tl-summary")).toContainText(`${clips} clip`, { timeout: 30_000 });
  // M5 lane G (stale): the Media sheet closes by itself once the clip lands, so this click used to wait its whole 3 s for nothing, and the trim
  // hint (3 s since M5 BL-2) was nearly gone when the test looked for it (red on CI). Close it only when it is still open.
  const close = page.getByRole("button", { name: "Close panel" });
  if (phone && (await close.isVisible())) await close.click({ timeout: 3000 }).catch(() => undefined);
}
const tracks = async (page: Page) => (await page.evaluate(() => (window as unknown as { __overcutStore: Store }).__overcutStore.getState().project)).sequences[0]!.tracks;
const ends = (ts: P["sequences"][number]["tracks"], kind?: string) => Math.max(0, ...ts.filter((t) => !kind || t.kind === kind).flatMap((t) => t.clips.map((c) => c.start + c.duration)));
async function at(page: Page, sec: number, row: number, dy = LANE / 2) {
  const c = cv(page), b = (await c.boundingBox())!;
  const [g, pps, sx] = await Promise.all(["data-gutter", "data-pps", "data-scrollx"].map(async (k) => Number(await c.getAttribute(k))));
  return { x: b.x + g! + sec * pps! - sx!, y: b.y + RULER + row * LANE + dy };
}
/** The drop zone in page pixels (the canvas's test hook), or null when it is not drawn. */
async function zone(page: Page) {
  const s = await cv(page).getAttribute("data-drop-zone");
  if (!s) return null;
  const [x, y, w, h] = s.split(",").map(Number) as [number, number, number, number];
  const b = (await cv(page).boundingBox())!;
  return { x: b.x + x, y: b.y + y, w, h };
}
const overlap = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; width: number; height: number }) =>
  a.x < b.x + b.width && b.x < a.x + a.w && a.y < b.y + b.height && b.y < a.y + a.h;

test("(a) phone: 'Drop media here' sits right of the centred playhead, whole, inside the canvas", async ({ page }) => {
  test.skip(!isPhone(), "the centred playhead is the phone's");
  await page.addInitScript(() => { try { localStorage.setItem("overcut.hint.trim", "1"); } catch { /* fresh */ } }); // the hint is (b)'s test
  await ready(page);
  await importFiles(page, CLIP, 1);
  await expect.poll(() => zone(page)).not.toBeNull();
  const z = (await zone(page))!, b = (await cv(page).boundingBox())!, g = Number(await cv(page).getAttribute("data-gutter"));
  const line = b.x + g + Math.round((b.width - g) / 2); // the centred playhead
  expect(z.x).toBeGreaterThanOrEqual(line + 8); // never crossed by the line, never in the masked lead before 0
  expect(z.x + z.w).toBeLessThanOrEqual(b.x + b.width);
  expect(z.w).toBeGreaterThanOrEqual(96);
  expect(z.h).toBeGreaterThanOrEqual(44);
});

test("(b) the trim hint is marked seen only once it is on screen, and never sits on the drop zone", async ({ page }) => {
  test.skip(isPhone(), "the phone sizes are the next test");
  await page.addInitScript(() => {
    const w = window as unknown as { __hintSeenWhileHidden?: boolean };
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k: string, v: string) {
      if (k === "overcut.hint.trim") { const h = document.querySelector<HTMLElement>('[data-testid="trim-hint"]'); if (!h || h.hidden) w.__hintSeenWhileHidden = true; }
      return set.call(this, k, v);
    };
  });
  await ready(page, false);
  await importFiles(page, CLIP, 1);
  const hint = page.getByTestId("trim-hint");
  await expect(hint).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => page.evaluate(() => localStorage.getItem("overcut.hint.trim"))).toBe("1");
  expect(await page.evaluate(() => (window as unknown as { __hintSeenWhileHidden?: boolean }).__hintSeenWhileHidden ?? false)).toBe(false);
  const h = (await hint.boundingBox())!, z = await zone(page);
  if (z) expect(overlap(z, h)).toBe(false); // the zone moved down under the hint (or gave way)
});

for (const c of [{ name: "360x640, one clip", w: 360, h: 640, three: false }, { name: "390x844, three lanes", w: 390, h: 844, three: true }]) {
  test(`(b) phone ${c.name}: the trim hint shows where there is room, inside the timeline, off the lanes and the drop zone, close >= 44 px`, async ({ page }) => {
    test.skip(!isPhone(), "phone sizes");
    await page.setViewportSize({ width: c.w, height: c.h });
    // The hint lives 3 s (M5 BL-2), and importing waits for the clip longer than that on a slow runner: record what it looked like the first time it
    // was on screen instead of looking for it afterwards. (The spec raced the 3 s: red on m5 although the hint showed.)
    await page.addInitScript(() => {
      const w = window as unknown as { __hint?: { h: number[]; close: number[]; seen: string | null; tl: number[] } };
      const box = (e: Element | null) => { const r = e?.getBoundingClientRect(); return r ? [r.x, r.y, r.width, r.height] : []; };
      const tick = () => {
        const h = document.querySelector<HTMLElement>('[data-testid="trim-hint"]');
        if (!w.__hint && h && !h.hidden && h.dataset.slot !== "none" && h.getBoundingClientRect().width > 0) w.__hint = { h: box(h), close: box(h.querySelector('[data-testid="trim-hint-close"]')), seen: localStorage.getItem("overcut.hint.trim"), tl: box(document.querySelector(".workspace .timeline")) };
        if (w.__hint && w.__hint.seen !== "1") w.__hint.seen = localStorage.getItem("overcut.hint.trim");
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await ready(page, false);
    const wav = test.info().outputPath("song.wav");
    if (c.three) writeFileSync(wav, song());
    await importFiles(page, c.three ? [CLIP, wav] : CLIP, c.three ? 2 : 1); // the picture with its sound, and the music: V1, A1, A2
    if (c.three) await expect(page.locator("#tl-summary")).toContainText("3 tracks");
    // M5 BL-2 (changed): on a phone the hint sits on the picture's foot like every notice (3 s, once): clear of the whole timeline (toolbar, ruler,
    // lanes and the drop zone), inside the window. It always has a place now, so it no longer waits at 360x640.
    await expect.poll(() => page.evaluate(() => Boolean((window as unknown as { __hint?: unknown }).__hint)), { timeout: 15_000 }).toBe(true);
    const got = await page.evaluate(() => (window as unknown as { __hint: { h: [number, number, number, number]; close: [number, number, number, number]; tl: [number, number, number, number] } }).__hint);
    const [hx, hy, hw, hh] = got.h, ty = got.tl[1];
    expect(hy + hh).toBeLessThanOrEqual(ty + 0.5);
    expect(hx).toBeGreaterThanOrEqual(-0.5);
    expect(hx + hw).toBeLessThanOrEqual(c.w + 0.5);
    expect(Math.min(got.close[2], got.close[3])).toBeGreaterThanOrEqual(43.5);
    await expect.poll(() => page.evaluate(() => localStorage.getItem("overcut.hint.trim"))).toBe("1");
  });
}

test("(e, g) 'Trim to the video' fits the zoom when the project shrinks, and one short note says where the music ends, with Undo", async ({ page }) => {
  test.setTimeout(120_000);
  await ready(page);
  await importFiles(page, CLIP, 1);
  await importFiles(page, SONG(), 2);
  // M5 BL-4: the song is trimmed on import; no offer to click.
  await expect.poll(async () => ends(await tracks(page))).toBe(3 * TICKS);
  // (e): the 3 s project now fills at least half of the lanes' width.
  const b = (await cv(page).boundingBox())!, g = Number(await cv(page).getAttribute("data-gutter"));
  await expect.poll(async () => 3 * Number(await cv(page).getAttribute("data-pps"))).toBeGreaterThanOrEqual((b.width - g) / 2);
  // (g): the smallest confirmation: one status line, no lane covered, Undo brings the music back.
  const note = page.getByTestId("tl-fit-done");
  await expect(note).toHaveText(/Music trimmed to 0:03\s*Undo/);
  const nb = (await note.boundingBox())!;
  const lanes = { y: b.y + 30, h: (await tracks(page)).length * 60 }; // no lane covered (M2.1-UX-30: a toolbar gap or the space under the last lane)
  expect(nb.y < lanes.y + lanes.h && lanes.y < nb.y + nb.height && nb.x < b.x + b.width && b.x < nb.x + nb.width).toBe(false);
  const undo = (await page.getByTestId("tl-fit-undo").boundingBox())!;
  expect(undo.height).toBeGreaterThanOrEqual(isPhone() ? 43.5 : 35.5);
  await page.getByTestId("tl-fit-undo").click();
  await expect.poll(async () => ends(await tracks(page))).toBeGreaterThan(20 * TICKS);
  await expect(note).toHaveCount(0);
});

test("(i) right-click (desktop) or long-press (phone) on a gap opens a menu with Close gap, which closes it", async ({ page }) => {
  test.setTimeout(120_000);
  await ready(page);
  await importFiles(page, CLIP, 1);
  // The picture split at 1 s and its right part moved to 4 s: a 3 s gap from 1 s to 4 s on the main track.
  const v1 = (await tracks(page)).find((t) => t.kind === "video")!;
  const right = "ab".repeat(16);
  await page.evaluate(async ([clip, track, id]) => {
    const s = (window as unknown as { __overcutStore: Store }).__overcutStore;
    await s.apply({ op: "split", clip, at: 705_600_000, new_id: id });
    await s.apply({ op: "move", clip: id, track, start: 4 * 705_600_000 });
  }, [v1.clips[0]!.id, v1.id, right] as const);
  await expect.poll(async () => ends(await tracks(page), "video")).toBe(6 * TICKS);
  const row = (await tracks(page)).findIndex((t) => t.id === v1.id);
  const c = cv(page), cb = (await c.boundingBox())!;
  const [g, pps, sx] = await Promise.all(["data-gutter", "data-pps", "data-scrollx"].map(async (k) => Number(await c.getAttribute(k))));
  const rightSec = (cb.width - g! + sx!) / pps!; // the phone keeps its zoom with the playhead centred: aim inside the gap AND inside the canvas
  const p = await at(page, Math.min(2.5, (1 + Math.min(4, rightSec)) / 2), row);
  if (isPhone()) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: p.x, y: p.y }] });
    await page.waitForTimeout(600);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await cdp.detach();
  } else await page.mouse.click(p.x, p.y, { button: "right" });
  const close = page.getByTestId("tl-gap-close");
  await expect(close).toBeVisible();
  await expect(close).toHaveText("Close gap");
  expect((await close.boundingBox())!.height).toBeGreaterThanOrEqual(isPhone() ? 43.5 : 31.5); // a touch row is 44 px; mouse menus are the desktop's compact rows
  await close.click();
  await expect.poll(async () => ends(await tracks(page), "video")).toBe(3 * TICKS);
  await expect(page.getByTestId("tl-gap-menu")).toHaveCount(0);
});
