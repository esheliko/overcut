import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

/**
 * M4 T2-03 (`docs/features/nested.md`): an adjustment layer from the Effects tool and from the palette. It lands on a video track above the
 * picture, selected, with the effect catalogue open; an effect goes on it; it has no Transition tab; the preview keeps drawing; one undo removes it.
 */
const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4"); // 160x120, 30 fps, 1 s

interface C { id: string; start: number; duration: number; adjustment?: boolean; effects?: { effect: string }[] }
interface T { id: string; kind: string; name: string; clips: C[] }
type Win = { __overcutStore: { getState(): { project: { sequences: { tracks: T[] }[] }; selection: Set<string> }; setSelection(s: Set<string>): void } };
const tracks = (page: Page): Promise<T[]> => page.evaluate(() => (window as unknown as Win).__overcutStore.getState().project.sequences[0]!.tracks);
const adjustments = async (page: Page): Promise<C[]> => (await tracks(page)).flatMap((t) => t.clips.filter((c) => c.adjustment));
const click = (page: Page, id: string) => page.getByTestId(id).first().evaluate((el) => (el as HTMLElement).click()); // the phone sheet may still be settling

test("an adjustment layer from the Effects tool and the palette changes what is below it, and one undo removes it (T2-03)", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  await page.evaluate(() => (window as unknown as Win).__overcutStore.setSelection(new Set()));
  if (phone) await page.keyboard.press("Escape"); // the Media sheet

  // Effects tool, nothing selected: "Add adjustment layer" puts one over the picture on a new video track and opens the catalogue on it.
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Effects", exact: true }).click();
  await expect(page.getByTestId("fx-tool-empty")).toBeVisible();
  await click(page, "fx-tool-adjust");
  await expect.poll(async () => (await adjustments(page)).length).toBe(1);
  const t1 = await tracks(page);
  const video = t1.filter((t) => t.kind === "video");
  expect(video.map((t) => t.name)).toEqual(["V1", "V2"]);
  const [adj] = await adjustments(page);
  expect(video[1]!.clips.map((c) => c.id)).toEqual([adj!.id]);
  await expect.poll(() => page.evaluate(() => [...(window as unknown as Win).__overcutStore.getState().selection])).toEqual([adj!.id]);
  await expect(page.getByTestId("fx-tab-transition")).toHaveCount(0);
  await expect(page.getByTestId("fx-picker")).toBeAttached();
  await click(page, "fx-pick-overcut.vignette");
  await expect.poll(async () => (await adjustments(page))[0]!.effects?.map((e) => e.effect)).toEqual(["overcut.vignette"]);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true");

  // One undo step takes the effect off, the next the layer and its track.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await adjustments(page)).length).toBe(0);
  expect((await tracks(page)).filter((t) => t.kind === "video").length).toBe(1);

  if (!phone) {
    // The palette finds it by plain words (keyboard parity).
    await page.keyboard.press("Control+k");
    await page.getByTestId("palette-input").fill("adjustment layer");
    await expect(page.getByTestId("palette").getByRole("option").first()).toContainText("Add adjustment layer");
    await page.getByTestId("palette-input").press("Enter");
    await expect.poll(async () => (await adjustments(page)).length).toBe(1);
  }
  expect(errors.filter((e) => !/favicon|Failed to load resource/.test(e))).toEqual([]);
});
