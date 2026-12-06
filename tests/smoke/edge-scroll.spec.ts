import { expect, test } from "@playwright/test";

/** Edge auto-scroll (M2): holding a drag near an edge of the timeline scrolls it, and the clip keeps following. */
test("mouse: a drag held at the left edge scrolls the timeline back", async ({ page }, info) => {
  test.skip(info.project.name === "phone", "mouse drag");
  await page.goto("/?sample");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  const canvas = page.getByTestId("timeline-canvas");
  await page.getByRole("slider", { name: "Playhead position" }).press("End"); // the playhead stays in view when zooming (M1), so it sits at the end for the zoomed view to scroll
  await canvas.focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press("+"); // zoomed in: the content is wider than the canvas
  // Wait until the three zoom steps have all landed (the same scroll on two reads in a row): on a loaded runner a late "+" moved the view on
  // after `s0` was taken, which read as the edge scroll going the wrong way (issue #406).
  let last = -1;
  await expect.poll(async () => { const s = Number(await canvas.getAttribute("data-scrollx")); const settled = s === last && s > 100; last = s; return settled; }, { intervals: [250] }).toBe(true);
  const s0 = Number(await canvas.getAttribute("data-scrollx"));
  const box = (await canvas.boundingBox())!;
  // Positions on screen, from the lanes' left edge (the zoomed view is scrolled, so time 0 is far off to the left).
  const g = Number(await canvas.getAttribute("data-gutter"));
  const y = box.y + 30 + 26;
  await page.mouse.move(box.x + g + 300, y);
  await page.mouse.down();
  await page.mouse.move(box.x + g + 250, y, { steps: 4 });
  await page.mouse.move(box.x + g + 8, y, { steps: 8 }); // into the left edge zone, then hold
  await expect.poll(async () => Number(await canvas.getAttribute("data-scrollx")), { timeout: 5000 }).toBeLessThan(s0 - 100);
  await page.mouse.up();
});
