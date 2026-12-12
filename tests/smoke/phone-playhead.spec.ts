import { devices, expect, test, type CDPSession, type Locator, type Page } from "@playwright/test";
import { resolve } from "node:path";

/** T2-05 (issue #250): on a phone in portrait the playhead is fixed in the middle of the clip area and the timeline scrolls under it (docs/features/timeline-view.md).
 *  Real touch through CDP at iPhone 13 and Pixel 5 emulation: a drag scrubs, play scrolls the content, a pinch keeps the time under the line, a tap selects without seeking. */
const RULER = 30;
const CLIP = resolve("tests/fixtures/longgop.mp4"); // 10 s of real video: playback needs real media

const strip = (d: (typeof devices)[string]) => { const o: Partial<typeof d> = { ...d }; delete o.defaultBrowserType; return o; }; // Chromium runs every project: keep the screen, touch and user agent
for (const [name, device] of [["iPhone 13", strip(devices["iPhone 13"])], ["Pixel 5", strip(devices["Pixel 5"])]] as const) {
  test.describe(name, () => {
    test.use(device);

    test(`${name}: the playhead stays in the centre while dragging, playing and pinching`, async ({ page }, info) => {
      test.skip(info.project.name !== "phone", "phone emulation only");
      test.setTimeout(90_000);
      await page.goto("/");
      await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
      await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 20_000 });
      await page.getByTestId("preview-input").setInputFiles(CLIP);
      await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
      const cv = page.getByTestId("timeline-canvas");
      await expect(page.getByTestId("tl-clip-list").locator("li")).toHaveCount(1, { timeout: 20_000 });
      await expect(cv).toHaveAttribute("data-centre", "1");
      const cdp = await page.context().newCDPSession(page);
      // The import's status line and the auto-fit settle the layout: wait until the canvas box and the zoom read the same on two reads 200 ms apart
      // (a fixed 500 ms was not enough on a loaded runner, and the geometry below is measured once).
      let seen = "";
      await expect.poll(async () => { const b = (await cv.boundingBox())!; const now = `${b.x},${b.y},${b.width},${b.height},${await cv.getAttribute("data-pps")},${await cv.getAttribute("data-gutter")}`; const same = now === seen; seen = now; return same; }, { intervals: [200], timeout: 15_000 }).toBe(true);
      const box = (await cv.boundingBox())!;
      const top = async () => (await cv.boundingBox())!.y; // read fresh before every gesture: a status line can move the panel
      const head = async () => { const b = (await page.locator(".tl-playhead-head").boundingBox())!; return b.x + b.width / 2; };
      const frame = async () => Number(await cv.getAttribute("aria-valuenow"));
      const settled = async () => { let a = await frame(); for (;;) { await page.waitForTimeout(250); const b = await frame(); if (b === a) return b; a = b; } }; // a fling has ended
      const gutter = Number(await cv.getAttribute("data-gutter"));
      const mid = box.x + gutter + Math.round((box.width - gutter) / 2);
      await expect.poll(head).toBeCloseTo(mid, 0); // the line sits in the middle of the clip area at rest

      // Drag the lanes left: later time comes under the line, the line itself does not move.
      const x0 = await head(), f0 = await frame();
      const y = (await top()) + RULER + 30;
      await drag(cdp, [[mid + 120, y], [mid + 60, y], [mid, y], [mid - 60, y]]);
      await expect.poll(frame).toBeGreaterThan(f0);
      expect(Math.abs((await head()) - x0)).toBeLessThanOrEqual(1);
      await settled();
      // The ruler drags the same way (it no longer jumps the playhead to the finger).
      const f1 = await frame();
      const ry = (await top()) + 12;
      await drag(cdp, [[mid - 40, ry], [mid, ry], [mid + 40, ry]]);
      await expect.poll(frame).toBeLessThan(f1);
      expect(Math.abs((await head()) - x0)).toBeLessThanOrEqual(1);
      await settled();

      // Play for 2 s: time moves, the line does not (the content scrolls).
      await page.keyboard.press("Home"); // (the phone bar has no Back to start since the full UX pass) 10 s of clip: start from 0 so 2 s of play never reaches the end
      await expect.poll(frame).toBe(0);
      expect(Math.abs((await head()) - x0)).toBeLessThanOrEqual(1); // a seek moves the content, not the line
      const f2 = await frame();
      await page.getByRole("button", { name: "Play", exact: true }).click();
      await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
      const xs: number[] = [];
      const paints = () => cv.evaluate((c) => ({ full: Number(c.dataset.fullDraws ?? 0), layer: Number(c.dataset.layerDraws ?? 0), blits: Number(c.dataset.blits ?? 0) }));
      await expect.poll(async () => (await paints()).blits, { timeout: 10_000 }).toBeGreaterThan(0); // the first frames of play paint the layer: count from after them, however long they take
      const p0 = await paints();
      for (let i = 0; i < 8; i++) { await page.waitForTimeout(250); xs.push(await head()); }
      const p1 = await paints();
      await page.getByRole("button", { name: "Pause", exact: true }).click();
      // W5-7: playing scrolls by copying a cached layer; the whole timeline is not repainted per frame (2 s at phone zoom stays within the layer).
      expect(p1.blits - p0.blits).toBeGreaterThan(10);
      expect(p1.full - p0.full).toBeLessThanOrEqual(1);
      expect(p1.layer - p0.layer).toBeLessThanOrEqual(1);
      await expect.poll(frame).toBeGreaterThan(f2 + 15); // at least half a second played
      for (const x of xs) expect(Math.abs(x - x0)).toBeLessThanOrEqual(1);
      await settled();

      // Pinch out around a point off the line: the zoom changes, the time under the playhead does not.
      const pps0 = Number(await cv.getAttribute("data-pps")), f3 = await frame();
      await pinch(cdp, mid + 80, (await top()) + RULER + 30, 40, 140);
      await expect.poll(async () => Number(await cv.getAttribute("data-pps"))).toBeGreaterThan(pps0 * 1.5);
      expect(Math.abs((await frame()) - f3)).toBeLessThanOrEqual(1);
      expect(Math.abs((await head()) - x0)).toBeLessThanOrEqual(1);

      // A tap on a clip selects it and leaves the time alone.
      const f4 = await frame();
      await tapClip(page, cdp, { x: box.x, y: await top() }, mid);
      await expect(page.locator('[data-announcer="polite"]')).toContainText("longgop.mp4, V1"); // the clip is described: it was selected
      expect(await frame()).toBe(f4);
    });
  });
}

