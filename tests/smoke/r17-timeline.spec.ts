import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/** UX r17 lane L3 (timeline and editing): "Trim to the video", touch trim zones at a cut (phone and tablet), the volume line never steals an edge trim,
 *  Up/Down and Shift+Up/Down with a clip selected, the marker list (Alt+M, palette, transport timecode, labels clear of ruler numbers), a gap closes. */
const FIX = resolve("crates/media/tests/fixtures");
const TICKS = 705_600_000;
const RULER = 30, LANE = 60;
const live = (page: Page) => page.locator('[data-announcer="polite"]');
const cv = (page: Page) => page.getByTestId("timeline-canvas");
const isPhone = () => test.info().project.name === "phone";

type Store = { apply(o: unknown): Promise<unknown>; setSelection(s: Set<string>): void; getState(): { project: P } };
type P = { id: string; media: { id: string; name: string }[]; sequences: { id: string; markers?: unknown[]; tracks: { id: string; kind: string; name: string; clips: { id: string; media: string; start: number; duration: number }[] }[] }[] };

/** A 30 s mono 8 kHz WAV (a soft tone), made here so the test needs no big fixture. */
function song(seconds = 30): Buffer {
  const rate = 8000, n = rate * seconds, b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((i / rate) * 2 * Math.PI * 330) * 6000 * (0.6 + 0.4 * Math.sin(i / rate * 6))), 44 + i * 2);
  return b;
}

async function ready(page: Page) {
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 20_000 });
  await page.waitForFunction(() => !!(window as unknown as { __overcutStore?: Store }).__overcutStore?.getState().project);
}
async function importFiles(page: Page, files: Parameters<ReturnType<Page["getByTestId"]>["setInputFiles"]>[0], clips: number) {
  if (isPhone()) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(files);
  await expect(page.locator("#tl-summary")).toContainText(`${clips} clip`, { timeout: 30_000 });
}
const project = (page: Page) => page.evaluate(() => (window as unknown as { __overcutStore: Store }).__overcutStore.getState().project);
const tracks = async (page: Page) => (await project(page)).sequences[0]!.tracks;
const ends = (ts: P["sequences"][number]["tracks"], kind?: string) => Math.max(0, ...ts.filter((t) => !kind || t.kind === kind).flatMap((t) => t.clips.map((c) => c.start + c.duration)));
const apply = (page: Page, op: unknown) => page.evaluate((op) => (window as unknown as { __overcutStore: Store }).__overcutStore.apply(op), op);
const select = (page: Page, ids: string[]) => page.evaluate((ids) => (window as unknown as { __overcutStore: Store }).__overcutStore.setSelection(new Set(ids)), ids);

/** Screen point of time `sec` on display row `row` (reads the canvas's zoom and scroll, so it works with the phone's centred playhead). */
async function at(page: Page, sec: number, row: number, dy = LANE / 2) {
  const c = cv(page), b = (await c.boundingBox())!;
  const [g, pps, sx] = await Promise.all(["data-gutter", "data-pps", "data-scrollx"].map(async (k) => Number(await c.getAttribute(k))));
  return { x: b.x + g! + sec * pps! - sx!, y: b.y + RULER + row * LANE + dy };
}
/** A one-finger drag through the DevTools protocol (Playwright's touchscreen only taps). */
async function touchDrag(page: Page, x: number, y: number, dx: number) {
  const cdp = await page.context().newCDPSession(page);
  const t = (type: "touchStart" | "touchMove" | "touchEnd", px: number) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: px, y }] });
  await t("touchStart", x);
  for (let k = 1; k <= 8; k++) { await t("touchMove", x + (dx * k) / 8); await page.waitForTimeout(16); }
  await page.waitForTimeout(60);
  await t("touchEnd", x + dx);
  await cdp.detach();
}

