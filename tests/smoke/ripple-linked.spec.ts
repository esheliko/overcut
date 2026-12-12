import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { originShift } from "./timeline-geometry";
import { stripTool } from "./phone-tools"; // M5 B0-13: Edit, Crop, Replace, Extend, Detach, Group and Keyframe open from the strip's More

/**
 * H-01 (audit PHONE-1): with Magnetic on, ripple-trimming the first clip moves the next clip's picture AND its linked sound by the same amount.
 * The audit's timeline: a picture WITHOUT sound first on V1, then a clip with sound (picture on V1, linked sound on A1), plus music on its own track.
 * Before the fix only V1 rippled, so the second picture moved and its sound stayed. Desktop drags with the mouse, the phone with real touch events.
 * H-02/H-03: the same timeline for a roll of the cut, a slide of the soundless clip and its speed change with "move later clips": the next picture
 * and its sound start together after each (before, only the picture moved).
 */
const F = (n: string) => resolve("crates/media/tests/fixtures", n);
const SOUNDLESS = F("colour_full.mp4"); // 1 s, picture only
const WITH_SOUND = F("flash_click.mp4"); // 3 s, picture + sound
const MUSIC = F("tone.mp3");
const TPS = 705_600_000;

interface Clip { id: string; start: number; duration: number; link?: string }
interface Track { kind: string; clips: Clip[] }
type Hook = { __overcut: { session: { editing: { project(): Promise<{ sequences: { tracks: Track[] }[] }> } } } };

const tracks = (page: Page): Promise<Track[]> =>
  page.evaluate(async () => (await (window as unknown as Hook).__overcut.session.editing.project()).sequences[0]!.tracks);

/** Start of the linked picture (the second clip) and of its linked sound, and every unlinked sound (the music) as [start, length]. */
async function state(page: Page) {
  const ts = await tracks(page);
  const pics = ts.filter((t) => t.kind === "video").flatMap((t) => t.clips).filter((c) => c.link);
  expect(pics).toHaveLength(1); // only the clip with sound is linked
  const sounds = ts.filter((t) => t.kind === "audio").flatMap((t) => t.clips);
  return {
    pic: pics[0]!.start,
    snd: sounds.find((c) => c.link === pics[0]!.link)?.start,
    music: sounds.filter((c) => !c.link).map((c) => [c.start, c.duration]),
  };
}

for (const edge of ["end", "start"] as const) {
  test(`ripple-trimming the ${edge} of a soundless first clip keeps the next clip's picture and sound together; music stays; undo restores`, async ({ page }, info) => {
    const phone = info.project.name === "phone";
    await page.goto("/?e2e=bare");
    await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
    await page.getByTestId("media-input").setInputFiles([SOUNDLESS, WITH_SOUND]);
    await expect(page.locator("#tl-summary")).toContainText("2 clips", { timeout: 30_000 });
    await page.getByTestId("media-input").setInputFiles(MUSIC);
    await expect(page.locator("#tl-summary")).toContainText("3 clips", { timeout: 30_000 });
    if (!phone) await expect(page.getByTestId("tl-magnetic")).toHaveAttribute("aria-pressed", "true"); // Magnetic is on by default

    const before = await state(page);
    expect([before.pic, before.snd]).toEqual([TPS, TPS]); // right after the 1 s soundless clip
    expect(before.music).toHaveLength(1);

    const canvas = page.getByTestId("timeline-canvas");
    let pps = 0; // the view fits the new clips a frame or two after an import: read the zoom once it has settled
    await expect.poll(async () => { const a = Number(await canvas.getAttribute("data-pps")); await page.waitForTimeout(150); const b = Number(await canvas.getAttribute("data-pps")); pps = b; return a === b && b > 0; }).toBe(true);
    const box = (await canvas.boundingBox())!;
    const gutter = 48 + (await originShift(page)); // x of 0:00 (the centred playhead leaves a lead before it on a phone)
    const y = box.y + 30 + 30; // the middle of the V1 lane (ruler 30 px, lanes 60 px)
    const x0 = box.x + gutter + (edge === "end" ? pps - 2 : 2); // just inside the edge
    const x1 = x0 + (edge === "end" ? -0.5 : 0.5) * pps; // half a second shorter either way
    if (phone) {
      await page.touchscreen.tap(box.x + gutter + 0.5 * pps, y); // a touch trims the SELECTED clip's handles
      await expect(page.getByTestId("tl-clip-list").locator("li", { hasText: "selected" })).toHaveCount(1);
      const cdp = await page.context().newCDPSession(page);
      const touch = (type: "touchStart" | "touchMove" | "touchEnd", x: number) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
      await touch("touchStart", x0);
      for (let k = 1; k <= 8; k++) await touch("touchMove", x0 + ((x1 - x0) * k) / 8);
      await touch("touchEnd", x1);
    } else {
      await page.mouse.move(x0, y);
      await page.mouse.down();
      await page.mouse.move(x1, y, { steps: 8 });
      await page.mouse.up();
    }

    await expect.poll(async () => (await state(page)).pic).toBeLessThan(TPS); // the second picture moved earlier: no gap left
    const after = await state(page);
    expect(after.pic).toBeGreaterThan(0);
    expect(after.snd).toBe(after.pic); // and its sound moved with it
    expect(after.music).toEqual(before.music); // music linked to nothing stays where it was

    await page.getByRole("button", { name: /^Undo/ }).first().click();
    await expect.poll(async () => (await state(page)).pic).toBe(TPS);
    expect((await state(page)).snd).toBe(TPS);
  });
}

