import { expect, test, type Page } from "@playwright/test";
import { openFx } from "./fx-open";
import { resolve } from "node:path";
import { reveal, stripTool } from "./phone-tools"; // M5 B0-13: Edit, Crop, Replace, Extend, Detach, Group and Keyframe open from the strip's More

/**
 * M4 lane R (design round, docs/m4/design-round.md): the effect stack folds to one row per effect with one open at a time, the picker lists what
 * was used last first, Presets is hidden until there is something to save and then says what it is for, Colour shows Looks first.
 */
const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4"); // 160x120, 30 fps, 1 s

type Win = { __overcutStore: { getState(): { project: { sequences: { tracks: { kind: string; clips: { id: string; effects?: { id: string; effect: string }[] }[] }[] }[] } }; setSelection(s: Set<string>): void } };
const stack = (page: Page) => page.evaluate(() => (window as unknown as Win).__overcutStore.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!.effects ?? []);

async function open(page: Page, phone: boolean): Promise<void> {
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
  await page.evaluate(() => { const s = (window as unknown as Win).__overcutStore; s.setSelection(new Set([s.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!.id])); });
  if (phone) await stripTool(page, "edit");
}

test("effects: one row per effect, one open at a time; recently used first; presets explain themselves", async ({ page }, info) => {
  await open(page, info.project.name === "phone");
  await openFx(page, "effects");
  await expect(page.getByTestId("fx-empty")).toBeVisible();
  await expect(page.getByTestId("fx-presets")).toHaveCount(0); // nothing to save, nothing saved

  await page.getByTestId("fx-add").click();
  await expect(page.getByTestId("fx-group-recent")).toHaveCount(0); // a fresh device has no recents
  await page.getByTestId("fx-pick-overcut.vignette").click();
  await expect(page.getByTestId("fx-presets-none")).toBeVisible();
  await page.getByTestId("fx-add").click();
  await expect(page.getByTestId("fx-recent-overcut.vignette")).toBeVisible();
  await page.getByTestId("fx-pick-overcut.grain").click();
  const [a, b] = await stack(page);

  // The new one is open, the first folded to its row (its controls are gone, its switch and remove stay).
  await expect(page.getByTestId("fx-fold-1")).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByTestId("fx-fold-0")).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByTestId(`fx-slider-${a!.id}-0`)).toHaveCount(0);
  await expect(page.getByTestId("fx-on-0")).toBeVisible();
  expect((await page.getByTestId("fx-card-0").boundingBox())!.height).toBeLessThanOrEqual(52);
  await expect(page.getByTestId("fx-up-1")).toBeVisible();

  // Opening the first folds the second.
  await page.getByTestId("fx-fold-0").click();
  await expect(page.getByTestId(`fx-slider-${a!.id}-0`)).toBeVisible();
  await expect(page.getByTestId(`fx-slider-${b!.id}-0`)).toHaveCount(0);
  await expect(page.getByTestId("fx-fold-1")).toHaveAttribute("aria-expanded", "false");

  // Recently used: newest first.
  await page.getByTestId("fx-add").click();
  const recent = page.getByTestId("fx-group-recent").locator("button");
  await expect(recent).toHaveCount(2);
  await expect(recent.first()).toHaveAttribute("data-testid", "fx-recent-overcut.grain");
});

test("colour: looks come before the colour tools", async ({ page }, info) => {
  await open(page, info.project.name === "phone");
  await openFx(page, "colour");
  await reveal(page.getByTestId("col-looks")); // M5 B0-16: open its part of the phone sheet
  await expect(page.getByTestId("col-looks")).toBeVisible();
  const order = await page.evaluate(() => {
    const looks = document.querySelector("[data-testid=col-looks]")!, tools = document.querySelector("[data-testid=col-tools]")!;
    return Boolean(looks.compareDocumentPosition(tools) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
  expect(order).toBe(true);
});