test("music past the picture is cut at the picture's end on import (M5 BL-4), one undo step, a note with Undo, no gap at export (UX-8)", async ({ page }) => {
  test.setTimeout(120_000);
  await ready(page);
  await importFiles(page, resolve(FIX, "flash_click.mp4"), 1); // 3 s of picture and its sound
  const toast = page.getByTestId("tl-fit-done");
  await expect(toast).toHaveCount(0); // the picture alone: nothing to fit
  await importFiles(page, { name: "song.wav", mimeType: "audio/wav", buffer: song() }, 2);
  await expect(toast).toContainText("Music trimmed to");
  // Never over a lane (60 px each under the 30 px ruler). Since M2.1-UX-30 a notice may sit in a free toolbar gap or the empty space under the last lane.
  const tb = (await toast.boundingBox())!, c = (await cv(page).boundingBox())!;
  const lanes = { x: c.x, y: c.y + 30, width: c.width, height: Math.min(c.height - 30, (await tracks(page)).length * 60) };
  expect(tb.x < lanes.x + lanes.width && lanes.x < tb.x + tb.width && tb.y < lanes.y + lanes.height && lanes.y < tb.y + tb.height).toBe(false);
  const box = await page.getByTestId("tl-fit-undo").boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);
  await page.getByTestId("tl-fit-undo").click(); // Undo in the note brings the whole song back
  await expect.poll(async () => ends(await tracks(page))).toBeGreaterThan(20 * TICKS);
  await page.keyboard.press("ControlOrMeta+Shift+Z"); // and Redo trims it again, with its fade-out
  await expect.poll(async () => ends(await tracks(page))).toBe(ends(await tracks(page), "video"));
  let ts = await tracks(page);
  expect(ends(ts)).toBe(ends(ts, "video")); // project length == picture length
  await page.getByTestId("export-open").click();
  await expect(page.getByTestId("export-dialog")).toBeVisible();
  await expect(page.getByTestId("export-dialog")).not.toContainText("gap");
  await page.keyboard.press("Escape");
  ts = await tracks(page);
  expect(ts.flatMap((t) => t.clips)).toHaveLength(3);
});

test("'Trim to the video' is also in the audio clip's menu and the palette; Delete on the black after the picture does the same (UX-8, UX-13)", async ({ page }) => {
  test.setTimeout(120_000);
  test.skip(isPhone(), "menus by mouse and keys: desktop");
  await ready(page);
  await importFiles(page, resolve(FIX, "flash_click.mp4"), 1);
  await importFiles(page, { name: "song.wav", mimeType: "audio/wav", buffer: song() }, 2);
  await expect.poll(async () => ends(await tracks(page))).toBe(3 * TICKS); // M5 BL-4: the song was cut to the picture on import; Undo brings the whole song back for the menu
  await page.keyboard.press("ControlOrMeta+Z");
  await expect.poll(async () => ends(await tracks(page))).toBeGreaterThan(20 * TICKS);
  const songId = (await tracks(page)).flatMap((t) => t.clips).find((c) => c.duration > 20 * TICKS)!.id;
  const songRow = (await tracks(page)).findIndex((t) => t.clips.some((c) => c.id === songId)); // rows: V1 then A1 (video first)
  // The clip menu (right-click on the song).
  const p = await at(page, 1, songRow, 12);
  await page.mouse.click(p.x, p.y, { button: "right" });
  const row = page.getByTestId("tl-clip-fitToVideo");
  await expect(row).toBeEnabled();
  await row.click();
  await expect.poll(async () => ends(await tracks(page))).toBe(3 * TICKS);
  await page.keyboard.press("ControlOrMeta+Z");
  await expect.poll(async () => ends(await tracks(page))).toBeGreaterThan(20 * TICKS);
  // The palette.
  await select(page, []);
  await page.keyboard.press("ControlOrMeta+K");
  await page.getByTestId("palette-input").fill("Trim to the video");
  await page.keyboard.press("Enter");
  await expect.poll(async () => ends(await tracks(page))).toBe(3 * TICKS);
  await page.keyboard.press("ControlOrMeta+Z");
  await expect.poll(async () => ends(await tracks(page))).toBeGreaterThan(20 * TICKS);
  // A tap on the black after the picture picks that gap; Delete closes it: the sound now ends with the picture.
  await page.keyboard.press("Escape");
  const g = await at(page, 3.2, 0); // just past the picture: "Trim to the video" now zooms the 3 s project to fit (M2.1-UX-34 e), so 4 s is off the view
  await page.mouse.click(g.x, g.y);
  await expect(cv(page)).toHaveAttribute("data-gap", /^3\.000-/);
  await expect(live(page)).toContainText("Gap selected");
  await page.keyboard.press("Delete");
  await expect.poll(async () => ends(await tracks(page))).toBe(3 * TICKS);
  await expect(cv(page)).toHaveAttribute("data-gap", "");
});

