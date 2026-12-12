import AxeBuilder from "@axe-core/playwright";
import { resolve } from "node:path";
import { expect, openBare, pickFiles, tabTo, test, typeInto } from "./keyboard-only";
import type { Locator, Page } from "@playwright/test";

/**
 * M4 exit criterion A11Y (docs/m4/LEDGER.md): every new M4 flow by keyboard only (the helper makes any pointer call fail the test), and axe serious/critical
 * = 0 on each new panel. Desktop 1280x800 (the phone project has no keyboard). Import with Ctrl/Cmd+I, select the clip with Alt+T then Enter, reach the Effects tool
 * (effects, colour, masks: M4 UX rethink) with Alt+7 and the arrow keys.
 * Adjustment layers and nested clips (lane L, lane S): add, make, open and return by keyboard, axe on the layer's Details tab and the nest bar.
 */
const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4"); // 160x120, 30 fps, 1 s
const CUBE = Buffer.from("LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n");
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

test.skip(({ isMobile }) => isMobile, "desktop keyboard journey (the phone project has no keyboard)");

type Win = { __overcutStore: { getState(): { project: { sequences: { tracks: { kind: string; clips: { id: string; blend?: string; masks?: unknown[]; transition?: { effect: string }; effects?: { id: string; effect: string; enabled?: boolean; values: { value: number; keys?: unknown[] }[]; lut?: { key: string } }[] }[] }[] }[] } }; apply(o: unknown): Promise<unknown> } };
const clips = (page: Page) => page.evaluate(() => (window as unknown as Win).__overcutStore.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips);
const stack = async (page: Page, n = 0) => (await clips(page))[n]!.effects ?? [];

/** axe serious/critical on `include` (the whole page when omitted), after finite animations end. */
async function axe(page: Page, label: string, include?: string): Promise<void> {
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined))));
  let b = new AxeBuilder({ page }).withTags(TAGS);
  if (include) b = b.include(include);
  const r = await b.analyze();
  const bad = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);
  expect(bad, `axe serious/critical on ${label}`).toEqual([]);
}

/** Imports the clip(s), selects the first one and leaves focus on the timeline. */
async function start(page: Page, n = 1): Promise<void> {
  await openBare(page);
  await pickFiles(page, Array(n).fill(CLIP), "ControlOrMeta+I");
  await expect(page.locator("#tl-summary")).toContainText(`${n} clip`, { timeout: 30_000 });
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  await page.keyboard.press("Alt+T");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("tl-selected")).toContainText("1 clip");
}

/** Reaches a control with Shift+Tab from the timeline (or Tab when already past it) and presses `key` on it. */
async function open(page: Page, id: string, key = "Enter"): Promise<void> {
  const el = page.getByTestId(id);
  await tabTo(page, el, 80, "Shift+Tab");
  await page.keyboard.press(key);
}
/** Reaches `target` with Tab, or with Shift+Tab when it lies before the focus (the preview's handles, a card's header controls). */
async function reach(page: Page, target: Locator, max = 80): Promise<void> {
  try { await tabTo(page, target, 40, "Shift+Tab"); } catch { await tabTo(page, target, max + 40); }
}
const press = async (page: Page, id: string, key = "Enter", max = 80): Promise<void> => { await reach(page, page.getByTestId(id), max); await page.keyboard.press(key); };
/** M4 UX rethink: effects, colour and masks live in the Effects tool only. Alt+7 opens it, the arrow keys pick the tab. */
async function fxTab(page: Page, tab: "effects" | "transition" | "colour" | "mask"): Promise<void> {
  await page.keyboard.press("Alt+7");
  await expect(page.getByTestId("fx-tool")).toBeVisible();
  await reach(page, page.getByTestId("fx-tab-effects"));
  for (let i = 0; i < ["effects", "transition", "colour", "mask"].indexOf(tab); i++) await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId(`fx-tab-${tab}`)).toHaveAttribute("aria-selected", "true");
  // Alt+7 opens the catalogue on the Effects tab; close it so each test starts from the plain stack.
  if (tab === "effects" && (await page.getByTestId("fx-add").getAttribute("aria-expanded")) === "true") await press(page, "fx-add");
}

