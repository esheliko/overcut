import { expect, test, type Page } from "@playwright/test";
import { openFx } from "./fx-open";
import { resolve } from "node:path";
import { reveal, stripTool } from "./phone-tools"; // M5 B0-13: Edit, Crop, Replace, Extend, Detach, Group and Keyframe open from the strip's More

/**
 * M4 lane J (UX-4..7): effect sliders are wide enough to drag, keyboard focus lands on a new effect's first control, chroma key starts on pure green and
 * has an eyedropper (no opacity), "Copy effects" / "Paste effects" move a stack between clips, a preset REPLACES a stack (never twice), the Colour and
 * looks section stays open across clips, looks show a picture.
 */
const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4"); // 160x120, 30 fps, 1 s
const SECOND = "0000000000000000000000000000bb01";

interface Fx { id: string; effect: string; enabled?: boolean; values: { value: number }[] }
type Win = { __overcutStore: { getState(): { project: { sequences: { tracks: { kind: string; clips: { id: string; effects?: Fx[] }[] }[] }[] } }; setSelection(s: Set<string>): void; apply(o: unknown): Promise<unknown> } };

const clipFx = (page: Page, n: number): Promise<Fx[]> => page.evaluate((k) => (window as unknown as Win).__overcutStore.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[k]!.effects ?? [], n);
const select = (page: Page, n: number): Promise<void> => page.evaluate((k) => {
  const s = (window as unknown as Win).__overcutStore;
  s.setSelection(new Set([s.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[k]!.id]));
}, n);
const command = (page: Page, detail: object): Promise<void> => page.evaluate((d) => { window.dispatchEvent(new CustomEvent("overcut:command", { detail: d })); }, detail);

async function open(page: Page, phone: boolean): Promise<void> {
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  await page.evaluate(async (id) => {
    const s = (window as unknown as Win).__overcutStore;
    const c = s.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!;
    await s.apply({ op: "split", clip: c.id, at: 352_800_000, new_id: id });
  }, SECOND);
  await select(page, 0);
  if (phone) await stripTool(page, "edit");
}

test("effects: sliders are wide, focus lands on the new effect, a preset replaces the stack, copy and paste move it", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  await open(page, phone);
  await openFx(page, "effects");
  await page.getByTestId("fx-add").click();
  await page.getByTestId("fx-pick-overcut.vignette").click();
  await expect(page.getByTestId("fx-card-0")).toBeVisible();
  // UX-5: focus is on the new effect's first control (the slider), not the page start.
  await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? "")).toMatch(/^fx-slider-/);
  // UX-4: the slider is wide enough to drag (it was 23 px at 1024 and 1280).
  const box = await page.locator('[data-testid^="fx-slider-"]').first().boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(110);
  expect(box!.height).toBeGreaterThanOrEqual(44 - 1);

  // UX-7: a preset replaces; applying it twice leaves one vignette.
  await page.getByTestId("fx-save-preset").click();
  await page.getByTestId("fx-preset-name").fill("One");
  await page.getByTestId("fx-preset-ok").click();
  const apply = page.getByTestId("fx-preset-One").getByRole("button").first();
  await apply.click();
  await apply.click();
  await expect.poll(async () => (await clipFx(page, 0)).length).toBe(1);

  // UX-7: Copy effects / Paste effects (palette commands) put clip 1's stack on clip 2, replacing what it had.
  await command(page, { c: "fxClipboard", act: "copy" });
  await select(page, 1);
  await command(page, { c: "fxClipboard", act: "paste" });
  await expect.poll(async () => (await clipFx(page, 1)).map((e) => e.effect)).toEqual(["overcut.vignette"]);
  await command(page, { c: "fxClipboard", act: "paste" });
  await expect.poll(async () => (await clipFx(page, 1)).length).toBe(1);
  expect((await clipFx(page, 1))[0]!.id).not.toBe((await clipFx(page, 0))[0]!.id);
});

test("chroma key: starts on pure green, no opacity, the eyedropper picks from the picture in one undo step", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  await open(page, phone);
  await openFx(page, "effects");
  await page.getByTestId("fx-add").click();
  await page.getByTestId("fx-pick-overcut.chroma-key").click();
  const [fx] = await clipFx(page, 0);
  expect(fx!.values.slice(0, 4).map((v) => v.value)).toEqual([0, 1, 0, 1]); // pure green (UX-6)
  await expect(page.getByTestId(`fx-num-${fx!.id}-3`)).toHaveCount(0); // no opacity slider on a key colour
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true");

  await page.getByTestId(`fx-pick-colour-${fx!.id}`).click();
  await expect(page.getByTestId("pick-layer")).toBeVisible();
  expect((await clipFx(page, 0))[0]!.enabled).toBe(false); // off while picking, so the picture is the screen's own colour
  await page.getByTestId("pick-layer").click({ position: { x: 20, y: 20 } });
  await expect(page.getByTestId("pick-layer")).toHaveCount(0);
  await expect.poll(async () => (await clipFx(page, 0))[0]!.enabled).not.toBe(false);
  const after = (await clipFx(page, 0))[0]!.values.slice(0, 3).map((v) => v.value);
  for (const v of after) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
  // switch off, pick and the new colour are one undo step: one Undo returns to the pure green default
  await page.getByRole("button", { name: /^Undo( (?!recovery).+)?$/ }).first().click();
  await expect.poll(async () => (await clipFx(page, 0))[0]!.values.slice(0, 3).map((v) => v.value)).toEqual([0, 1, 0]);
  await expect.poll(async () => (await clipFx(page, 0))[0]!.enabled).not.toBe(false);
});

test("colour and looks: the section stays open on the next clip and looks show a picture", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  await open(page, phone);
  await openFx(page, "colour");
  await expect(page.getByTestId("colour")).toBeVisible();
  await select(page, 1);
  await expect(page.getByTestId("colour")).toBeVisible();
  await reveal(page.locator(".col-look-thumb")); // M5 B0-16: open its part of the phone sheet
  await expect(page.locator(".col-look-thumb").first()).toBeVisible({ timeout: 30_000 });
});