/** Import the audit timeline and wait for the zoom to settle; the V1 lane's geometry for drags. */
async function open(page: Page) {
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.getByTestId("media-input").setInputFiles([SOUNDLESS, WITH_SOUND]);
  await expect(page.locator("#tl-summary")).toContainText("2 clips", { timeout: 30_000 });
  await page.getByTestId("media-input").setInputFiles(MUSIC);
  await expect(page.locator("#tl-summary")).toContainText("3 clips", { timeout: 30_000 });
  const before = await state(page);
  expect([before.pic, before.snd]).toEqual([TPS, TPS]);
  return before;
}
async function lane(page: Page) {
  const canvas = page.getByTestId("timeline-canvas");
  let pps = 0;
  await expect.poll(async () => { const a = Number(await canvas.getAttribute("data-pps")); await page.waitForTimeout(150); const b = Number(await canvas.getAttribute("data-pps")); pps = b; return a === b && b > 0; }).toBe(true);
  const box = (await canvas.boundingBox())!;
  const gutter = 48 + (await originShift(page)); // x of 0:00 (the centred playhead leaves a lead before it on a phone)
  return { pps, x: (sec: number) => box.x + gutter + sec * pps, y: box.y + 30 + 30 };
}
/** A drag with the mouse, or with real touch events on the phone. */
async function drag(page: Page, phone: boolean, x0: number, x1: number, y: number) {
  if (phone) {
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", x: number) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
    await touch("touchStart", x0);
    for (let k = 1; k <= 8; k++) await touch("touchMove", x0 + ((x1 - x0) * k) / 8);
    await touch("touchEnd", x1);
  } else {
    await page.mouse.move(x0, y);
    await page.mouse.down();
    await page.mouse.move(x1, y, { steps: 8 });
    await page.mouse.up();
  }
}
async function pickTool(page: Page, tool: "roll" | "slide") {
  await page.getByTestId("tl-tool").click();
  await page.getByTestId(`tl-tool-${tool}`).click();
  await expect(page.getByTestId("tl-tool")).toHaveAttribute("data-tool", tool);
}
const ids = async (page: Page) => (await tracks(page)).flatMap((t) => t.clips);
async function undoBack(page: Page, pic: number) {
  await page.getByRole("button", { name: /^Undo/ }).first().click();
  await expect.poll(async () => (await state(page)).pic).toBe(pic);
  expect((await state(page)).snd).toBe(pic);
}

