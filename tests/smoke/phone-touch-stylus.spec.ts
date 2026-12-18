import { devices, expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { originShift } from "./timeline-geometry";

/**
 * M5 lane C (touch, stylus, palm rejection), iPhone 13 emulation: (1) a selected clip whose end is off screen gets an edge button that brings the
 * end in reach (B0-5); (2) a long press and drag on a main-track clip collapses the main track to equal slots and dropping on another slot is ONE
 * reorder (B0-15); (3) a pen trims an edge at once, a touch beside the pen does nothing, and fingers work again after the grace (MB-08).
 */
const WITH_SOUND = resolve("crates/media/tests/fixtures", "flash_click.mp4"); // 3 s, picture + sound
interface Clip { id: string; start: number; duration?: number; group?: string }
type Hook = { __overcut: { session: { editing: { project(): Promise<{ sequences: { tracks: { kind: string; clips: Clip[] }[] }[] }> } } } };
const clips = async (page: Page) => (await page.evaluate(async () => (await (window as unknown as Hook).__overcut.session.editing.project()))).sequences[0]!.tracks.flatMap((t) => t.clips);
const d = { ...devices["iPhone 13"] } as Partial<(typeof devices)[string]>;
delete d.defaultBrowserType;
test.use(d);

async function open(page: Page, copies: number) {
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.getByTestId("media-input").setInputFiles(WITH_SOUND);
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  const canvas = page.getByTestId("timeline-canvas");
  if (copies > 1) {
    await page.keyboard.press("Alt+g"); // setup: no magnetic gap closing, so duplicates sit after each other
    const b = (await canvas.boundingBox())!;
    await page.touchscreen.tap(b.x + 48 + (await originShift(page)) + 20, b.y + 60);
    for (let k = 2; k <= copies; k++) { await page.keyboard.press("ControlOrMeta+d"); await expect.poll(async () => (await clips(page)).length).toBe(2 * k); }
  }
  return canvas;
}
const settle = async (page: Page) => {
  const cv = page.getByTestId("timeline-canvas");
  await expect.poll(async () => { const a = await cv.getAttribute("data-pps"); await page.waitForTimeout(150); return a === (await cv.getAttribute("data-pps")); }).toBe(true);
};

test("phone: a selected clip's off-screen end gets an edge button; one tap brings the end into reach", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "phone emulation only");
  test.setTimeout(90_000);
  const canvas = await open(page, 1);
  await page.keyboard.press("Escape");
  await expect(canvas).toHaveAttribute("data-cues", "");
  for (let i = 0; i < 12 && !(await canvas.getAttribute("data-cues"))?.includes("right"); i++) { // zoom in until the end runs off the right edge
    await page.keyboard.press("+"); await settle(page);
    const b = (await canvas.boundingBox())!;
    if (i === 0) await page.touchscreen.tap(b.x + b.width / 2 + 40, b.y + 60); // select the clip that starts at the centre line
  }
  await expect(canvas).toHaveAttribute("data-cues", /right/);
  const b = (await canvas.boundingBox())!;
  const before = Number(await canvas.getAttribute("data-scrollx"));
  await page.touchscreen.tap(b.x + b.width - 22, b.y + 30 + 30); // the 44 px button, at its lane
  await expect.poll(async () => Number(await canvas.getAttribute("data-scrollx"))).toBeGreaterThan(before);
  await expect(canvas).not.toHaveAttribute("data-cues", /right/); // the end is on screen: the handle is reachable
  await page.screenshot({ path: process.env.M5_SHOTS ? `${process.env.M5_SHOTS}/trim-cue-phone.png` : "/tmp/trim-cue-phone.png" });
});

