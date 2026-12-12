import { expect, test, type Page } from "@playwright/test";
import { openFx } from "./fx-open";
import { resolve } from "node:path";
import { stripTool } from "./phone-tools"; // M5 B0-13: Edit, Crop, Replace, Extend, Detach, Group and Keyframe open from the strip's More

/**
 * Masks on a clip (M4 T2-02, `docs/features/masks.md`): Details > Masks adds shapes, the numbers and the on-canvas handles edit them (one undo step per
 * drag), the keyboard does the same through the handles, a freehand outline is drawn by tapping the preview, and the preview keeps drawing (no GPU error).
 */
const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4"); // 160x120, 30 fps, 1 s
const UNDO = /^Undo( (?!recovery).+)?$/;

interface Mk { id: string; shape: { kind: string; points?: number[][] }; enabled?: boolean; invert?: boolean; x?: { value: number }; y?: { value: number }; width?: { value: number }; rotation?: { value: number }; feather?: { value: number; keys?: unknown[] } }
type Win = { __overcutStore: { getState(): { project: { sequences: { tracks: { kind: string; clips: { id: string; masks?: Mk[] }[] }[] }[] } }; setSelection(s: Set<string>): void } };

const masks = (page: Page): Promise<Mk[]> => page.evaluate(() => (window as unknown as Win).__overcutStore.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!.masks ?? []);

async function openClip(page: Page, phone: boolean): Promise<void> {
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  await page.evaluate(() => {
    const s = (window as unknown as Win).__overcutStore;
    s.setSelection(new Set([s.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!.id]));
  });
  if (phone) await stripTool(page, "edit");
}

test("masks: add shapes, edit numbers, drag and key the handles, reorder, invert, switch off, remove, undo", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await openClip(page, phone);
  // The sheet and sections settle after the selection: click through the DOM where a 44 px target may be mid-slide.
  const click = (id: string) => page.getByTestId(id).evaluate((el) => (el as HTMLElement).click());
  await openFx(page, "mask");
  await expect(page.getByTestId("mask-empty")).toBeVisible();
  expect(await masks(page)).toEqual([]); // a plain clip writes nothing

  await click("mask-add");
  await click("mask-add-ellipse");
  await expect(page.getByTestId("mask-card-0")).toBeVisible();
  let ms = await masks(page);
  expect(ms).toHaveLength(1);
  expect(ms[0]!.shape.kind).toBe("ellipse");
  const id = ms[0]!.id;

  // typed number: width 80 % -> 0.8, one undo step
  await page.getByTestId(`mask-num-${id}-width`).fill("80");
  await page.getByTestId(`mask-num-${id}-width`).blur();
  await expect.poll(async () => (await masks(page))[0]!.width?.value).toBeCloseTo(0.8, 5);
  await page.getByRole("button", { name: UNDO }).first().click();
  await expect.poll(async () => (await masks(page))[0]!.width?.value).toBeCloseTo(0.5, 5);

  // the handles are on the preview; the body moves the mask (pointer), the arrow keys do the same
  await expect(page.getByTestId("mask-handles")).toBeVisible();
  const body = page.getByTestId("mask-body");
  await body.focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Shift+ArrowDown");
  await expect.poll(async () => (await masks(page))[0]!.x?.value).toBeCloseTo(0.52, 5);
  await expect.poll(async () => (await masks(page))[0]!.y?.value).toBeCloseTo(0.6, 5);
  await page.getByRole("button", { name: UNDO }).first().click(); // the burst of presses is one step
  await expect.poll(async () => (await masks(page))[0]!.x?.value).toBeCloseTo(0.5, 5);
  const box = await body.boundingBox();
  expect(box).toBeTruthy();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await page.mouse.down();
  await page.mouse.move(box!.x + box!.width / 2 + 20, box!.y + box!.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await masks(page))[0]!.x?.value ?? 0.5).toBeGreaterThan(0.5);
  await page.getByRole("button", { name: UNDO }).first().click(); // one drag, one step
  await expect.poll(async () => (await masks(page))[0]!.x?.value).toBeCloseTo(0.5, 5);

  // feather: key it at the playhead (the diamond), then remove the key
  await click(`mask-key-${id}-feather`);
  await expect.poll(async () => (await masks(page))[0]!.feather?.keys?.length).toBe(1);
  await click(`mask-key-${id}-feather`);
  await expect.poll(async () => (await masks(page))[0]!.feather?.keys?.length ?? 0).toBe(0);

  // invert, a star, reorder, switch off, remove
  await click("mask-invert-0");
  await expect.poll(async () => (await masks(page))[0]!.invert).toBe(true);
  await click("mask-add");
  await click("mask-add-star");
  await expect(page.getByTestId("mask-card-1")).toBeVisible();
  ms = await masks(page);
  expect(ms[1]!.shape.points).toHaveLength(10);
  await click("mask-up-1");
  await expect.poll(async () => (await masks(page)).map((m) => m.shape.kind)).toEqual(["polygon", "ellipse"]);
  await click("mask-on-0");
  await expect.poll(async () => (await masks(page))[0]!.enabled).toBe(false);
  // the star is a polygon: its corner handles exist and move with the arrow keys
  await click("mask-pick-0");
  await expect(page.getByTestId("mask-point-9")).toBeAttached();
  await page.getByTestId("mask-point-0").focus();
  await page.keyboard.press("ArrowLeft");
  await expect.poll(async () => (await masks(page))[0]!.shape.points![0]![0]).toBeCloseTo(-0.02, 3);
  await click("mask-remove-0");
  await click("mask-remove-0");
  await expect(page.getByTestId("mask-empty")).toBeVisible();
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true");
  expect(errors.filter((e) => !/favicon|Failed to load resource/.test(e))).toEqual([]);
});

test("masks: a freehand outline is drawn by tapping the preview and needs three corners", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  await openClip(page, phone);
  const click = (id: string) => page.getByTestId(id).evaluate((el) => (el as HTMLElement).click());
  await openFx(page, "mask");
  await click("mask-add");
  await click("mask-add-freehand");
  await expect(page.getByTestId("mask-drawing")).toBeVisible();
  await expect(page.getByTestId("mask-draw-done")).toBeDisabled();
  const surface = page.getByTestId("mask-draw-surface");
  const b = (await surface.boundingBox())!;
  for (const [fx, fy] of [[0.2, 0.2], [0.8, 0.25], [0.5, 0.85]] as const) await page.mouse.click(b.x + b.width * fx, b.y + b.height * fy);
  await expect(page.getByTestId("mask-draw-done")).toBeEnabled();
  await click("mask-draw-done");
  await expect.poll(async () => (await masks(page)).length).toBe(1);
  const m = (await masks(page))[0]!;
  expect(m.shape.kind).toBe("polygon");
  expect(m.shape.points).toHaveLength(3);
  expect(m.shape.points![0]![0]).toBeCloseTo(-0.3, 1);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true");
});