test("H-02 roll: rolling the cut after a soundless clip moves the next picture's sound with it; music stays; undo restores", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  const before = await open(page);
  // Shorten the soundless clip first (a linked ripple), so it has source to roll into: the pair now starts at 0.5 s.
  const mute = (await ids(page)).find((c) => !c.link && c.start === 0 && c.duration === TPS)!;
  await page.evaluate(async ([id, d]) => { await (window as unknown as { __overcutStore: { apply(ops: unknown[]): Promise<unknown> } }).__overcutStore.apply([{ op: "ripple_trim", clip: id, edge: "out", delta: d, links: true }]); }, [mute.id, -TPS / 2] as const);
  await expect.poll(async () => (await state(page)).pic).toBe(TPS / 2);
  await pickTool(page, "roll");
  const { pps, x, y } = await lane(page);
  if (phone) {
    await page.touchscreen.tap(x(1.5), y); // a touch rolls the SELECTED clip's edge
    await expect(page.getByTestId("tl-clip-list").locator("li", { hasText: "selected" })).not.toHaveCount(0);
  }
  await drag(page, phone, x(0.5) + 2, x(0.5) + 2 + 0.25 * pps, y);
  await expect.poll(async () => (await state(page)).pic).toBeGreaterThan(TPS / 2);
  const after = await state(page);
  expect(after.snd).toBe(after.pic);
  expect(after.music).toEqual(before.music);
  await undoBack(page, TPS / 2);
});

test("H-02 slide: sliding the soundless clip later moves the next picture's start and its sound together; music stays; undo restores", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  const before = await open(page);
  await pickTool(page, "slide");
  const { pps, x, y } = await lane(page);
  await drag(page, phone, x(0.5), x(0.5) + 0.25 * pps, y);
  await expect.poll(async () => (await state(page)).pic).toBeGreaterThan(TPS);
  const after = await state(page);
  expect(after.snd).toBe(after.pic);
  expect(after.music).toEqual(before.music);
  await undoBack(page, TPS);
});

test("H-03 speed: 2x on the soundless clip with 'move later clips' moves the next picture and its sound together; music stays; undo restores", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  const before = await open(page);
  const { x, y } = await lane(page);
  if (phone) await page.touchscreen.tap(x(0.5), y);
  else await page.mouse.click(x(0.5), y);
  if (phone) await stripTool(page, "edit");
  await page.getByRole("tab", { name: "Speed" }).click();
  await expect(page.getByTestId("speed-ripple")).toBeChecked(); // follows Magnetic (on)
  await page.getByTestId("speed-preset-2").click();
  await expect.poll(async () => (await state(page)).pic).toBe(TPS / 2);
  const after = await state(page);
  expect(after.snd).toBe(after.pic);
  expect(after.music).toEqual(before.music);
  await undoBack(page, TPS);
});

test("H-04 reorder: dragging the soundless clip past the next one moves that picture AND its sound to the front; music stays; undo restores", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  const before = await open(page);
  const { x, y } = await lane(page);
  const mute = (await ids(page)).find((c) => !c.link && c.start === 0 && c.duration === TPS)!;
  if (phone) {
    // Touch: press and hold picks the clip up (a plain drag scrolls), then the finger drags it.
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", px: number) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: px, y }] });
    await touch("touchStart", x(0.5));
    await page.waitForTimeout(600);
    for (let k = 1; k <= 10; k++) await touch("touchMove", x(0.5) + ((x(3.2) - x(0.5)) * k) / 10);
    await touch("touchEnd", x(3.2));
  } else {
    await drag(page, false, x(0.5), x(3.2), y);
  }
  // Before H-04 the picture went to 0 and its sound stayed at 1 s.
  await expect.poll(async () => (await state(page)).pic).toBe(0);
  const after = await state(page);
  expect(after.snd).toBe(0);
  expect(after.music).toEqual(before.music);
  expect((await ids(page)).find((c) => c.id === mute.id)!.start).toBeGreaterThan(TPS); // the soundless clip now comes after the pair
  await undoBack(page, TPS);
});