test("phone: long press then drag on a main-track clip collapses the track to slots; dropping on another slot is one reorder", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "phone emulation only");
  test.setTimeout(90_000);
  const canvas = await open(page, 3);
  await page.keyboard.press("Escape");
  await settle(page);
  const box = (await canvas.boundingBox())!, gut = Number(await canvas.getAttribute("data-gutter")), pps = Number(await canvas.getAttribute("data-pps"));
  const left = box.x + 48 + (await originShift(page));
  const v1 = box.y + 60;
  const first = (await clips(page)).filter((c) => !c.group || true).sort((a, b) => a.start - b.start);
  const order = (list: Clip[]) => list.map((c) => c.id);
  const startIds = order(first);
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", x: number, y = v1) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
  const x1 = left + 1.5 * pps; // the middle of the first clip (3 s each, back to back at the start of the sample layout)
  await touch("touchStart", x1);
  await page.waitForTimeout(500);
  for (let k = 1; k <= 6; k++) await touch("touchMove", x1 + k * 4);
  await expect(canvas).toHaveAttribute("data-reorder", /^0>/); // collapsed: carrying slot 0
  await page.screenshot({ path: process.env.M5_SHOTS ? `${process.env.M5_SHOTS}/reorder-collapse-phone.png` : "/tmp/reorder-collapse-phone.png" });
  const slotW = Math.min(96, (box.width - gut - 12) / 3);
  const landing = box.x + gut + 6 + slotW * 2.5; // the third slot
  await touch("touchMove", x1 + 70); // lane AJ: the slot under the finger decides only after a drag of 56 px or more (a shorter push right opens space)
  for (let k = 1; k <= 8; k++) await touch("touchMove", x1 + 70 + ((landing - x1 - 70) * k) / 8);
  await expect(canvas).toHaveAttribute("data-reorder", "0>2");
  await touch("touchEnd", landing);
  await expect(canvas).toHaveAttribute("data-reorder", "");
  await expect.poll(async () => order((await clips(page)).sort((a, b) => a.start - b.start)).join()).not.toBe(startIds.join());
  const after = (await clips(page)).sort((a, b) => a.start - b.start);
  expect(after.length).toBe(first.length);
  await page.keyboard.press("ControlOrMeta+z"); // ONE undo step puts it back
  await expect.poll(async () => order((await clips(page)).sort((a, b) => a.start - b.start)).join()).toBe(startIds.join());
});

test("phone: a pen trims an edge at once; a touch beside the pen (a palm) does nothing, and fingers work again after the grace", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "phone emulation only");
  test.setTimeout(90_000);
  const canvas = await open(page, 1);
  const b = (await canvas.boundingBox())!;
  await settle(page);
  const left = b.x + 48 + (await originShift(page)), pps = Number(await canvas.getAttribute("data-pps")), y = b.y + 60;
  await page.touchscreen.tap(left + 1.5 * pps, y); // select the clip
  const sizeOf = async () => (await clips(page)).map((c) => c.duration ?? 0).sort()[0]!;
  const len0 = await sizeOf();
  const fire = (type: string, x: number, o: { pointerType: string; id: number; w?: number }) => page.evaluate(([t, px, py, opts]) => {
    const el = document.querySelector('[data-testid="timeline-canvas"]')!;
    el.dispatchEvent(new PointerEvent(t as string, { bubbles: true, cancelable: true, pointerId: (opts as { id: number }).id, pointerType: (opts as { pointerType: string }).pointerType, isPrimary: true, clientX: px as number, clientY: py as number, buttons: t === "pointerup" ? 0 : 1, width: (opts as { w?: number }).w ?? 1, height: (opts as { w?: number }).w ?? 1 }));
  }, [type, x, y, o] as const);
  // A pen hovers near the end of the clip (hover lights the handle), then drags it 1 s shorter: no long press needed.
  const endX = left + 3 * pps;
  await fire("pointermove", endX - 2, { pointerType: "pen", id: 21 });
  await fire("pointerdown", endX - 2, { pointerType: "pen", id: 21 });
  // The resting palm lands while the nib is down: ignored.
  await fire("pointerdown", endX - 80, { pointerType: "touch", id: 22, w: 60 });
  await fire("pointermove", endX - 82, { pointerType: "touch", id: 22, w: 60 });
  for (let k = 1; k <= 6; k++) await fire("pointermove", endX - 2 - (pps * k) / 6, { pointerType: "pen", id: 21 });
  await fire("pointerup", endX - 2 - pps, { pointerType: "pen", id: 21 });
  await fire("pointerup", endX - 82, { pointerType: "touch", id: 22, w: 60 });
  await expect.poll(sizeOf).toBeLessThan(len0);
  // While the grace runs a finger is still ignored; 500 ms after the pen lifted it works again: a tap on the empty lane before the clip deselects it.
  const selected = page.getByTestId("tl-clip-list").locator("li", { hasText: "selected" });
  await expect(selected).not.toHaveCount(0);
  await page.touchscreen.tap(b.x + 60, y);
  await page.waitForTimeout(100);
  await expect(selected).not.toHaveCount(0); // within the grace: ignored
  await page.waitForTimeout(700);
  await page.touchscreen.tap(b.x + 60, y);
  await expect(selected).toHaveCount(0);
});
