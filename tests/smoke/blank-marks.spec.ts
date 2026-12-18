import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

/**
 * M5 lane AG (Eshel, APK 3): blank space between, before or after the videos, and marking moments while the video plays.
 * Blank: the desktop toolbar's Blank / the phone's More > Blank space puts a 2 s black clip at the playhead (the clip under it is split, its sound too),
 * and one undo takes it all back, the picture in the bin included. Mark: the timeline bar's Mark drops a marker on the playing frame without pausing;
 * More > Remove all markers clears them in one step. `AG_SHOTS=<dir>` saves screenshots.
 */
const CLIP = resolve("crates/media/tests/fixtures/flash_click.mp4"); // 320x180, 3 s, with sound

type Store = { getState(): { playhead: number; project: { media: { name: string }[]; sequences: { markers?: { time: number }[]; frame_rate: { num: number; den: number }; tracks: { kind: string; clips: { start: number; duration: number; media: string }[] }[] }[] } }; setPlayhead(f: number): void; undo(): Promise<unknown> };

async function boot(page: Page, phone: boolean): Promise<void> {
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  if (phone && (await page.getByRole("button", { name: "Close panel" }).isVisible())) await page.getByRole("button", { name: "Close panel" }).click();
}

/** Each track as [start, end] in frames (30 fps), with "B" for the blank picture. */
const layout = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as { __overcutStore: Store }).__overcutStore.getState();
  const q = s.project.sequences[0]!, fr = (705_600_000 * q.frame_rate.den) / q.frame_rate.num;
  const blank = new Set((s.project.media as { id?: string; name: string }[]).filter((m) => m.name === "Blank.png").map((m) => m.id));
  return q.tracks.filter((t) => t.clips.length > 0).map((t) => t.clips.map((c) => [Math.round(c.start / fr), Math.round((c.start + c.duration) / fr), blank.has(c.media) ? "B" : ""]));
});

test("blank space: at the playhead, splitting the clip and its sound; one undo takes it back", async ({ page }, info) => {
  test.setTimeout(90_000);
  const phone = info.project.name === "phone";
  await boot(page, phone);
  await page.evaluate(() => (window as unknown as { __overcutStore: Store }).__overcutStore.setPlayhead(30));
  if (phone) {
    await page.getByTestId("strip-more").click();
    await page.getByTestId("strip-more-menu").getByTestId("strip-blank").click();
  } else await page.getByTestId("tl-blank-btn").click();
  await expect.poll(() => layout(page), { timeout: 15_000 }).toEqual([[[0, 30, ""], [30, 90, "B"], [90, 150, ""]], [[0, 30, ""], [90, 150, ""]]]);
  await expect(page.locator('[data-announcer="polite"]')).toContainText("Added 2 s of blank space");
  if (process.env.AG_SHOTS) await page.screenshot({ path: `${process.env.AG_SHOTS}/blank-${phone ? "p" : "d"}${page.viewportSize()!.width}.png` });
  const undo = phone ? page.getByTestId("pb-undo-btn") : page.locator(".tl-bar button.tl-undo").first();
  if (!phone) { // the blank is selected, so Details offers its colours; blue swaps the clip's picture in one undo step
    await page.getByTestId("blank-colour-blue").click();
    const names = () => page.evaluate(() => { const p = (window as unknown as { __overcutStore: Store }).__overcutStore.getState().project as unknown as { media: { id: string; name: string }[]; sequences: { tracks: { clips: { media: string }[] }[] }[] }; return p.sequences[0]!.tracks[0]!.clips.map((c) => p.media.find((m) => m.id === c.media)!.name); });
    await expect.poll(names, { timeout: 15_000 }).toEqual(["flash_click.mp4", "Blank blue.png", "flash_click.mp4"]);
    await expect(page.getByTestId("blank-colour-blue")).toHaveAttribute("aria-checked", "true");
    await undo.click();
    await expect.poll(names).toEqual(["flash_click.mp4", "Blank.png", "flash_click.mp4"]);
  }
  await undo.click();
  await expect.poll(() => layout(page)).toEqual([[[0, 90, ""]], [[0, 90, ""]]]);
  expect(await page.evaluate(() => (window as unknown as { __overcutStore: Store }).__overcutStore.getState().project.media.some((m) => m.name === "Blank.png")), "the blank's picture goes with the same undo").toBe(false);
});

