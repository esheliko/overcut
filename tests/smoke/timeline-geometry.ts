import type { Page } from "@playwright/test";

/** How much wider the canvas's track-header column is than the 48 px the sample-layout coordinates in these specs were written for. */
export async function gutterShift(page: Page): Promise<number> {
  const g = await page.getByTestId("timeline-canvas").getAttribute("data-gutter");
  return Number(g ?? 48) - 48;
}

/** How far right of x = 48 (canvas-local) time 0 is drawn now: the header column's extra width minus the horizontal scroll. On a desktop at rest that is
 *  `gutterShift`; with the phone's centred playhead (T2-05) the scroll is negative while the playhead is near 0:00 (half a viewport of lead), so 0:00 sits under
 *  the centre line. Read it after the last zoom or seek and before the gesture: it is a snapshot of the view. */
export async function originShift(page: Page): Promise<number> {
  const cv = page.getByTestId("timeline-canvas");
  const [g, sx] = await Promise.all([cv.getAttribute("data-gutter"), cv.getAttribute("data-scrollx")]);
  return Number(g ?? 48) - 48 - Number(sx ?? 0);
}

/** Whether the timeline runs the phone's centred playhead (T2-05): the line is fixed and the content moves under it, so a tap on the ruler does not seek. */
export async function centred(page: Page): Promise<boolean> {
  return (await page.getByTestId("timeline-canvas").getAttribute("data-centre")) === "1";
}

/** Puts the playhead at `sec` the way a phone does with the centred playhead: one touch drag along the ruler, which scrolls the content under the line
 *  (a drag to the left brings later time under it). At rest the scroll is derived from the playhead, so the time under the line is `frame / fps` before the drag
 *  and the drag length is exact. Ends still for a moment before lifting, so there is no fling. */
export async function scrubTo(page: Page, sec: number, fps = 30): Promise<void> {
  const cv = page.getByTestId("timeline-canvas");
  const b = (await cv.boundingBox())!;
  const [g, pps, now] = await Promise.all(["data-gutter", "data-pps", "aria-valuenow"].map(async (k) => Number(await cv.getAttribute(k))));
  const mid = b.x + g! + Math.round((b.width - g!) / 2), y = b.y + 12, dx = (sec - now! / fps) * pps!;
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", x: number) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
  const x0 = mid + dx / 2; // centred on the line, so the whole drag stays on the canvas
  await touch("touchStart", x0);
  for (let k = 1; k <= 10; k++) await touch("touchMove", x0 - (dx * k) / 10);
  await page.waitForTimeout(80);
  await touch("touchEnd", x0 - dx);
  await cdp.detach();
}