test("effects: add, edit, key, reorder, remove, preset, by keyboard; axe on the panel and the picker", async ({ page }) => {
  await start(page);
  await fxTab(page, "effects");
  await expect(page.getByTestId("fx-empty")).toBeVisible();
  await axe(page, "Details > Effects (empty)", "[data-testid=effects]");
  await press(page, "fx-add");
  await expect(page.getByTestId("fx-picker")).toBeVisible();
  await axe(page, "effect picker", "[data-testid=fx-picker-wrap]");
  await press(page, "fx-pick-overcut.vignette");
  // Focus lands on the new effect's first control (UX-5), no Tab hunt.
  await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? "")).toMatch(/^fx-(slider|num)-/);
  const [v] = await stack(page);
  await expect(page.getByTestId("fx-card-0")).toBeVisible();
  await axe(page, "effect card", "[data-testid=effects]");

  // A value typed in the number field.
  const num = page.getByTestId(`fx-num-${v!.id}-0`);
  await tabTo(page, num, 6);
  await typeInto(page, "25");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await stack(page))[0]!.values[0]!.value).toBeCloseTo(0.25, 5);
  // A keyframe on it.
  await press(page, `fx-key-${v!.id}-0`, "Enter", 6);
  await expect.poll(async () => (await stack(page))[0]!.values[0]!.keys?.length).toBe(1);
  // A second effect, moved up, switched off, then removed.
  await press(page, "fx-add");
  await press(page, "fx-pick-overcut.rgb-split");
  await expect(page.getByTestId("fx-card-1")).toBeVisible();
  await press(page, "fx-up-1");
  await expect.poll(async () => (await stack(page)).map((e) => e.effect)).toEqual(["overcut.rgb-split", "overcut.vignette"]);
  await press(page, "fx-on-0", "Space");
  await expect.poll(async () => (await stack(page))[0]!.enabled).toBe(false);
  // Preset: save with the keyboard, remove everything, apply it back.
  await press(page, "fx-save-preset");
  await expect(page.getByTestId("fx-preset-name")).toBeFocused();
  await page.keyboard.type("Kbd");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("fx-preset-Kbd")).toBeVisible();
  await axe(page, "effect presets", "[data-testid=effects]");
  await press(page, "fx-remove-1");
  await expect.poll(async () => (await stack(page)).length).toBe(1);
  await press(page, "fx-remove-0");
  await expect(page.getByTestId("fx-empty")).toBeVisible();
  await tabTo(page, page.getByTestId("fx-preset-Kbd").getByRole("button").first(), 30);
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await stack(page)).map((e) => e.effect)).toEqual(["overcut.rgb-split", "overcut.vignette"]);
});

test("colour: a look, its strength, a saved look, a colour tweak and a curve by keyboard; axe on the Colour section", async ({ page }) => {
  await start(page);
  await fxTab(page, "colour");
  await expect(page.getByTestId("colour")).toBeVisible();
  await axe(page, "Details > Colour and looks", "[data-testid=colour]");
  await press(page, "col-look-overcut.look-noir", "Enter", 120);
  await expect.poll(async () => (await stack(page)).map((e) => e.effect)).toEqual(["overcut.look-noir"]);
  const strength = page.getByTestId("col-strength-slider");
  await tabTo(page, strength, 10);
  const s0 = Number(await strength.inputValue());
  await page.keyboard.press("ArrowLeft");
  await expect.poll(async () => Number(await strength.inputValue())).toBeLessThan(s0);
  await press(page, "col-save");
  await page.keyboard.type("Kbd look");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("col-mine-Kbd look")).toBeVisible();
  await press(page, "col-quick-overcut.colour-exposure", "ArrowRight", 120); // EP-16: Brightness in Adjust
  await expect.poll(async () => (await stack(page)).some((e) => e.effect === "overcut.colour-exposure")).toBe(true);
  await press(page, "col-add-overcut.curves", "Enter", 120);
  const handle = page.getByTestId("curves-editor").getByTestId("curves-handle-1");
  await reach(page, handle); // the curve's card sits under "On this clip", above the looks
  await page.keyboard.press("ArrowUp");
  await expect(page.getByTestId("curves-reset")).toBeEnabled();
  await axe(page, "Colour section with a look, saved looks and a curve", "[data-testid=colour]");
});