test("Mark while playing: each tap marks the frame on screen without pausing; Remove all markers clears them", async ({ page }, info) => {
  test.setTimeout(90_000);
  const phone = info.project.name === "phone";
  await boot(page, phone);
  const mark = page.getByTestId("tl-mark");
  await expect(mark).toBeVisible();
  await expect(mark).toContainText("Mark");
  if (phone) expect((await mark.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
  const ph = () => page.evaluate(() => (window as unknown as { __overcutStore: Store }).__overcutStore.getState().playhead);
  await page.locator(".player-bar .play").click();
  await expect.poll(ph, { timeout: 20_000 }).toBeGreaterThan(5);
  const windows: [number, number][] = [];
  for (let i = 0; i < 3; i++) {
    const before = await ph();
    await mark.click();
    windows.push([before, await ph()]);
    await expect.poll(ph, { timeout: 10_000 }).toBeGreaterThan(before + 8);
  }
  await expect(page.locator(".player-bar .play"), "marking never pauses").toHaveAttribute("aria-label", "Pause");
  await page.locator(".player-bar .play").click();
  const marks = await page.evaluate(() => { const q = (window as unknown as { __overcutStore: Store }).__overcutStore.getState().project.sequences[0]!; const fr = (705_600_000 * q.frame_rate.den) / q.frame_rate.num; return (q.markers ?? []).map((m) => Math.round(m.time / fr)); });
  expect(marks.length).toBe(3);
  // Each mark sits on a frame the player showed between the moment before the tap and the moment after it (within a frame).
  marks.forEach((f, i) => { expect(f).toBeGreaterThanOrEqual(windows[i]![0] - 1); expect(f).toBeLessThanOrEqual(windows[i]![1] + 1); });
  if (process.env.AG_SHOTS) await page.screenshot({ path: `${process.env.AG_SHOTS}/marks-${phone ? "p" : "d"}${page.viewportSize()!.width}.png` });
  await page.getByTestId("tl-more").click();
  await page.getByTestId("tl-markers-clear").click();
  await expect.poll(() => page.evaluate(() => ((window as unknown as { __overcutStore: Store }).__overcutStore.getState().project.sequences[0]!.markers ?? []).length)).toBe(0);
  await expect(page.locator('[data-announcer="polite"]')).toContainText("3 markers removed");
});

/** A second copy of the clip right after the first (3-6 s), so the first has a neighbour that holds it back. */
const second = (page: Page) => page.evaluate(async () => {
  const st = (window as unknown as { __overcutStore: Store & { apply(ops: unknown[]): Promise<unknown> } }).__overcutStore;
  const q = st.getState().project.sequences[0]! as unknown as { tracks: { id: string; kind: string; clips: { id: string; start: number; duration: number; media: string }[] }[] };
  const v = q.tracks.find((t) => t.kind === "video")!, c = v.clips[0]!;
  await st.apply([{ op: "insert_clip", track: v.id, clip: { id: "ab".repeat(16), media: c.media, start: c.start + c.duration, source_in: 0, duration: c.duration } }]);
});

test("space with Magnetic on: a drag held back by the next clip offers Add space; the clip menu / phone More add space before or after", async ({ page }, info) => {
  test.setTimeout(90_000);
  const phone = info.project.name === "phone";
  await boot(page, phone);
  await second(page);
  await expect.poll(() => layout(page)).toEqual([[[0, 90, ""], [90, 180, ""]], [[0, 90, ""]]]);
  if (phone) { // a finger drag scrolls on a phone, so the door is the clip's More
    await page.evaluate(() => { const st = (window as unknown as { __overcutStore: Store & { setSelection(s: Set<string>): void } }).__overcutStore; st.setSelection(new Set(["ab".repeat(16)])); });
    await page.getByTestId("strip-more").click();
    await page.getByTestId("strip-more-menu").getByTestId("strip-spaceBefore").click();
    await expect.poll(() => layout(page), { timeout: 15_000 }).toEqual([[[0, 90, ""], [90, 150, "B"], [150, 240, ""]], [[0, 90, ""]]]);
    return;
  }
  const cv = page.getByTestId("timeline-canvas"), box = (await cv.boundingBox())!;
  const gut = Number(await cv.getAttribute("data-gutter")), pps = Number(await cv.getAttribute("data-pps")), sx = Number(await cv.getAttribute("data-scrollx"));
  const X = (sec: number) => box.x + gut + sec * pps - sx, y = box.y + 60;
  await page.mouse.move(X(1.5), y);
  await page.mouse.down();
  for (let k = 1; k <= 8; k++) await page.mouse.move(X(1.5) + k * Math.max(5, (0.9 * pps) / 8), y); // ~0.9 s right: no room, short of the next clip's middle
  await page.mouse.up();
  // Eshel 12-14: the held-back drag itself opens the gap (a blank of about the dragged 0.9 s before the clip), one undo step.
  await expect.poll(async () => { const c = (await layout(page))[0]![0]!; return c[2] === "B" ? (c[1] as number) - (c[0] as number) : 0; }, { timeout: 15_000 }).toBeGreaterThan(22);
  const opened = await layout(page);
  expect((opened[0]![0]![1] as number) - (opened[0]![0]![0] as number), "about 0.9 s of space").toBeLessThan(32);
  if (process.env.AG_SHOTS) await page.screenshot({ path: `${process.env.AG_SHOTS}/gap-drag-d1280.png` });
  await page.keyboard.press("Control+z");
  await expect.poll(() => layout(page), { timeout: 15_000 }).toEqual([[[0, 90, ""], [90, 180, ""]], [[0, 90, ""]]]);
  const sx2 = Number(await cv.getAttribute("data-scrollx")), pps2 = Number(await cv.getAttribute("data-pps"));
  await page.mouse.click(box.x + gut + 4.5 * pps2 - sx2, y, { button: "right" });
  await page.getByTestId("tl-clip-spaceAfter").click();
  await expect.poll(() => layout(page), { timeout: 15_000 }).toEqual([[[0, 90, ""], [90, 180, ""], [180, 240, "B"]], [[0, 90, ""]]]); // after the clip at 3-6 s
});
