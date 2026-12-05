import { expect, test, type Page } from "@playwright/test";

/** T2-06 (docs/m2/ux-r16-brief.md "Still open"): the marker list, a real gap selection, ripple trims that drive the preview frame, and waveform ink per kind.
 *  Desktop (mouse) and phone (touch, centred playhead). Sample project: V1 has clips at [0, 3] s and [4.25, 10.75] s, so the first gap is [3, 4.25] s. */
const RULER = 30, LANE = 60;
const live = (page: Page) => page.locator('[data-announcer="polite"]');
const cv = (page: Page) => page.getByTestId("timeline-canvas");
const more = async (page: Page, id: string) => { await page.getByTestId("tl-more").click(); await page.getByTestId(id).click(); };
async function open(page: Page, magnetic = true) {
  if (!magnetic) await page.addInitScript(() => localStorage.setItem("overcut.magnetic", "off"));
  await page.goto("/?sample");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await expect(cv(page)).toHaveAttribute("data-pps", /\d/);
}
/** Screen point of time `sec` on lane `lane` (reads the canvas's own zoom and scroll, so it works with the centred playhead too). */
async function at(page: Page, sec: number, lane: number) {
  const c = cv(page), b = (await c.boundingBox())!;
  const [g, pps, sx] = await Promise.all(["data-gutter", "data-pps", "data-scrollx"].map(async (k) => Number(await c.getAttribute(k))));
  return { x: b.x + g! + sec * pps! - sx!, y: b.y + RULER + lane * LANE + LANE / 2 };
}
const frame = async (page: Page) => Number(await cv(page).getAttribute("aria-valuenow"));

