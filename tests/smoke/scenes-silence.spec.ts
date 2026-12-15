import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

/**
 * M5 lane AQ (`docs/features/scenes-silence.md`), desktop 1280x800 and phone 390x844, on `tests/fixtures/scenes-talk.mp4` (9 s: hard cuts at 3 s and
 * 6 s, quiet at 2.5-4.5 s and 6.5-9 s):
 * - Split into scenes (desktop: the clip's right-click menu; phone: the strip's More): the sheet finds 3 scenes, applying splits the picture and its
 *   sound at 3 s and 6 s, one undo takes it back;
 * - Remove silent parts (desktop: the command palette; phone: More): 2 quiet parts; applying takes them out and closes the gaps (picture and sound
 *   stay together), one undo takes it back.
 */
const VIDEO = resolve("tests/fixtures/scenes-talk.mp4");
const T = 705_600_000;

type Clip = { id: string; start: number; duration: number };
type Track = { kind: string; clips: Clip[] };
type Win = { __overcutStore: { getState(): { project: null | { sequences: { tracks: Track[] }[] } }; setSelection(s: Set<string>): void; undo(): Promise<unknown> } };

const tracks = (page: Page) => page.evaluate(() => ((window as unknown as Win).__overcutStore.getState().project?.sequences[0]?.tracks ?? []).map((t) => ({ kind: t.kind, clips: t.clips.map((c) => ({ id: c.id, start: c.start, duration: c.duration })) })));
const secs = (cs: Clip[]) => cs.map((c) => [Math.round((c.start / T) * 100) / 100, Math.round((c.duration / T) * 100) / 100]);

async function open(page: Page, phone: boolean, which: "scenes" | "silence", clip: string): Promise<void> {
  await page.evaluate((id) => (window as unknown as Win).__overcutStore.setSelection(new Set([id])), clip);
  if (phone) {
    await page.getByTestId("strip-more").click();
    const row = page.getByTestId(`strip-${which}`);
    expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await row.click();
  } else if (which === "scenes") {
    const box = (await page.getByTestId("timeline-canvas").boundingBox())!;
    await page.mouse.click(box.x + 300, box.y + 60, { button: "right" });
    await page.getByTestId("tl-clip-scenes").click();
  } else {
    await page.getByTestId("timeline-canvas").click({ position: { x: 300, y: 60 } });
    await page.keyboard.press("Control+k");
    await page.getByTestId("palette-input").fill("silent parts");
    await expect(page.getByRole("option", { name: /Remove silent parts/ }).first()).toBeVisible();
    await page.keyboard.press("Enter");
  }
}

test("split a clip into scenes, then remove its silent parts, each one undo step", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  test.setTimeout(120_000);
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcutStore?: unknown }).__overcutStore, undefined, { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(VIDEO);
  await expect.poll(async () => (await tracks(page)).find((t) => t.kind === "video")?.clips.length ?? 0, { timeout: 30_000 }).toBe(1);
  if (phone) await page.keyboard.press("Escape");
  const pic = (await tracks(page)).find((t) => t.kind === "video")!.clips[0]!;
  const v1 = async () => (await tracks(page)).find((t) => t.kind === "video")!.clips;
  const a1 = async () => (await tracks(page)).find((t) => t.kind === "audio")!.clips;

  // Split into scenes: the count first, nothing changed until Split.
  await open(page, phone, "scenes", pic.id);
  await expect(page.getByTestId("smart-result")).toHaveAttribute("data-count", "3", { timeout: 60_000 });
  const marks = page.getByTestId("timeline-canvas");
  await expect(marks).toHaveAttribute("data-smart-marks", "2/0"); // the two scene changes are marked on the clip before Apply
  await expect(page.getByTestId("smart-map")).toBeVisible();
  expect(await v1()).toHaveLength(1);
  await page.screenshot({ path: info.outputPath(`scenes-${info.project.name}.png`) });
  await page.getByTestId("smart-apply").click();
  await expect.poll(async () => secs(await v1())).toEqual([[0, 3], [3, 3], [6, 3]]);
  await expect(marks).toHaveAttribute("data-smart-marks", ""); // and gone once applied
  expect(secs(await a1())).toEqual([[0, 3], [3, 3], [6, 3]]);
  await page.evaluate(() => (window as unknown as Win).__overcutStore.undo());
  await expect.poll(async () => secs(await v1())).toEqual([[0, 9]]);

  // Remove silent parts: 2 quiet parts (2.5-4.5 s inside, 6.5-9 s at the end), cut out with the gaps closed.
  await open(page, phone, "silence", pic.id);
  await expect(page.getByTestId("smart-result")).toHaveAttribute("data-count", "2", { timeout: 60_000 });
  await expect(marks).toHaveAttribute("data-smart-marks", "0/2");
  await page.screenshot({ path: info.outputPath(`silence-${info.project.name}.png`) });
  await page.getByTestId("smart-apply").click();
  await expect.poll(async () => (await v1()).length).toBe(2);
  const pics = await v1(), sounds = await a1();
  expect(secs(sounds)).toEqual(secs(pics)); // picture and sound stay together
  const total = pics.reduce((n, c) => n + c.duration, 0) / T;
  expect(total).toBeGreaterThan(4.6); // 9 s less ~1.7 s and ~2.35 s of quiet (each kept 0.15 s next to the talk)
  expect(total).toBeLessThan(5.3);
  expect(pics[1]!.start).toBe(pics[0]!.start + pics[0]!.duration); // the gap closed
  await page.evaluate(() => (window as unknown as Win).__overcutStore.undo());
  await expect.poll(async () => secs(await v1())).toEqual([[0, 9]]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
