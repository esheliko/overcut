import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { originShift } from "./timeline-geometry";
import { stripTool } from "./phone-tools"; // M5 B0-13: Edit, Crop, Replace, Extend, Detach, Group and Keyframe open from the strip's More

/**
 * T2-03 classic edits from the editor. Two videos with sound (A: 3 s, then B) on V1 + A1. Each edit is checked on the project and undone with one
 * Ctrl/Cmd+Z back to the exact start: replace (the clip menu / the phone strip's picker) keeps timing and links; insert at the playhead (a library
 * card's menu: right-click / long press) splits A and ripples B with its sound; overwrite (D / the card's menu) cuts the range away; extend edit
 * (E / the strip) rolls the cut to the playhead. Desktop also drops a card on a clip with Alt held (drag-to-replace) and reads the hint.
 */
const A_FILE = resolve("crates/media/tests/fixtures", "flash_click.mp4"); // 3 s, picture + sound
const B_FILE = resolve("crates/media/tests/fixtures", "h264_aac.mp4"); // picture + sound
const TPS = 705_600_000;

interface Clip { id: string; media: string; start: number; duration: number; source_in: number; link?: string | null }
interface Track { kind: string; clips: Clip[] }
type Hook = { __overcut: { session: { editing: { project(): Promise<{ media: { id: string; name: string }[]; sequences: { tracks: Track[] }[] }> } } } };
const project = (page: Page) => page.evaluate(async () => (await (window as unknown as Hook).__overcut.session.editing.project()));
const tracks = async (page: Page) => (await project(page)).sequences[0]!.tracks;
const lane = async (page: Page, kind: string) => (await tracks(page)).filter((t) => t.kind === kind).flatMap((t) => t.clips);
const sec = (t: number) => Math.round((t / TPS) * 1000) / 1000;

async function setup(page: Page) {
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.getByTestId("media-input").setInputFiles([A_FILE, B_FILE]);
  await expect(page.locator("#tl-summary")).toContainText("2 clips", { timeout: 30_000 });
  await expect.poll(async () => (await lane(page, "video")).length, { timeout: 30_000 }).toBe(2);
  await page.keyboard.press("Alt+g"); // magnetic off: plain overwrite / extend, no main-track ripple on top
  await expect.poll(async () => (await lane(page, "audio")).length).toBe(2);
  const media = (await project(page)).media;
  const v = await lane(page, "video");
  expect(v.map((c) => c.media)).toEqual([media.find((m) => m.name === "flash_click.mp4")!.id, media.find((m) => m.name === "h264_aac.mp4")!.id]);
  const idOf = (name: string) => media.find((m) => m.name === name)!.id;
  return { a: idOf("flash_click.mp4"), b: idOf("h264_aac.mp4"), start: JSON.stringify(await tracks(page)) };
}

/** Playhead to `s` whole seconds with the keys (no selection: Home, then Shift+Right per second). */
async function playheadTo(page: Page, s: number) {
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("tl-clip-list").locator("li", { hasText: "selected" })).toHaveCount(0);
  await page.keyboard.press("Home");
  for (let i = 0; i < s; i++) await page.keyboard.press("Shift+ArrowRight");
  await expect(page.getByTestId("timeline-canvas")).toHaveAttribute("aria-valuenow", String(s * 30));
}

/** Screen point of time `s` on V1, measured once the zoom has settled. */
async function v1At(page: Page, s: number) {
  const canvas = page.getByTestId("timeline-canvas");
  let pps = 0;
  await expect.poll(async () => { const a = Number(await canvas.getAttribute("data-pps")); await page.waitForTimeout(150); pps = Number(await canvas.getAttribute("data-pps")); return a === pps && pps > 0; }).toBe(true);
  const box = (await canvas.boundingBox())!;
  return { x: box.x + 48 + (await originShift(page)) + s * pps, y: box.y + 60 };
}

async function undoTo(page: Page, start: string) {
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => JSON.stringify(await tracks(page))).toBe(start);
}