test("the marker list: every marker with its time; jump, rename and delete from it, by keyboard and touch", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  if (process.env.W5_SHOTS && !phone) await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  await more(page, "tl-marker-add");
  await expect(live(page)).toContainText("Marker added");
  await cv(page).focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press("Shift+ArrowRight"); // three seconds on
  await expect.poll(() => frame(page)).toBe(90);
  await more(page, "tl-marker-add");
  await page.getByTestId("tl-more").click();
  await expect(page.getByTestId("tl-marker-list")).not.toHaveAttribute("aria-disabled", "true");
  await page.getByTestId("tl-marker-list").click();
  const list = page.getByTestId("marker-list");
  await expect(list).toBeVisible();
  await expect(list.getByTestId("marker-row")).toHaveCount(2);
  await expect(list.getByTestId("marker-jump").first()).toContainText("00:00:00");
  await expect(list.getByTestId("marker-jump").nth(1)).toContainText("00:03:00");
  await expect(list.getByTestId("marker-jump").first()).toContainText("Marker 1"); // W5-5: numbered, not all "Marker"
  await expect(list.getByTestId("marker-jump").nth(1)).toContainText("Marker 2");
  // W5-5: on touch a Jump closes the list (it covers the timeline); mouse and keyboard keep it open to jump on.
  const reopen = async () => {
    if (!phone) return;
    await expect(list).toHaveCount(0);
    await page.getByTestId("tl-more").click();
    await page.getByTestId("tl-marker-list").click();
    await expect(list).toBeVisible();
  };
  if (process.env.W5_SHOTS) await page.screenshot({ path: `${process.env.W5_SHOTS}/marker-list-${phone ? "phone" : "desktop"}.png` }); // review screenshots (W5_SHOTS=<dir>)
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running")); // measure the settled list: mid-open rows read 43.99997 px (as in markers.spec.ts)
  const b = (await list.boundingBox())!;
  expect(b.x + b.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  if (phone) for (const id of ["marker-jump", "marker-rename", "marker-list-delete"]) expect((await list.getByTestId(id).first().boundingBox())!.height).toBeGreaterThanOrEqual(44);
  // Jump: the first row (focused on open); the keyboard moves between rows.
  await expect(list.getByTestId("marker-jump").first()).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(() => frame(page)).toBe(0);
  await reopen();
  await page.keyboard.press("ArrowDown");
  await expect(list.getByTestId("marker-jump").nth(1)).toBeFocused();
  await list.getByTestId("marker-jump").nth(1).click();
  await expect.poll(() => frame(page)).toBe(90);
  await reopen();
  // Rename the second in place.
  await list.getByTestId("marker-rename").nth(1).click();
  await list.getByTestId("marker-list-input").fill("Chorus");
  await page.keyboard.press("Enter");
  await expect(live(page)).toContainText("Marker changed");
  await expect(list.getByTestId("marker-jump").nth(1)).toContainText("Chorus");
  // Delete the first: one row left, focus stays in the list. Escape closes.
  await list.getByTestId("marker-list-delete").first().click();
  await expect(live(page)).toContainText("Marker deleted");
  await expect(list.getByTestId("marker-row")).toHaveCount(1);
  await expect(list.getByTestId("marker-jump").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("Show first gap selects the gap; Delete closes it; a tap on the black picks it too", async ({ page }) => {
  await open(page, false);
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("button", { name: "Show first gap" }).click();
  await expect(cv(page)).toHaveAttribute("data-gap", "3.000-4.250");
  await page.keyboard.press("Delete");
  await expect(live(page)).toContainText("Closed the gap");
  await expect(cv(page)).toHaveAttribute("data-gap", "");
  await expect(page.getByTestId("tl-clip-list").locator("li").nth(1)).toContainText("0:03.00"); // the next clip moved up to where the gap began
  // The next gap of V1 starts at 9.5 s now (the second clip is 6.5 s long): tap in the middle of it.
  await cv(page).focus();
  for (let i = 0; i < 6; i++) await page.keyboard.press("Shift+ArrowRight"); // bring 9.9 s on screen (the phone's centred playhead shows about 8 s)
  const p = await at(page, 9.9, 0);
  if (test.info().project.name === "phone") await page.touchscreen.tap(p.x, p.y); else await page.mouse.click(p.x, p.y);
  await expect(cv(page)).toHaveAttribute("data-gap", /^9\.500-/);
  await expect(live(page)).toContainText("Gap selected");
  await page.keyboard.press("Escape");
});

test("a ripple trim drives the preview frame like a plain trim", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  await open(page);
  await page.getByTestId("tl-tool").click();
  await page.getByTestId("tl-tool-ripple").click();
  const c = await at(page, 1.5, 0);
  if (phone) { await page.touchscreen.tap(c.x, c.y); } else await page.mouse.click(c.x, c.y); // select the first clip: its handles are up
  const e = await at(page, 3, 0);
  const x = e.x - 4;
  if (phone) {
    const cdp = await page.context().newCDPSession(page);
    const t = (type: "touchStart" | "touchMove" | "touchEnd", px: number) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: px, y: e.y }] });
    await t("touchStart", x);
    for (let i = 1; i <= 4; i++) await t("touchMove", x - i * 8);
    await expect(cv(page)).toHaveAttribute("data-trim-frame", /^\d+$/);
    const f = Number(await cv(page).getAttribute("data-trim-frame"));
    expect(f).toBeGreaterThan(30); // inside the first clip, before its old end (frame 89)
    expect(f).toBeLessThan(89);
    await t("touchEnd", x);
  } else {
    await page.mouse.move(x, e.y);
    await page.mouse.down();
    for (let i = 1; i <= 4; i++) await page.mouse.move(x - i * 8, e.y);
    await expect(cv(page)).toHaveAttribute("data-trim-frame", /^\d+$/);
    const f = Number(await cv(page).getAttribute("data-trim-frame"));
    expect(f).toBeGreaterThan(30);
    expect(f).toBeLessThan(89);
    await page.mouse.up();
  }
  await expect(cv(page)).toHaveAttribute("data-trim-frame", ""); // released: the preview goes back to the playhead
});
