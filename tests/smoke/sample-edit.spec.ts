import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

/**
 * M5P-49 (first impression): "Try the sample" on the empty editor opens a finished little edit made on the device (four painted shots of 4 s with a slow
 * push, a Dissolve on each cut, the sample music to 16 s, a title and an end card) and names the project; a first clip names a new project after itself.
 */
const CLIP = resolve("crates/media/tests/fixtures/flash_click.mp4");
type P = { name?: string; media: { id: string; name: string }[]; sequences: { frame_rate: { num: number; den: number }; tracks: { kind: string; clips: { start: number; duration: number; media: string; text?: { text: string }; transition?: { effect: string } | null; transform?: { scale_x?: { keys?: unknown[] } } }[] }[] }[] };
type Store = { getState(): { project: P }; undo(): Promise<unknown> };

const shape = (page: Page) => page.evaluate(() => {
  const p = (window as unknown as { __overcutStore: Store }).__overcutStore.getState().project, q = p?.sequences[0];
  if (!q) return [];
  const s = (t: number) => Math.round((t / 705_600_000) * 10) / 10;
  return q.tracks.filter((t) => t.clips.length > 0).map((t) => `${t.kind}:` + t.clips.map((c) => `${s(c.start)}+${s(c.duration)}${c.transition ? "~" : ""}${c.transform?.scale_x?.keys?.length ? "z" : ""}${c.text ? `"${c.text.text}"` : ""}`).join(","));
});

test("Try the sample builds a finished 16 s edit and names the project; one undo leaves the plain shots", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.getByTestId("preview-sample").click();
  await expect.poll(() => shape(page), { timeout: 30_000 }).toEqual([
    "video:0+4z,4+4~z,8+4~z,12+4~z",
    "audio:0+16",
    'text:0.2+3.6"Our little trip",12.4+3.4"See you next time"',
  ]);
  await expect(page.locator("input.project-name")).toHaveValue("Our little trip (sample)");
  expect(await page.evaluate(() => (window as unknown as { __overcutStore: Store }).__overcutStore.getState().project?.media.map((m) => m.name))).toEqual(["Beach.jpg", "Hills at dawn.jpg", "City lights.jpg", "Sunset.jpg", "Sample music.m4a"]);
  await expect(page.getByTestId("tl-fit-done")).toHaveCount(0); // the import's "music trimmed to the video" notice is gone: its Undo would undo the edit
  // Round 2 journey (dad, mouse): the sample button goes once the media lands; focus went to the time button, so his first Space opened "Go to time".
  await expect(page.getByTestId("timecode-button")).not.toBeFocused();
  await page.keyboard.press("Space");
  await expect(page.locator("button.play")).toHaveAttribute("aria-label", "Pause");
  await page.keyboard.press("Space");
  await expect(page.locator("button.play")).toHaveAttribute("aria-label", "Play");
  if (process.env.AG_SHOTS) await page.screenshot({ path: `${process.env.AG_SHOTS}/sample-${page.viewportSize()!.width}.png` });
  await page.evaluate(() => (window as unknown as { __overcutStore: Store }).__overcutStore.undo());
  await expect.poll(() => shape(page)).toEqual(["video:0+3,3+3,6+3,9+3", "audio:0+12"]);
});

test("a new project is named after its first clip", async ({ page }, info) => {
  test.setTimeout(60_000);
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (info.project.name === "phone") await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  await expect(page.locator("input.project-name")).toHaveValue(/^flash click - \S+ \S+$/);
});
