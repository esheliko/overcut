import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { originShift } from "./timeline-geometry";
import { stripTool } from "./phone-tools"; // M5 B0-13: Edit, Crop, Replace, Extend, Detach, Group and Keyframe open from the strip's More

/**
 * T2-02: detach a clip's sound into a clip of its own, move that sound, attach it back (it lines up again), then undo everything: the project
 * equals the one before. Desktop: right-click clip menu and mouse drags. Phone: the selected-clip tool strip and touch (press and hold, then drag).
 */
const WITH_SOUND = resolve("crates/media/tests/fixtures", "flash_click.mp4"); // 3 s, picture + sound
const TPS = 705_600_000;

interface Clip { id: string; start: number; source_in: number; duration: number; link?: string }
interface Track { kind: string; clips: Clip[] }
type Hook = { __overcut: { session: { editing: { project(): Promise<{ sequences: { tracks: Track[] }[] }> } } } };
const project = (page: Page) => page.evaluate(async () => (await (window as unknown as Hook).__overcut.session.editing.project()));
async function pair(page: Page) {
  const ts = (await project(page)).sequences[0]!.tracks;
  const pic = ts.filter((t) => t.kind === "video").flatMap((t) => t.clips)[0]!;
  const snd = ts.filter((t) => t.kind === "audio").flatMap((t) => t.clips)[0]!;
  return { pic, snd, count: ts.flatMap((t) => t.clips).length };
}

test("detach the sound, move it, attach it back, undo all: the project is as it was; the sound is never doubled", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.getByTestId("media-input").setInputFiles(WITH_SOUND);
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 }); // a linked picture and sound count as one clip
  const start = await project(page);
  const p0 = await pair(page);
  expect(p0.pic.link).toBeTruthy();
  expect(p0.snd.link).toBe(p0.pic.link);

  const canvas = page.getByTestId("timeline-canvas");
  let pps = 0;
  await expect.poll(async () => { const a = Number(await canvas.getAttribute("data-pps")); await page.waitForTimeout(150); const b = Number(await canvas.getAttribute("data-pps")); pps = b; return a === b && b > 0; }).toBe(true);
  const box = (await canvas.boundingBox())!;
  const gutter = 48 + (await originShift(page)); // x of 0:00 (the centred playhead leaves a lead before it on a phone)
  const x = (sec: number) => box.x + gutter + sec * pps;
  const v1 = box.y + 30 + 30; // the middle of the V1 lane (ruler 30 px, lanes 60 px)
  const a1 = box.y + 30 + 60 + 30; // the middle of the A1 lane
  const tap = (px: number, py: number) => (phone ? page.touchscreen.tap(px, py) : page.mouse.click(px, py));

  // 1. Detach: select the picture (its sound comes along), then the clip menu row (desktop) or the strip's Detach (phone).
  await tap(x(1.5), v1);
  await expect(page.getByTestId("tl-clip-list").locator("li", { hasText: "selected" })).toHaveCount(2);
  if (phone) await stripTool(page, "detach");
  else {
    await page.mouse.click(x(1.5), v1, { button: "right" });
    await page.getByTestId("tl-clip-detachAudio").click();
  }
  await expect.poll(async () => (await pair(page)).pic.link ?? null).toBeNull();
  const d = await pair(page);
  expect(d.snd.link ?? null).toBeNull();
  expect(d.count).toBe(2); // the same sound clip, now on its own: not a second copy
  expect([d.snd.start, d.snd.source_in]).toEqual([d.pic.start, d.pic.source_in]);

  // 2. Move the sound alone 1 s later (it is unlinked now): clear the selection, then drag it (touch: press and hold first).
  await tap(x(4.5) > box.x + box.width - 4 ? box.x + box.width - 4 : x(4.5), a1 + 90);
  if (phone) {
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", px: number) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: px, y: a1 }] });
    await touch("touchStart", x(1));
    await page.waitForTimeout(600);
    for (let k = 1; k <= 8; k++) await touch("touchMove", x(1) + (pps * k) / 8);
    await touch("touchEnd", x(2));
  } else {
    await page.mouse.move(x(1), a1);
    await page.mouse.down();
    await page.mouse.move(x(2), a1, { steps: 8 });
    await page.mouse.up();
  }
  await expect.poll(async () => (await pair(page)).snd.start).toBeGreaterThan(TPS / 2);
  expect((await pair(page)).pic.start).toBe(0);

  // 3. Attach back with only the sound selected (a phone selects one clip): it moves into line and links to its picture.
  await expect(page.getByTestId("tl-clip-list").locator("li", { hasText: "selected" })).toHaveCount(1);
  if (phone) await stripTool(page, "attach");
  else {
    await page.mouse.click(x(2), a1, { button: "right" });
    await page.getByTestId("tl-clip-attachAudio").click();
  }
  await expect.poll(async () => (await pair(page)).snd.start).toBe(0);
  const j = await pair(page);
  expect(j.pic.link).toBeTruthy();
  expect(j.snd.link).toBe(j.pic.link);

  // 4. Undo all three edits: the project equals the start.
  for (let k = 0; k < 3; k++) await page.getByRole("button", { name: /^Undo/ }).first().click();
  await expect.poll(async () => JSON.stringify(await project(page))).toBe(JSON.stringify(start));
});
