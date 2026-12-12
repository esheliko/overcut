import { expect, test, type Page } from "@playwright/test";
import { openFx } from "./fx-open";
import { resolve } from "node:path";
import { stripTool } from "./phone-tools"; // M5 B0-13: Edit, Crop, Replace, Extend, Detach, Group and Keyframe open from the strip's More

/**
 * LUTs and blend modes (M4 T1-07 / T1-08, `docs/features/effects.md`): a `.cube` file is imported in Details > Effects, read by the compositor's Rust
 * parser, kept in the device library, referenced by the clip (hash + name) and drawn in the preview; a bad file is explained by line; the blend
 * picker in Transform sets the clip's mode as one undoable edit.
 */
const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4"); // 160x120, colourful from the first frame
const UNDO = /^Undo( (?!recovery).+)?$/;

type Hook = { gpu(): Promise<{ canvas: { width: number; height: number } }>; probe(x: number, y: number): Promise<number[]> };
type Win = { __overcutStore: { getState(): { project: { sequences: { tracks: { kind: string; clips: { id: string; blend?: string; effects?: { id: string; effect: string; lut?: { key: string; name: string } }[] }[] }[] }[] } }; setSelection(s: Set<string>): void } };

const clip = (page: Page) => page.evaluate(() => (window as unknown as Win).__overcutStore.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!);
const centre = (page: Page): Promise<number[]> =>
  page.evaluate(async () => {
    const h = (window as unknown as { __overcutPreview: Hook }).__overcutPreview;
    const { canvas } = await h.gpu();
    return h.probe(Math.round(canvas.width / 2), Math.round(canvas.height / 2));
  });

/** A 2-point cube that maps every colour to black. */
const BLACK_CUBE = "TITLE \"Black\"\nLUT_3D_SIZE 2\n" + Array.from({ length: 8 }, () => "0 0 0").join("\n") + "\n";

test("LUT: import a .cube, the clip keeps a reference, the preview changes; a bad file is explained; blend mode is one undo step", async ({ page }, info) => {
  test.setTimeout(120_000);
  const phone = info.project.name === "phone";
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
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
  const before = await centre(page);
  expect(Math.max(...before)).toBeGreaterThan(40);

  // Blend: a picker in Transform; one change is one undo step.
  await expect(page.getByTestId("insp-blend")).toHaveValue("normal");
  await page.getByTestId("insp-blend").selectOption("multiply");
  await expect.poll(async () => (await clip(page)).blend).toBe("multiply");
  await page.getByRole("button", { name: UNDO }).first().click();
  await expect.poll(async () => (await clip(page)).blend).toBeUndefined();

  // The LUT effect, imported from a file.
  await openFx(page, "effects");
  await page.getByTestId("fx-add").click();
  await page.getByTestId("fx-pick-overcut.lut").click();
  const fx = (await clip(page)).effects![0]!;
  await expect(page.getByTestId(`fx-lut-${fx.id}`)).toBeVisible();

  // A broken file names its line and changes nothing.
  await page.getByTestId(`fx-lut-file-${fx.id}`).setInputFiles({ name: "broken.cube", mimeType: "text/plain", buffer: Buffer.from("LUT_3D_SIZE 2\n0 0 0\n0 0 x\n") });
  await expect(page.getByTestId(`fx-lut-problem-${fx.id}`)).toContainText("line 3");
  expect((await clip(page)).effects![0]!.lut).toBeUndefined();

  // A good one: referenced by hash and name, drawn (the whole picture goes black).
  await page.getByTestId(`fx-lut-file-${fx.id}`).setInputFiles({ name: "black.cube", mimeType: "text/plain", buffer: Buffer.from(BLACK_CUBE) });
  await expect.poll(async () => (await clip(page)).effects![0]!.lut?.name).toBe("black.cube");
  expect((await clip(page)).effects![0]!.lut!.key).toMatch(/^lut-[0-9a-f]{16}$/);
  await expect(page.getByTestId(`fx-lut-select-${fx.id}`)).toHaveValue((await clip(page)).effects![0]!.lut!.key);
  await expect.poll(async () => Math.max(...(await centre(page))), { timeout: 10_000 }).toBeLessThan(6);

  // None again: the picture is back.
  await page.getByTestId(`fx-lut-select-${fx.id}`).selectOption("");
  await expect.poll(async () => (await clip(page)).effects![0]!.lut).toBeUndefined();
  await expect.poll(async () => Math.max(...(await centre(page))), { timeout: 10_000 }).toBeGreaterThan(40);
  expect(errors).toEqual([]);
});