for (const device of ["phone", "tablet"] as const) {
  test.describe(device, () => {
    if (device === "tablet") test.use({ viewport: { width: 1024, height: 768 }, hasTouch: true });
    // Editing polish EP-1: the touch zone reaches 16 px inside (it was 23: a scroll that began 20 px inside a selected clip trimmed it). M4 sim9 P1
    // (updated, this test asserted the old rule): a swipe that began on the NEXT clip, 10 px past the selected clip's end, trimmed it from 6.0 s
    // to 1.9 s. The zone now hugs the drawn 16 px handle and never reaches onto the neighbour: a grab on the handle trims, one past the cut scrolls.
    test(`touch: the selected clip trims from its handle, and a swipe that starts on the next clip never trims it (UX-9, sim9 P1, ${device})`, async ({ page }) => {
      test.setTimeout(120_000);
      test.skip(device === "phone" ? !isPhone() : isPhone(), "one run per device");
      await ready(page);
      await importFiles(page, resolve(FIX, "flash_click.mp4"), 1);
      const v = (await tracks(page)).find((t) => t.kind === "video")!;
      const first = v.clips[0]!;
      await apply(page, { op: "insert_clip", track: v.id, clip: { id: "0".repeat(29) + "a01", media: first.media, start: first.duration, source_in: 0, duration: 2 * TICKS } }); // a cut at 3 s
      await expect(page.locator("#tl-summary")).toContainText("2 clips");
      await cv(page).focus();
      // Zoom so a 3 s clip is wide; each step waits for the canvas to show it (a slow machine read the old zoom and over-zoomed: the cut left the view, a flake).
      for (let i = 0; i < 12; i++) {
        const pps = await cv(page).getAttribute("data-pps");
        if (Number(pps) >= 60) break;
        await page.keyboard.press("=");
        await expect(cv(page)).not.toHaveAttribute("data-pps", pps!);
      }
      const dur = async () => (await tracks(page)).flatMap((t) => t.clips).find((c) => c.id === first.id)!.duration;
      await page.evaluate(() => (window as unknown as { __overcutStore: { setPlayhead(f: number): void } }).__overcutStore.setPlayhead(75)); // the cut on screen (the phone's centred playhead follows)
      // Wait for the view to settle (the phone's centred playhead scrolls to follow): the cut on the canvas and the scroll unchanged between two reads.
      const settled = async () => {
        const a = await cv(page).getAttribute("data-scrollx");
        await page.waitForTimeout(100);
        const b = (await cv(page).boundingBox())!, e = await at(page, 3, 0);
        return a === (await cv(page).getAttribute("data-scrollx")) && e.x > b.x + 40 && e.x < b.x + b.width - 40;
      };
      await expect.poll(settled).toBe(true);
      for (const dx of [-14, -4]) {
        await select(page, [first.id]);
        await expect.poll(settled).toBe(true);
        const e = await at(page, 3, 0);
        await touchDrag(page, e.x + dx, e.y, -36);
        await expect.poll(dur, { message: `grab at ${dx} px` }).toBeLessThan(first.duration);
        await page.keyboard.press("ControlOrMeta+Z");
        await expect.poll(dur).toBe(first.duration);
      }
      for (const dx of [6, 10, 20]) { // on the next clip: a plain swipe scrolls, as the tip says
        await select(page, [first.id]);
        await expect.poll(settled).toBe(true);
        const e = await at(page, 3, 0);
        await touchDrag(page, e.x + dx, e.y, -36);
        await page.waitForTimeout(150);
        expect(await dur(), `swipe from ${dx} px past the end`).toBe(first.duration);
      }
      // A vertical swipe that starts on the handle scrolls too: a trim needs the finger to leave it sideways.
      await select(page, [first.id]);
      await expect.poll(settled).toBe(true);
      const e = await at(page, 3, 0);
      const cdp = await page.context().newCDPSession(page);
      const t = (type: "touchStart" | "touchMove" | "touchEnd", px: number, py: number) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: px, y: py }] });
      await t("touchStart", e.x - 8, e.y);
      for (let k = 1; k <= 8; k++) { await t("touchMove", e.x - 8 - k, e.y - k * 5); await page.waitForTimeout(16); }
      await t("touchEnd", e.x - 16, e.y - 40);
      await cdp.detach();
      await page.waitForTimeout(150);
      expect(await dur(), "a vertical swipe on the handle").toBe(first.duration);
    });
  });
}

