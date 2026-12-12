import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { originShift } from "./timeline-geometry";

/**
 * Editing polish round 5 (docs/m4/editing-polish.md), the rest of the second persona audit (docs/m4/editing-polish/lior.md, ruth.md):
 * L13/L14/R18 a notice never lands on the timeline a person is working on: with a phone sheet up it goes on the picture's foot, at once.
 * L11 a finger dragging a clip that is already picked scrolls, and says once how to move it (hold, then drag).
 * R19 the "+ Video / + Audio" row under the tracks can be scrolled to (it was cut off and out of reach).
 * R24/L17 "lower the music under voices" is on the music clip's own Volume, not only in Audio > Track levels.
 */
const A_FILE = resolve("crates/media/tests/fixtures", "flash_click.mp4"); // 3 s, picture + sound
const B_FILE = resolve("crates/media/tests/fixtures", "h264_aac.mp4"); // picture + sound
const TONE_FILE = resolve("crates/media/tests/fixtures", "tone.wav"); // sound only: music
const phoneOf = (info: { project: { name: string } }) => info.project.name === "phone";

interface Clip { id: string; media: string; start: number; duration: number; transform?: { position_y?: { value: number } } }
interface Track { kind: string; clips: Clip[] }
type Proj = { media: { id: string; name: string }[]; sequences: { tracks: Track[] }[] };
type Hook = { __overcutStore?: { getState(): { project: Proj | null } } };
const project = async (page: Page): Promise<Proj> => (await page.evaluate(() => (window as unknown as Hook).__overcutStore?.getState().project ?? null)) ?? { media: [], sequences: [{ tracks: [] }] };
const lane = async (page: Page, kind: string) => (await project(page)).sequences[0]!.tracks.filter((t) => t.kind === kind).flatMap((t) => t.clips);

async function boot(page: Page, phone: boolean, files: string[], videos = files.length): Promise<void> {
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(files);
  await expect.poll(async () => (await lane(page, "video")).length, { timeout: 30_000 }).toBe(videos);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  const close = page.getByRole("button", { name: "Close panel" }).first();
  if (phone && (await close.isVisible())) await close.click({ timeout: 5_000 }).catch(() => undefined); // it may be closing by itself
}

async function selectFirst(page: Page): Promise<void> {
  await page.evaluate(() => {
    const s = (window as unknown as { __overcutStore: { getState(): { project: { sequences: { tracks: { kind: string; clips: { id: string }[] }[] }[] } }; setSelection(s: Set<string>): void } }).__overcutStore;
    s.setSelection(new Set([s.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!.id]));
  });
}

test("L13: with a phone sheet up, a notice shows at once on the picture's foot, not over the ruler, the playhead or the clip", async ({ page }, info) => {
  test.skip(!phoneOf(info), "a phone sheet");
  await boot(page, true, [A_FILE, B_FILE]);
  await selectFirst(page);
  await page.getByTestId("strip-speed").click();
  await expect(page.locator('.library[data-open="true"]')).toBeVisible();
  await page.waitForTimeout(400); // the sheet settles
  const toast = page.locator(".toast[data-host]");
  await expect(toast).toHaveText(/^$/, { timeout: 8_000 }); // the import's canvas note has gone
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("s"); // the playhead is at 0, the clip's edge: "Nothing to split here"
  // At once: it does not wait unseen for a slot (it waited 1.5 s, then covered the ruler and the clip).
  await expect(toast).toContainText("Nothing to split", { timeout: 600 });
  await expect(toast).not.toHaveAttribute("data-wait", "", { timeout: 600 });
  const t = (await toast.boundingBox())!, cv = (await page.getByTestId("timeline-canvas").boundingBox())!, st = (await page.locator(".stage-view").boundingBox())!;
  const meets = (a: typeof t, b: typeof t) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  expect(meets(t, cv), `notice ${JSON.stringify(t)} on the timeline ${JSON.stringify(cv)}`).toBe(false);
  expect(t.y).toBeGreaterThanOrEqual(st.y);
  expect(t.y + t.height).toBeLessThanOrEqual(st.y + st.height);
});