/** A library card's menu: right-click on a desktop, a held touch on a phone (the Media sheet opened first). */
async function cardMenu(page: Page, phone: boolean, name: string) {
  if (phone && !(await page.getByTestId("bin-item").first().isVisible())) await page.getByTestId("strip-media").click();
  const card = page.getByTestId("bin-item").filter({ hasText: name });
  if (!phone) await card.click({ button: "right" });
  else {
    const b = (await card.boundingBox())!;
    const at = { pointerType: "touch", isPrimary: true, pointerId: 7, clientX: b.x + 30, clientY: b.y + b.height / 2, bubbles: true };
    await card.dispatchEvent("pointerdown", at);
    await expect(page.getByTestId("bin-menu")).toBeVisible(); // opens after the hold; waiting on it, not on a clock
    await card.dispatchEvent("pointerup", at);
  }
  await expect(page.getByTestId("bin-menu")).toBeVisible();
}
/** Phone: close the Media sheet again (the inserted clips are selected, so the strip first steps Back to its global tools). */
async function closeMedia(page: Page, phone: boolean) {
  if (!phone) return;
  if (await page.getByTestId("strip-back").isVisible()) await page.getByTestId("strip-back").click();
  if ((await page.getByTestId("strip-media").getAttribute("aria-pressed")) === "true") await page.getByTestId("strip-media").click();
  await expect(page.getByTestId("bin-item").first()).toBeHidden();
}

test("replace keeps timing and links; one undo restores it", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  const { a, b, start } = await setup(page);
  const [, second] = await lane(page, "video");
  await playheadTo(page, 3); // B starts at 3 s; on a phone the centred playhead brings it on screen
  const p = await v1At(page, sec(second!.start) + (phone ? 1 : 0.3)); // M5F-5: a touch target at the cut is 44 px wide
  if (phone) { await page.touchscreen.tap(p.x, p.y); await stripTool(page, "replace"); }
  else { await page.mouse.click(p.x, p.y, { button: "right" }); await page.getByTestId("tl-clip-replace").click(); }
  const menu = page.getByTestId("tl-replace-menu");
  await expect(menu).toBeVisible();
  await menu.getByRole("menuitem", { name: /flash_click/ }).click();
  await expect.poll(async () => (await lane(page, "video"))[1]!.media).toBe(a);
  const [v, s] = [(await lane(page, "video"))[1]!, (await lane(page, "audio"))[1]!];
  expect([v.start, v.duration, v.link]).toEqual([second!.start, second!.duration, second!.link]);
  expect([s.media, s.start, s.duration, s.link]).toEqual([a, v.start, v.duration, v.link]); // the linked sound switched too, still linked
  expect(b).not.toBe(a);
  await undoTo(page, start);
});

test("insert at the playhead ripples later clips with their sound; overwrite replaces the range; one undo each", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  const { start } = await setup(page);
  const [first, second] = await lane(page, "video");
  await playheadTo(page, 1);
  await cardMenu(page, phone, "flash_click");
  await page.getByTestId("bin-menu-insert").click();
  await expect.poll(async () => (await lane(page, "video")).length).toBe(4);
  const v = await lane(page, "video"), s = await lane(page, "audio");
  expect(v.map((c) => [sec(c.start), sec(c.duration)])).toEqual([[0, 1], [1, 3], [4, 2], [4 + sec(second!.start) - 1, sec(second!.duration)]].map(([x, d]) => [x, d]));
  expect(s.map((c) => [c.start, c.duration, c.link])).toEqual(v.map((c) => [c.start, c.duration, c.link])); // every picture kept its sound
  expect(new Set(v.map((c) => c.link)).size).toBe(4);
  await closeMedia(page, phone);
  await undoTo(page, start);

  // Overwrite 3 s from 1 s: A keeps 0-1, B loses what lies under 1-4; the pictures and sounds still line up.
  await playheadTo(page, 1);
  if (phone) { await cardMenu(page, true, "flash_click"); await page.getByTestId("bin-menu-overwrite").click(); await closeMedia(page, true); }
  else { await page.getByTestId("bin-item").filter({ hasText: "flash_click" }).click(); await page.keyboard.press("Escape"); await page.keyboard.press("d"); }
  await expect.poll(async () => (await lane(page, "video")).some((c) => c.start === 1 * TPS && c.duration === 3 * TPS)).toBe(true);
  const ov = await lane(page, "video");
  expect(sec(ov[0]!.start)).toBe(0);
  expect(sec(ov[0]!.duration)).toBe(1);
  const end = second!.start + second!.duration;
  if (end > 4 * TPS) expect([sec(ov[2]!.start), sec(ov[2]!.start + ov[2]!.duration)]).toEqual([4, sec(end)]);
  for (let i = 1; i < ov.length; i++) expect(ov[i]!.start).toBeGreaterThanOrEqual(ov[i - 1]!.start + ov[i - 1]!.duration);
  expect(first!.duration).toBe(3 * TPS);
  await undoTo(page, start);
});