test("the volume line never steals an edge trim: dragging the song's right edge at its middle trims (UX-10)", async ({ page }) => {
  test.setTimeout(120_000);
  test.skip(isPhone(), "mouse");
  await ready(page);
  await importFiles(page, { name: "song.wav", mimeType: "audio/wav", buffer: song(6) }, 1);
  const s = (await tracks(page)).find((t) => t.kind === "audio")!;
  const c = s.clips[0]!, row = (await tracks(page)).findIndex((t) => t.id === s.id);
  await select(page, [c.id]);
  await expect(cv(page)).toHaveAttribute("data-pps", /\d/);
  // The line runs at volume 1 across the clip's vertical middle; grab 3 px inside the end, right on it.
  for (let dy = 22; dy <= 38; dy += 4) {
    const e = await at(page, c.duration / TICKS, row, dy);
    await page.mouse.move(e.x - 3, e.y);
    await page.mouse.down();
    await page.mouse.move(e.x - 40, e.y, { steps: 6 });
    await page.mouse.up();
    await expect.poll(async () => (await tracks(page)).flatMap((t) => t.clips)[0]!.duration, { message: `y +${dy}` }).toBeLessThan(c.duration);
    expect((await tracks(page)).flatMap((t) => t.clips)[0]!.start).toBe(0);
    await page.keyboard.press("ControlOrMeta+Z");
    await expect.poll(async () => (await tracks(page)).flatMap((t) => t.clips)[0]!.duration).toBe(c.duration);
  }
});

test("with a clip selected Up/Down step through cuts on every track (overlay ends too) and Shift+Up/Down through markers (UX-11)", async ({ page }) => {
  test.setTimeout(120_000);
  test.skip(isPhone(), "keyboard");
  await ready(page);
  await importFiles(page, resolve(FIX, "flash_click.mp4"), 1); // V1 0-3 s (and its sound)
  const p = await project(page), seq = p.sequences[0]!, v1 = seq.tracks.find((t) => t.kind === "video")!;
  await apply(page, { op: "add_track", sequence: seq.id, index: seq.tracks.length, track: { id: "0".repeat(29) + "b02", kind: "video", name: "V2", muted: false, locked: false, clips: [] } });
  await apply(page, { op: "insert_clip", track: "0".repeat(29) + "b02", clip: { id: "0".repeat(29) + "c03", media: v1.clips[0]!.media, start: 1 * TICKS, source_in: 0, duration: 2.5 * TICKS } }); // overlay 1-3.5 s
  await apply(page, { op: "add_marker", sequence: seq.id, marker: { id: "0".repeat(29) + "d04", time: 2 * TICKS, name: "Chorus" } });
  await expect(page.locator("#tl-summary")).toContainText("2 clips");
  await select(page, [v1.clips[0]!.id]);
  await cv(page).focus();
  const frame = async () => Number(await cv(page).getAttribute("aria-valuenow"));
  for (const want of [30, 90, 105]) { await page.keyboard.press("ArrowDown"); await expect.poll(frame).toBe(want); } // 1 s, 3 s, 3.5 s (the overlay's end)
  await page.keyboard.press("ArrowUp");
  await expect.poll(frame).toBe(90);
  await page.keyboard.press("Shift+ArrowUp");
  await expect.poll(frame).toBe(60); // the marker at 2 s
  await expect(live(page)).not.toContainText("No marker");
  expect((await page.evaluate(() => [...(window as unknown as { __overcutStore: { getState(): { selection: Set<string> } } }).__overcutStore.getState().selection]))).toContain(v1.clips[0]!.id); // the selection stays
});