async function drag(cdp: CDPSession, pts: [number, number][]) {
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: pts[0]![0], y: pts[0]![1] }] });
  for (const [x, y] of pts.slice(1)) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y }] });
  await new Promise((r) => setTimeout(r, 80)); // hold still before lifting: no fling
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

async function pinch(cdp: CDPSession, cx: number, y: number, from: number, to: number) {
  const pts = (d: number) => [{ x: cx - d / 2, y, id: 1 }, { x: cx + d / 2, y, id: 2 }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pts(from) });
  for (let i = 1; i <= 6; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: pts(from + ((to - from) * i) / 6) });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

/** Taps the first clip whose body is visible on the first lane, away from its edges (a tap on a handle would not select by body). */
async function tapClip(page: Page, cdp: CDPSession, box: { x: number; y: number }, mid: number) {
  const y = box.y + RULER + 30;
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: mid + 20, y }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(100);
}

/** The element's box once it has not moved or resized for three animation frames in a row. */
async function settledBox(page: Page, el: Locator) {
  await expect.poll(async () => el.evaluate((n) => new Promise<boolean>((res) => {
    const r = () => { const b = n.getBoundingClientRect(); return `${b.x}|${b.y}|${b.width}|${b.height}`; };
    let last = r(), same = 0;
    const tick = () => { const now = r(); same = now === last ? same + 1 : 0; last = now; if (same >= 3) res(true); else requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  })), { timeout: 15_000 }).toBe(true);
  return (await el.boundingBox())!;
}

test("desktop and a narrow mouse window keep the free playhead: a click on the ruler moves the line to the pointer", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "mouse only");
  for (const width of [1280, 400]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/?sample");
    await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
    const cv = page.getByTestId("timeline-canvas");
    await expect(cv).toHaveAttribute("data-pps", /\d/);
    await expect(cv).toHaveAttribute("data-centre", "");
    // At 400 px the picture panel shrinks (368 -> 276 px) when the first frame is on screen and the empty-canvas hint goes, which moves the timeline
    // up by 92 px (measured, layout-shift entries). Under load that happens after a box read taken at "engine up" and the click lands below the
    // ruler. So wait for the loaded picture, then for the box to stay the same on three frames running.
    await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
    const box = await settledBox(page, cv);
    const [g, pps] = await Promise.all(["data-gutter", "data-pps"].map(async (k) => Number(await cv.getAttribute(k))));
    const x = box.x + g! + 2 * pps!; // 2 s, the view at rest is not scrolled
    await page.mouse.click(x, box.y + 12);
    await expect(cv).toHaveAttribute("aria-valuenow", "60");
    const head = async () => { const h = (await page.locator(".tl-playhead-head").boundingBox())!; return h.x + h.width / 2; };
    await expect.poll(async () => Math.abs((await head()) - x)).toBeLessThanOrEqual(1); // the line follows on the next frame
  }
});
