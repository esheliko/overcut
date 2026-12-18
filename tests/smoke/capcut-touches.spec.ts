import { expect, test, type CDPSession, type Page } from "@playwright/test";
import { resolve } from "node:path";

/**
 * CapCut touches (docs/features/timeline-view.md "Playhead detent", docs/features/clip-transform.md): with real touch (CDP) on a phone,
 * a slow drag of the timeline holds a cut on the centred playhead until the finger moves past the snap distance, and the Volume slider sticks at 100.
 */
const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4");
const TICKS = 705_600_000;
type Seq = { frame_rate: { num: number; den: number }; tracks: { kind: string; clips: { id: string; start: number; duration: number }[] }[] };
type Hook = { __overcutStore: { getState(): { project: { sequences: Seq[] } | null }; setSelection(s: Set<string>): void; setPlayhead(f: number): void } };

async function drag(cdp: CDPSession, pts: [number, number][]) {
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: pts[0]![0], y: pts[0]![1] }] });
  for (const [x, y] of pts.slice(1)) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y }] });
  await new Promise((r) => setTimeout(r, 80)); // hold still before lifting: no fling
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}
const steps = (x0: number, x1: number, y: number, n = 8): [number, number][] => Array.from({ length: n + 1 }, (_, i) => [x0 + ((x1 - x0) * i) / n, y]);

async function twoClips(page: Page) {
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.getByTestId("preview-input").setInputFiles([CLIP, CLIP]);
  await expect.poll(() => page.evaluate(() => (window as unknown as Hook).__overcutStore.getState().project?.sequences[0]?.tracks.filter((t) => t.kind === "video").flatMap((t) => t.clips).length ?? 0), { timeout: 30_000 }).toBe(2);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  await page.evaluate(() => (window as unknown as Hook).__overcutStore.setSelection(new Set()));
  await page.waitForTimeout(500);
}

test("a slow timeline drag holds the cut on the centred playhead, then lets go", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "touch, centred playhead");
  await twoClips(page);
  const cv = page.getByTestId("timeline-canvas");
  await expect(cv).toHaveAttribute("data-centre", "1");
  const { cutSec, fps } = await page.evaluate(() => {
    const q = (window as unknown as Hook).__overcutStore.getState().project!.sequences[0]!;
    const c = q.tracks.find((t) => t.kind === "video")!.clips[0]!;
    return { cutSec: (c.start + c.duration) / 705_600_000, fps: q.frame_rate.num / q.frame_rate.den };
  });
  void TICKS;
  const pps = Number(await cv.getAttribute("data-pps")), gutter = Number(await cv.getAttribute("data-gutter"));
  const cutFrame = Math.round(cutSec * fps);
  // Park the playhead 30 px before the cut, then drag the lanes 27 px left: the line would stop 3 px short of the cut, and the cut holds instead.
  await page.evaluate((f) => (window as unknown as Hook).__overcutStore.setPlayhead(f), Math.round((cutSec - 30 / pps) * fps));
  await page.waitForTimeout(300);
  const frame = async () => Number(await cv.getAttribute("aria-valuenow"));
  expect(cutFrame - (await frame())).toBeGreaterThan(0);
  const b = (await cv.boundingBox())!, y = b.y + 30 + 30, x = b.x + gutter + (b.width - gutter) * 0.7;
  const cdp = await page.context().newCDPSession(page);
  await drag(cdp, steps(x, x - 27, y));
  await expect.poll(frame).toBe(cutFrame);
  // 20 px further: past the snap distance, the content follows the finger again.
  await drag(cdp, steps(x, x - 20, y));
  await expect.poll(frame).toBeGreaterThan(cutFrame);
});

test("the Volume slider sticks at 100 under a finger, and moves on past it", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "touch");
  await twoClips(page);
  await page.evaluate(() => {
    const s = (window as unknown as Hook).__overcutStore;
    s.setSelection(new Set([s.getState().project!.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!.id]));
  });
  await page.getByTestId("strip-volume").tap();
  const slider = page.getByTestId("audio-slider-volume");
  await expect(slider).toBeVisible();
  await page.waitForTimeout(400); // the sheet's height transition
  await expect(slider).toHaveValue("100");
  const r = (await slider.boundingBox())!, y = r.y + r.height / 2, x = r.x + r.width / 2;
  const cdp = await page.context().newCDPSession(page);
  // Out to +40 px, then back to 1 % of the track past the start: without the detent that reads 102.
  await drag(cdp, [...steps(x, x + 40, y, 5), ...steps(x + 40, x + r.width * 0.01, y, 5)]);
  await expect(slider).toHaveValue("100");
  await drag(cdp, steps(x, x + r.width * 0.15, y, 6));
  await expect.poll(async () => Number(await slider.inputValue())).toBeGreaterThan(110);
});
