import { expect, test, type Page } from "@playwright/test";
import { openFx } from "./fx-open";
import { resolve } from "node:path";
import { reveal, stripTool } from "./phone-tools"; // M5 B0-13: Edit, Crop, Replace, Extend, Detach, Group and Keyframe open from the strip's More

/**
 * Colour tools and looks (M4 T1-03 / T1-04): Details > Colour and looks adds a colour tool with its controls, applies a starter look, scales its
 * strength (a slider drag is one undo step), swaps looks in place, saves the clip's stack as "my look" and applies it to a clip, with the
 * preview still drawing,.
 */
const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4");
const UNDO = /^Undo( (?!recovery).+)?$/;
interface Fx { id: string; effect: string; values: { value: number }[] }
type Win = { __overcutStore: { getState(): { project: { sequences: { tracks: { kind: string; clips: { id: string; effects?: Fx[] }[] }[] }[] } }; setSelection(s: Set<string>): void } };
const stack = (page: Page): Promise<Fx[]> => page.evaluate(() => (window as unknown as Win).__overcutStore.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!.effects ?? []);

test("colour: add a tool, apply a look, change its strength, swap it, save my look", async ({ page }, info) => {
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
  await page.evaluate(() => {
    const s = (window as unknown as Win).__overcutStore;
    s.setSelection(new Set([s.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!.id]));
  });
  if (phone) await stripTool(page, "edit");
  await openFx(page, "colour");
  await reveal(page.getByTestId("col-empty")); // M5 B0-16: open its part of the phone sheet
  await expect(page.getByTestId("col-empty")).toBeVisible();
  expect(await stack(page)).toEqual([]);

  // A colour tool (EP-16): Brightness is a slider in Adjust; its first move adds Exposure, its other values open under More.
  await reveal(page.getByTestId("col-quick-overcut.colour-exposure")); // M5 B0-16: open its part of the phone sheet
  await page.getByTestId("col-quick-overcut.colour-exposure").press("ArrowRight");
  await expect.poll(async () => (await stack(page)).map((e) => e.effect)).toEqual(["overcut.colour-exposure"]);
  expect((await stack(page))[0]!.values[0]!.value).toBeCloseTo(0.015, 5);
  await page.getByTestId("col-quick-more-overcut.colour-exposure").click();
  await reveal(page.getByTestId("col-card-overcut.colour-exposure")); // M5 B0-16: open its part of the phone sheet
  await expect(page.getByTestId("col-card-overcut.colour-exposure")).toBeVisible();
  const fx = await stack(page);
  await page.getByTestId(`fx-num-${fx[0]!.id}-0`).fill("1.5");
  await page.getByTestId(`fx-num-${fx[0]!.id}-0`).blur();
  await expect.poll(async () => (await stack(page))[0]!.values[0]!.value).toBeCloseTo(1.5, 5);

  // A look: applied at full strength, strength scales, a second look takes its place.
  await reveal(page.getByTestId("col-look-overcut.look-noir")); // M5 B0-16: open its part of the phone sheet
  await page.getByTestId("col-look-overcut.look-noir").click();
  await expect.poll(async () => (await stack(page)).map((e) => e.effect)).toEqual(["overcut.colour-exposure", "overcut.look-noir"]);
  await expect(page.getByTestId("col-look-overcut.look-noir")).toHaveAttribute("aria-pressed", "true");
  const slider = page.getByTestId("col-strength-slider");
  await slider.focus();
  await slider.press("ArrowLeft");
  await expect.poll(async () => (await stack(page))[1]!.values[0]!.value).toBeCloseTo(0.99, 5);
  await page.getByTestId("col-look-overcut.look-sepia").click();
  await expect.poll(async () => (await stack(page)).map((e) => e.effect)).toEqual(["overcut.colour-exposure", "overcut.look-sepia"]);
  expect((await stack(page))[1]!.values[0]!.value).toBeCloseTo(0.99, 5); // the strength carried over
  await page.getByRole("button", { name: UNDO }).first().click();
  await expect.poll(async () => (await stack(page)).map((e) => e.effect)).toEqual(["overcut.colour-exposure", "overcut.look-noir"]); // one step undoes the swap
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true");

  // My look: save the stack, clear the clip, bring it back.
  await reveal(page.getByTestId("col-save")); // M5 B0-16: open its part of the phone sheet
  await page.getByTestId("col-save").click();
  await page.getByTestId("col-save-name").fill("Mine");
  await page.getByTestId("col-save-name").press("Enter");
  await expect(page.getByTestId("col-mine-Mine")).toBeVisible();
  await reveal(page.getByTestId("col-look-remove")); // M5 B0-16: open its part of the phone sheet
  await page.getByTestId("col-look-remove").click();
  await reveal(page.getByTestId("col-remove-overcut.colour-exposure")); // M5 B0-16: open its part of the phone sheet
  await page.getByTestId("col-remove-overcut.colour-exposure").click();
  await expect.poll(stack.bind(null, page)).toEqual([]);
  await reveal(page.getByTestId("col-mine-Mine")); // M5 B0-16: open its part of the phone sheet
  await page.getByTestId("col-mine-Mine").getByRole("button").first().click();
  await expect.poll(async () => (await stack(page)).map((e) => e.effect)).toEqual(["overcut.colour-exposure", "overcut.look-noir"]);

  // A saved look has a strength mineSlider (W2-5): half strength halves the look's own strength.
  const full = (await stack(page)).find((e) => e.effect === "overcut.look-noir")!.values[0]!.value;
  const mineSlider = page.getByTestId("col-mine-strength-slider");
  await expect(mineSlider).toBeVisible();
  await mineSlider.fill("50");
  await expect.poll(async () => (await stack(page)).find((e) => e.effect === "overcut.look-noir")?.values[0]?.value).toBeCloseTo(full * 0.5, 2);
  await mineSlider.fill("100");
  await expect.poll(async () => (await stack(page)).find((e) => e.effect === "overcut.look-noir")?.values[0]?.value).toBeCloseTo(full, 2);

  // Curves (T1-03b): the editor's handles move the curve's values from the keyboard; reset brings the line back.
  await reveal(page.getByTestId("col-add-overcut.curves")); // M5 B0-16: open its part of the phone sheet
  await page.getByTestId("col-add-overcut.curves").click();
  const curves = page.getByTestId("curves-editor");
  await expect(curves).toBeVisible();
  const handle = curves.getByTestId("curves-handle-1");
  await handle.focus();
  for (let i = 0; i < 5; i++) await handle.press("ArrowUp");
  await expect.poll(async () => (await stack(page)).find((e) => e.effect === "overcut.curves")?.values[1]?.value).toBeCloseTo(1 / 3 + 0.05, 2);
  await expect(page.getByTestId("curves-reset")).toBeEnabled();
  await page.getByTestId("curves-reset").click();
  await expect.poll(async () => (await stack(page)).find((e) => e.effect === "overcut.curves")?.values[1]?.value).toBeCloseTo(1 / 3, 2);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true");

  expect(errors.filter((e) => !/favicon|Failed to load resource/.test(e))).toEqual([]);
});