test("extend edit moves the selected clip's edge to the playhead, its sound along; one undo", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  await setup(page);
  // A (0-3 s) trimmed to end at 1 s first ("]"), so its end is a free edge with source to spare; then the playhead goes to 2 s, A still selected.
  await playheadTo(page, 1);
  const p = await v1At(page, 0.5);
  if (phone) await page.touchscreen.tap(p.x, p.y); else await page.mouse.click(p.x, p.y);
  await expect(page.getByTestId("tl-clip-list").locator("li", { hasText: "selected" })).toHaveCount(2);
  await page.keyboard.press("]");
  await expect.poll(async () => (await lane(page, "video"))[0]!.duration).toBe(1 * TPS);
  const trimmed = JSON.stringify(await tracks(page));
  await page.keyboard.press("Alt+Shift+ArrowRight"); // 30 frames: the playhead to 2 s, the selection stays
  await expect(page.getByTestId("timeline-canvas")).toHaveAttribute("aria-valuenow", "60");
  if (phone) await stripTool(page, "extend"); else await page.keyboard.press("e");
  await expect.poll(async () => (await lane(page, "video"))[0]!.duration).toBe(2 * TPS);
  const [v, a] = [(await lane(page, "video"))[0]!, (await lane(page, "audio"))[0]!];
  expect([a.start, a.duration, a.link]).toEqual([v.start, v.duration, v.link]); // its sound came along
  await undoTo(page, trimmed);
  // W5-2: an extend the media cannot make (B starts at its first frame: there is no footage before it) says so in plain words, never engine text.
  await playheadTo(page, 2);
  const b = await v1At(page, 3.5);
  if (phone) await page.touchscreen.tap(b.x, b.y); else await page.mouse.click(b.x, b.y);
  await expect(page.getByTestId("tl-clip-list").locator("li", { hasText: "selected" })).toHaveCount(2);
  await expect(page.getByTestId("timeline-canvas")).toHaveAttribute("aria-valuenow", "60");
  if (phone) await stripTool(page, "extend"); else await page.keyboard.press("e");
  await expect(page.getByTestId("toast")).toContainText("Not possible:");
  await expect(page.getByTestId("toast")).not.toContainText(/Batch|cause:|OutOfRange|\{/);
  expect(JSON.stringify(await tracks(page))).toBe(trimmed);
});

test("desktop: drop a library card on a clip with Alt held to replace it; the hint says so", async ({ page }, info) => {
  test.skip(info.project.name === "phone", "drag-to-replace needs a modifier key; the phone replaces from the clip strip");
  const { a, start } = await setup(page);
  await playheadTo(page, 0);
  const p = await v1At(page, 3.5); // on B (3-4 s); the card dragged is A (3 s of source: enough for B's 1 s)
  const fire = (type: string, alt: boolean) => page.evaluate(({ type, alt, x, y, id }) => {
    const d = new DataTransfer();
    d.setData("application/x-overcut-media", id);
    document.querySelector("[data-testid=timeline-canvas]")!.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, altKey: alt, dataTransfer: d }));
  }, { type, alt, x: p.x, y: p.y, id: a });
  await fire("dragover", false);
  await expect(page.getByTestId("tl-drop-hint")).toHaveText(/Hold Alt/);
  await fire("dragover", true);
  await expect(page.getByTestId("tl-drop-hint")).toHaveText(/Release to replace h264_aac/);
  await fire("drop", true);
  await expect(page.getByTestId("tl-drop-hint")).toBeHidden();
  await expect.poll(async () => (await lane(page, "video"))[1]!.media).toBe(a);
  expect((await lane(page, "audio"))[1]!.media).toBe(a);
  expect((await lane(page, "video")).length).toBe(2);
  await undoTo(page, start);
});
