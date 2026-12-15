import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

/**
 * Cut to the beat (AI-12, `docs/features/beat-edit.md`), desktop and phone: three clips (scenes-talk 9 s, solid red and blue 2 s) and a 16 s 120 BPM
 * song (`tests/fixtures/beat120.mp3`). From the palette (desktop) or the strip's More (phone): the sheet shows the count first and changes nothing;
 * applying lays the clips back to back with every later cut on a beat marker (the song's beats are marked in the same step); one undo restores both.
 */
const F = (n: string) => resolve(`tests/fixtures/${n}`);
const T = 705_600_000;

type Clip = { id: string; start: number; duration: number; link?: string };
type Track = { kind: string; clips: Clip[] };
type Seq = { tracks: Track[]; markers?: { time: number; kind?: string }[] };
type Win = { __overcutStore: { getState(): { project: null | { sequences: Seq[] } }; setSelection(s: Set<string>): void; setPlayhead(t: number): void; undo(): Promise<unknown> } };

const seq = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as Win).__overcutStore.getState().project?.sequences[0];
  return { tracks: (s?.tracks ?? []).map((t) => ({ kind: t.kind, clips: t.clips.map((c) => ({ id: c.id, start: c.start, duration: c.duration, link: c.link })) })), beats: (s?.markers ?? []).filter((m) => m.kind === "beat").map((m) => m.time) };
});

test("cut the clips to the song's beat, one undo step", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  test.setTimeout(120_000);
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcutStore?: unknown }).__overcutStore, undefined, { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles([F("scenes-talk.mp4"), F("solid-red.mp4"), F("solid-blue.mp4")]);
  await expect.poll(async () => (await seq(page)).tracks.find((t) => t.kind === "video")?.clips.length ?? 0, { timeout: 30_000 }).toBe(3);
  await page.evaluate(() => (window as unknown as Win).__overcutStore.setPlayhead(0));
  await page.getByTestId("media-input").setInputFiles(F("beat120.mp3"));
  await expect.poll(async () => (await seq(page)).tracks.some((t) => t.kind === "audio" && t.clips.some((c) => !c.link)), { timeout: 30_000 }).toBe(true);
  if (phone) await page.keyboard.press("Escape");
  const before = await seq(page);
  const first = before.tracks.find((t) => t.kind === "video")!.clips[0]!.id;
  await page.evaluate((id) => (window as unknown as Win).__overcutStore.setSelection(new Set([id])), first);

  if (phone) {
    await page.getByTestId("strip-more").click();
    const row = page.getByTestId("strip-beatEdit");
    expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await row.click();
  } else {
    await page.getByTestId("timeline-canvas").click({ position: { x: 300, y: 60 } });
    await page.keyboard.press("Control+k");
    await page.getByTestId("palette-input").fill("beat");
    await expect(page.getByRole("option", { name: /music's beat/ }).first()).toBeVisible();
    await page.getByRole("option", { name: /music's beat/ }).first().click();
  }
  const result = page.getByTestId("smart-result");
  await expect(result).toHaveAttribute("data-count", "3", { timeout: 60_000 });
  await expect(result).toHaveAttribute("data-every", "4"); // 120 BPM: 4 beats = 2 s per shot
  await expect(result).toContainText(/3 cuts on the beat, about 2\s+s per shot/);
  await page.getByTestId("beat-pace-faster").check();
  await expect(result).toHaveAttribute("data-every", "2");
  await page.getByTestId("beat-pace-normal").check();
  expect(await seq(page)).toEqual(before); // nothing changed yet
  await page.screenshot({ path: info.outputPath(`beat-${info.project.name}.png`) });
  await page.getByTestId("smart-apply").click();

  await expect.poll(async () => (await seq(page)).beats.length).toBeGreaterThan(20);
  const after = await seq(page);
  const pics = after.tracks.find((t) => t.kind === "video")!.clips.sort((a, b) => a.start - b.start);
  expect(pics).toHaveLength(3);
  expect(pics[0]!.start).toBe(0);
  const onBeat = (x: number) => after.beats.some((b) => Math.abs(b - x) <= T / 30);
  for (const [i, c] of pics.entries()) {
    if (i) { expect(c.start).toBe(pics[i - 1]!.start + pics[i - 1]!.duration); expect(onBeat(c.start)).toBe(true); }
    expect(onBeat(c.start + c.duration)).toBe(true);
  }
  await page.evaluate(() => (window as unknown as Win).__overcutStore.undo());
  await expect.poll(async () => seq(page)).toEqual(before);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