test("transition on a cut and blend mode by keyboard; axe on the transition picker", async ({ page }) => {
  await start(page, 2);
  await page.keyboard.press("Alt+7"); // the Effects tool
  await expect(page.getByTestId("fx-tool")).toBeVisible();
  await press(page, "fx-tab-effects", "ArrowRight"); // the tab list moves with the arrow keys
  await expect(page.getByTestId("fx-tab-transition")).toHaveAttribute("aria-selected", "true");
  await press(page, "fx-transition-into"); // EP-15: the first clip of a cut works on the cut after it (the default), the picker is open
  await expect(page.getByTestId("transition-picker")).toBeVisible();
  await axe(page, "transition picker", "[data-testid=transition-picker]");
  await press(page, "transition-dissolve");
  await expect.poll(async () => (await clips(page))[1]!.transition?.effect).toBe("overcut.dissolve");
  await press(page, "fx-transition-remove", "Enter", 80);
  await expect.poll(async () => (await clips(page))[1]!.transition).toBeUndefined();

  // Blend mode: the select changes with the arrow keys (on the selected first clip: the transition above did not move the selection).
  // M4 drawer rethink: on a laptop Details folds to its strip while the Effects tool is open (same clip, the picture keeps its size); Alt+6 brings it back.
  await page.keyboard.press("Alt+6");
  await expect(page.getByTestId("panel-inspector")).not.toHaveAttribute("data-collapsed", "true");
  await tabTo(page, page.getByTestId("insp-blend"), 120);
  await page.keyboard.press("ArrowDown");
  await expect.poll(async () => (await clips(page))[0]!.blend).toBeDefined();
});

test("LUT: Import by keyboard applies the file; axe on the LUT card", async ({ page }) => {
  await start(page);
  await fxTab(page, "effects");
  await press(page, "fx-add");
  await press(page, "fx-pick-overcut.lut");
  const [fx] = await stack(page);
  await tabTo(page, page.getByTestId(`fx-lut-import-${fx!.id}`), 20);
  await pickFiles(page, { name: "kbd.cube", mimeType: "text/plain", buffer: CUBE });
  await expect.poll(async () => (await stack(page))[0]!.lut?.key).toBeTruthy();
  await axe(page, "LUT card", "[data-testid=effects]");
});

test("masks: create a mask, move it and change a value by keyboard; axe on the Masks section", async ({ page }) => {
  await start(page);
  await fxTab(page, "mask");
  await expect(page.getByTestId("mask-empty")).toBeVisible();
  await axe(page, "Details > Masks (empty)", "[data-testid=masks]");
  await press(page, "mask-add");
  await press(page, "mask-add-ellipse");
  await expect(page.getByTestId("mask-card-0")).toBeVisible();
  await expect.poll(async () => (await clips(page))[0]!.masks?.length).toBe(1);
  await expect(page.getByTestId("mask-handles")).toBeVisible();
  await reach(page, page.getByTestId("mask-body"));
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Shift+ArrowDown");
  await axe(page, "Masks with a mask and its handles", "[data-testid=masks]");
  await press(page, "mask-invert-0", "Space", 60);
  await press(page, "mask-remove-0", "Enter", 60);
  await expect(page.getByTestId("mask-empty")).toBeVisible();
});