test("the marker list: Alt+M and the palette open it, times read like the transport, marker names never sit on ruler numbers (UX-12)", async ({ page }) => {
  test.setTimeout(120_000);
  await ready(page);
  await importFiles(page, resolve(FIX, "flash_click.mp4"), 1);
  const seq = (await project(page)).sequences[0]!;
  for (const [i, s] of [1, 2].entries()) await apply(page, { op: "add_marker", sequence: seq.id, marker: { id: "0".repeat(29) + `e0${i}`, time: s * TICKS, name: `Marker ${i + 1}` } });
  await cv(page).focus();
  for (let i = 0; i < 12 && Number(await cv(page).getAttribute("data-pps")) < 80; i++) await page.keyboard.press("="); // names show from this zoom
  await expect.poll(async () => Number(await cv(page).getAttribute("data-ruler-hidden"))).toBeGreaterThan(0); // a ruler label under a marker is left out
  if (!isPhone()) {
    await page.keyboard.press("Alt+M");
    await expect(page.getByTestId("marker-row")).toHaveCount(2);
    await expect(page.getByTestId("marker-jump").first()).toContainText("00:00:01:00"); // the transport's HH:MM:SS:FF
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("marker-row")).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+K");
    await page.getByTestId("palette-input").fill("Marker list");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("marker-row")).toHaveCount(2);
    await page.keyboard.press("Escape");
  } else {
    await page.getByTestId("tl-more").click();
    await page.getByTestId("tl-marker-list").click();
    await expect(page.getByTestId("marker-jump").nth(1)).toContainText("00:00:02:00");
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("sim8 D5 (M5 BL-4): a video and music imported together are fitted on import, with a note and no 'Trim to the video' offer; music added later is fitted too", async ({ page }) => {
  // M5 BL-4 replaced M4's offer (sim8 D5: none on the first import, one later) with a trim on every import: the offer toast never shows.
  test.setTimeout(120_000);
  await ready(page);
  await importFiles(page, [{ name: "clip.mp4", mimeType: "video/mp4", buffer: readFileSync(resolve(FIX, "flash_click.mp4")) }, { name: "song.wav", mimeType: "audio/wav", buffer: song(8) }], 2);
  const toast = page.getByTestId("tl-fit-toast");
  await expect(page.getByTestId("tl-fit-done")).toContainText("Music trimmed to", { timeout: 10_000 });
  await expect(toast).toHaveCount(0);
  if (isPhone() && (await page.getByRole("button", { name: "Close panel" }).isVisible())) await page.getByRole("button", { name: "Close panel" }).click();
  await importFiles(page, { name: "song2.wav", mimeType: "audio/wav", buffer: song(9) }, 3);
  await expect.poll(() => page.evaluate(() => { // no sound runs past the picture: both songs were cut at its end
    type C = { start: number; duration: number }; type T = { kind: string; clips: C[] };
    const ts = (window as unknown as { __overcutStore: { getState(): { project: { sequences: { tracks: T[] }[] } } } }).__overcutStore.getState().project.sequences[0]!.tracks;
    const end = (k: string) => Math.max(0, ...ts.filter((t) => t.kind === k).flatMap((t) => t.clips.map((c) => c.start + c.duration)));
    const n = ts.filter((t) => t.kind === "audio").flatMap((t) => t.clips).length;
    return n >= 2 && end("audio") <= end("video");
  }), { timeout: 10_000 }).toBe(true);
  await expect(toast).toHaveCount(0);
});
