import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { originShift } from "./timeline-geometry";
import { stripTool } from "./phone-tools"; // M5 B0-13: Edit, Crop, Replace, Extend, Detach, Group and Keyframe open from the strip's More

/**
 * T2-01: group three clips (each a picture with its sound), move them by one member, trim one edge (every member trims), undo step by step
 * back to the ungrouped start, then group again and ungroup. Desktop: the clip menu and a mouse drag. Phone: the selected-clip strip and keys.
 */
const WITH_SOUND = resolve("crates/media/tests/fixtures", "flash_click.mp4"); // 3 s, picture + sound
const TPS = 705_600_000;

interface Clip { id: string; start: number; duration: number; group?: string }
interface Track { kind: string; clips: Clip[] }
type Hook = { __overcut: { session: { editing: { project(): Promise<{ sequences: { tracks: Track[] }[] }> } } } };
const project = (page: Page) => page.evaluate(async () => (await (window as unknown as Hook).__overcut.session.editing.project()));
const clips = async (page: Page) => (await project(page)).sequences[0]!.tracks.flatMap((t) => t.clips);
const tracks = async (page: Page) => JSON.stringify((await project(page)).sequences[0]!.tracks);

test("group three clips, move and trim them as one, undo each step, ungroup", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.getByTestId("media-input").setInputFiles(WITH_SOUND);
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  // Magnetic off: a main-track trim would otherwise be a ripple trim of the clip and its own sound only (timeline-ops.md, groups).
  await page.keyboard.press("Alt+g");
  const canvas = page.getByTestId("timeline-canvas");
  let pps = 0, left = 0, v1 = 0;
  // The zoom fits the timeline as it grows: measure again (once it settles) before clicking by time.
  const measure = async () => {
    await expect.poll(async () => { const a = Number(await canvas.getAttribute("data-pps")); await page.waitForTimeout(150); const b = Number(await canvas.getAttribute("data-pps")); pps = b; return a === b && b > 0; }).toBe(true);
    const box = (await canvas.boundingBox())!;
    left = box.x + 48 + (await originShift(page)); // x of 0:00 (the phone's centred playhead leaves a lead before it)
    v1 = box.y + 30 + 30;
  };
  const x = (sec: number) => left + sec * pps;
  await measure();
  const tap = (px: number, py: number) => (phone ? page.touchscreen.tap(px, py) : page.mouse.click(px, py));
  const selected = page.getByTestId("tl-clip-list").locator("li", { hasText: "selected" });

  // Three pairs: the import and two duplicates (each lands after the last).
  await tap(x(1), v1);
  await expect(selected).toHaveCount(2);
  for (let k = 2; k <= 3; k++) {
    await page.keyboard.press("ControlOrMeta+d");
    await expect.poll(async () => (await clips(page)).length).toBe(2 * k);
  }
  const start = await tracks(page);
  await measure();

  // 1. Select all three and group them.
  await page.keyboard.press("ControlOrMeta+a");
  await expect(selected).toHaveCount(6);
  if (phone) await stripTool(page, "group");
  else {
    await page.mouse.click(x(1), v1, { button: "right" });
    await page.getByTestId("tl-clip-group").click();
  }
  await expect.poll(async () => new Set((await clips(page)).map((c) => c.group ?? "")).size).toBe(1);
  expect((await clips(page))[0]!.group).toBeTruthy();
  const grouped = await tracks(page);

  // 2. Selecting one member selects the whole group (all six clips); moving it moves them all.
  await page.keyboard.press("Escape");
  await expect(selected).toHaveCount(0);
  const s0 = (await clips(page)).map((c) => c.start);
  if (phone) {
    await tap(x(4.5), v1);
    await expect(selected).toHaveCount(6);
    await page.keyboard.press("Shift+Period"); // 10 frames later
  } else {
    await page.mouse.click(x(4.5), v1);
    await expect(selected).toHaveCount(6);
    await page.mouse.move(x(4.5), v1);
    await page.mouse.down();
    await page.mouse.move(x(5.5), v1, { steps: 8 });
    await page.mouse.up();
  }
  await expect.poll(async () => (await clips(page))[0]!.start).toBeGreaterThan(0);
  await measure();
  const moved = (await clips(page)).map((c) => c.start);
  const d = moved[0]! - s0[0]!;
  expect(moved.map((s, i) => s - s0[i]!)).toEqual(moved.map(() => d)); // every member by the same amount
  const afterMove = await tracks(page);

  // 3. Trim one edge (the end, back one frame): every member's end moves.
  const len0 = (await clips(page)).map((c) => c.duration);
  await page.keyboard.press("Alt+Comma");
  await expect.poll(async () => (await clips(page))[0]!.duration).toBeLessThan(len0[0]!);
  const len1 = (await clips(page)).map((c) => c.duration);
  expect(len1.map((l, i) => len0[i]! - l)).toEqual(len1.map(() => len0[0]! - len1[0]!));
  expect(len0[0]! - len1[0]!).toBeLessThan(TPS / 10);

  // 4. Each gesture is one undo step: trim, move, group.
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => tracks(page)).toBe(afterMove);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => tracks(page)).toBe(grouped);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => tracks(page)).toBe(start);

  // 5. Redo the group, then Ungroup from one member: every clip is free again.
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(() => tracks(page)).toBe(grouped);
  await tap(x(1), v1);
  await expect(selected).toHaveCount(6);
  if (phone) await stripTool(page, "ungroup");
  else {
    await page.mouse.click(x(1), v1, { button: "right" });
    await page.getByTestId("tl-clip-ungroup").click();
  }
  await expect.poll(async () => (await clips(page)).every((c) => !c.group)).toBe(true);
  await page.keyboard.press("Escape");
  await tap(x(1), v1);
  await expect(selected).toHaveCount(2); // just the picture and its sound
});