test("R24/L17: a music clip's Volume offers Lower under voices (the track's duck), one undo step; a picture's sound does not", async ({ page }, info) => {
  const phone = phoneOf(info);
  await boot(page, phone, [A_FILE, TONE_FILE], 1);
  const tracks = async () => (await project(page)).sequences[0]!.tracks as (Track & { id: string; duck?: { amount_db: number } | null })[];
  const musicTrack = async () => (await tracks()).find((t) => t.kind === "audio" && t.clips.some((c) => !(c as Clip & { link?: string | null }).link))!;
  await expect.poll(async () => !!(await musicTrack()), { timeout: 20_000 }).toBe(true);
  const musicId = (await musicTrack()).clips[0]!.id;
  // Selected once the phone's Media sheet has finished closing after the import (it took the selection with it).
  const pick = () => page.evaluate((id) => (window as unknown as { __overcutStore: { setSelection(s: Set<string>): void } }).__overcutStore.setSelection(new Set([id])), musicId);
  if (phone) await expect.poll(async () => { await pick(); await page.waitForTimeout(300); return page.getByTestId("strip-volume").isVisible(); }).toBe(true);
  else await pick();
  if (phone) await page.getByTestId("strip-volume").click();
  else await page.getByRole("tab", { name: "Audio" }).click();
  const duck = page.getByTestId("audio-duck");
  await expect(duck).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("audio-duck-hint")).toContainText("this music turns down");
  await expect(duck).toContainText("Off"); // audit 4 (M8): the state is said in words
  await duck.click();
  await expect(duck).toHaveAttribute("aria-pressed", "true");
  await expect(duck).toContainText("On");
  await expect.poll(async () => (await musicTrack()).duck?.amount_db).toBe(-12);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await musicTrack()).duck ?? null).toBeNull();
  await expect(duck).toHaveAttribute("aria-pressed", "false");
  // A picture's own sound is the voice, not the music: no switch.
  await selectFirst(page);
  await page.getByRole("tab", { name: "Audio" }).click(); // the open sheet (phone) or Details (desktop) shows the picture's Video tab
  await expect(page.getByTestId("audio-section")).toBeVisible();
  await expect(page.getByTestId("audio-duck")).toHaveCount(0);
});

test("L11: dragging a picked clip scrolls and says once, in a notice, how to move it; an unpicked one says nothing", async ({ page }, info) => {
  test.skip(!phoneOf(info), "a finger drag");
  await boot(page, true, [A_FILE, B_FILE]);
  const toast = page.locator(".toast[data-host]");
  await expect(toast).toHaveText(/^$/, { timeout: 8_000 }); // the import's canvas note has gone
  const canvas = page.getByTestId("timeline-canvas");
  let pps = 0;
  await expect.poll(async () => { const x = Number(await canvas.getAttribute("data-pps")); await page.waitForTimeout(150); pps = Number(await canvas.getAttribute("data-pps")); return x === pps && pps > 0; }).toBe(true);
  const cdp = await page.context().newCDPSession(page);
  const drag = async () => {
    const box = (await canvas.boundingBox())!;
    const x = box.x + 48 + (await originShift(page)) + 1.5 * pps, y = box.y + 60; // the middle of A (0-3 s), away from its edges
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    for (let k = 1; k <= 8; k++) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x - 4 * k, y }] }); await page.waitForTimeout(16); }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(300);
  };
  await drag(); // not picked: a plain scroll, nothing said
  await expect(page.getByTestId("hold-hint")).toHaveCount(0);
  await page.evaluate(() => (window as unknown as { __overcutStore: { setSelection(s: Set<string>): void } }).__overcutStore.setSelection(new Set()));
  await selectFirst(page);
  await page.waitForTimeout(300);
  const before = (await lane(page, "video")).map((c) => c.start).join();
  await drag(); // picked: still a scroll (the clip does not move), and the hint
  await expect(page.getByTestId("hold-hint")).toContainText("hold it for a moment, then drag");
  expect((await lane(page, "video")).map((c) => c.start).join()).toBe(before);
  await page.reload();
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  expect(await page.evaluate(() => localStorage.getItem("overcut.hint.hold"))).toBe("1"); // once, ever
});

test("R19: on a 1280x800 laptop the '+ Video / + Audio' row under three tracks can be scrolled into view and used", async ({ page }, info) => {
  test.skip(phoneOf(info), "the wide track headers (a phone adds tracks from the header menu)");
  await page.setViewportSize({ width: 1280, height: 800 });
  await boot(page, false, [A_FILE, TONE_FILE], 1);
  await expect.poll(async () => (await project(page)).sequences[0]!.tracks.length, { timeout: 20_000 }).toBe(3);
  const canvas = page.getByTestId("timeline-canvas");
  const box = (await canvas.boundingBox())!;
  const RULER = 30, LANE = 60;
  const rowBottom = async () => box.y + RULER + 3 * LANE - Number(await canvas.getAttribute("data-scrolly")) + 10 + 44;
  expect(await rowBottom(), "the row is cut off at rest (a short timeline)").toBeGreaterThan(box.y + box.height);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 400);
  await expect.poll(rowBottom).toBeLessThanOrEqual(box.y + box.height);
  const g = Number(await canvas.getAttribute("data-gutter"));
  const w = Math.floor((g - 28) / 2);
  await page.mouse.click(box.x + 10 + w + 8 + w / 2, (await rowBottom()) - 22); // "+ Audio"
  await expect.poll(async () => (await project(page)).sequences[0]!.tracks.length).toBe(4);
});