test("scopes: Alt+V opens, switch scope with the keyboard, Escape closes and gives focus back; axe on the panel", async ({ page }) => {
  await start(page);
  await page.keyboard.press("Alt+v");
  await expect(page.getByTestId("scopes")).toBeVisible();
  await expect(page.getByTestId("scopes-waveform")).toBeFocused();
  await expect(page.getByTestId("scopes-summary")).toContainText(/Highlights clipped/, { timeout: 15_000 });
  await axe(page, "scopes", "[data-testid=scopes]");
  await tabTo(page, page.getByTestId("scopes-vector"), 4);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("scopes")).toHaveAttribute("data-kind", "vector");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("scopes")).toHaveCount(0);
});

test("transparent export: the Advanced toggle switches with Space; axe on the export dialog", async ({ page }) => {
  await openBare(page);
  await pickFiles(page, resolve("crates/media/tests/fixtures/vp9_opus.webm"), "ControlOrMeta+I");
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  await tabTo(page, page.getByTestId("export-open"), 80, "Shift+Tab");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("export-dialog")).toBeVisible();
  await tabTo(page, page.getByTestId("export-adv").locator("summary"), 30);
  await page.keyboard.press("Enter"); // opens Advanced
  const toggle = page.getByTestId("export-transparent");
  // Where the browser cannot encode WebM with alpha the switch is disabled and says why (the hint): nothing to press, but the dialog is still scanned.
  await expect(page.getByTestId("export-transparent-hint")).not.toBeEmpty();
  if (await toggle.isEnabled()) {
    await tabTo(page, toggle, 30);
    const before = await toggle.isChecked();
    await page.keyboard.press("Space");
    await expect(toggle).toBeChecked({ checked: !before });
  }
  await axe(page, "export dialog with Transparent background", "[data-testid=export-dialog]");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("export-dialog")).toHaveCount(0);
});

/** Runs a palette command by its words, keyboard only. */
async function palette(page: Page, words: string, shows: RegExp): Promise<void> {
  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.getByTestId("palette-input")).toBeFocused();
  await page.keyboard.type(words);
  await expect(page.getByTestId("palette").getByRole("option").first()).toContainText(shows);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("palette")).toHaveCount(0);
}

test("adjustment layer: add with the Effects tool button by keyboard; axe on the layer's Details", async ({ page }) => {
  await openBare(page);
  await pickFiles(page, CLIP, "ControlOrMeta+I");
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  await page.keyboard.press("Alt+7"); // the Effects tool, nothing selected
  await press(page, "fx-tool-adjust");
  await expect.poll(async () => (await page.evaluate(() => (window as unknown as Win).__overcutStore.getState().project.sequences[0]!.tracks.flatMap((t) => t.clips).filter((c) => (c as { adjustment?: unknown }).adjustment).length))).toBe(1);
  await axe(page, "Effects tool with an adjustment layer", "[data-testid=effects]");
  await axe(page, "Details of an adjustment layer");
});

test("nested clip: make from the palette, open with the Details button, return with the bar; axe on each", async ({ page }) => {
  await start(page);
  await palette(page, "make nested", /nested clip/i);
  await expect(page.getByTestId("tl-selected")).toContainText("1 selected");
  await open(page, "insp-open-nest");
  const bar = page.getByTestId("nest-bar");
  await expect(bar).toBeVisible();
  await axe(page, "nest bar and timeline inside a nested clip");
  await press(page, "nest-back");
  await expect(bar).toHaveCount(0);
  // Focus is not lost to the body after returning: the palette still opens from here, and the nested clip stays selected.
  await expect(page.getByTestId("tl-selected")).toContainText("1 selected");
  await palette(page, "open nested", /open/i);
  await expect(bar).toBeVisible();
  await palette(page, "leave nested", /leave/i);
  await expect(bar).toHaveCount(0);
});
