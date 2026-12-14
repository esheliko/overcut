import { devices, expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { originShift } from "./timeline-geometry";
import { stripTool } from "./phone-tools"; // M5 B0-13: Edit, Crop, Replace, Extend, Detach, Group and Keyframe open from the strip's More

/**
 * W5-3: on a phone, several clips are selected by touch alone ("Select several" in the timeline's More menu, then a tap per clip), grouped with the
 * strip's Group, and moved together with a long press and drag. iPhone 13 emulation, real touch through CDP; no keyboard after the setup.
 */
const WITH_SOUND = resolve("crates/media/tests/fixtures", "flash_click.mp4"); // 3 s, picture + sound
const TPS = 705_600_000;
interface Clip { id: string; start: number; group?: string }
type Hook = { __overcut: { session: { editing: { project(): Promise<{ sequences: { tracks: { kind: string; clips: Clip[] }[] }[] }> } } } };
const clips = async (page: Page) => (await page.evaluate(async () => (await (window as unknown as Hook).__overcut.session.editing.project()))).sequences[0]!.tracks.flatMap((t) => t.clips);
const d = { ...devices["iPhone 13"] } as Partial<(typeof devices)[string]>;
delete d.defaultBrowserType; // Chromium runs every project: keep the screen, touch and user agent
test.use(d);

test("iPhone 13: Select several, tap three clips, Group, move them together by touch", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "phone emulation only");
  test.setTimeout(90_000);
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.getByTestId("media-input").setInputFiles(WITH_SOUND);
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  const canvas = page.getByTestId("timeline-canvas");
  const selected = page.getByTestId("tl-clip-list").locator("li", { hasText: "selected" });
  // Setup only: two more copies after the first (the selection under test is made by touch below).
  await page.keyboard.press("Alt+g");
  await page.touchscreen.tap((await canvas.boundingBox())!.x + 48 + (await originShift(page)) + 20, (await canvas.boundingBox())!.y + 60);
  for (let k = 2; k <= 3; k++) { await page.keyboard.press("ControlOrMeta+d"); await expect.poll(async () => (await clips(page)).length).toBe(2 * k); }
  let pps = 0;
  const settle = () => expect.poll(async () => { const a = Number(await canvas.getAttribute("data-pps")); await page.waitForTimeout(150); pps = Number(await canvas.getAttribute("data-pps")); return a === pps && pps > 0; }).toBe(true);
  await settle();
  const box = (await canvas.boundingBox())!;
  let left = box.x + 48 + (await originShift(page));
  const v1 = box.y + 60;
  for (let i = 0; i < 8 && left + 8.5 * pps > box.x + box.width - 4; i++) { await page.keyboard.press("-"); await settle(); left = box.x + 48 + (await originShift(page)); } // setup: all three clips on screen
  const x = (sec: number) => left + sec * pps;
  await page.keyboard.press("Escape"); // setup: nothing selected
  await expect(selected).toHaveCount(0);

  // 1. More > Select several (a switch: the menu stays open to show it is on), then close the menu.
  await page.getByTestId("tl-more").click();
  await page.getByTestId("tl-multi-row").click();
  await expect(page.getByTestId("tl-multi-row")).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape").catch(() => undefined);
  // An empty stretch of the toolbar: between More and Fit (device run 1: the grab bar no longer lies over the toolbar; M5 lane AG, stale since: Mark
  // now sits after Split, so a fixed two-thirds point landed on More and opened it again).
  const more = (await page.getByTestId("tl-more").boundingBox())!, fit = (await page.getByTestId("tl-fit").boundingBox())!;
  await page.touchscreen.tap((more.x + more.width + fit.x) / 2, box.y - 24).catch(() => undefined);
  await expect(page.getByTestId("tl-more-menu")).toHaveCount(0);

  // 2. Three taps, three clips (each with its sound); a second tap takes one out, a third puts it back; empty space keeps the selection.
  for (const s of [1.5, 4.5, 7.5]) await page.touchscreen.tap(x(s), v1); // the middle of each clip; the trim handles of the selected ones rest in this mode
  await expect(selected).toHaveCount(6);
  await page.touchscreen.tap(x(4.5), v1);
  await expect(selected).toHaveCount(4);
  await page.waitForTimeout(400);
  await page.touchscreen.tap(x(4.5), v1);
  await expect(selected).toHaveCount(6);
  await page.touchscreen.tap(Math.min(x(9) + 6, box.x + box.width - 4), v1); // empty space after the last clip
  await expect(selected).toHaveCount(6);
  if (process.env.W5_SHOTS) await page.screenshot({ path: `${process.env.W5_SHOTS}/multi-select-phone.png` }); // review screenshot (W5_SHOTS=<dir>)

  // 3. Group from the strip, then move the group 1 s later with a long press and drag.
  await stripTool(page, "group");
  await expect.poll(async () => new Set((await clips(page)).map((c) => c.group ?? "")).size).toBe(1);
  const before = (await clips(page)).map((c) => c.start).sort((a, b) => a - b);
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", px: number) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: px, y: v1 }] });
  await touch("touchStart", x(4.5));
  await page.waitForTimeout(600);
  for (let k = 1; k <= 8; k++) await touch("touchMove", x(4.5) + (pps * k) / 8);
  await touch("touchEnd", x(5.5));
  await expect.poll(async () => (await clips(page)).map((c) => c.start).sort((a, b) => a - b)[0]).toBeGreaterThan(TPS / 2);
  const after = (await clips(page)).map((c) => c.start).sort((a, b) => a - b);
  const shift = after[0]! - before[0]!;
  expect(after.map((s, i) => s - before[i]!)).toEqual(after.map(() => shift)); // every member moved by the same amount
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});
