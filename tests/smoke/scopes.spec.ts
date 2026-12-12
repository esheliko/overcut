import { expect, test } from "@playwright/test";
import { openFx } from "./fx-open";
import { resolve } from "node:path";
import { stripTool } from "./phone-tools"; // M5 B0-13: Edit, Crop, Replace, Extend, Detach, Group and Keyframe open from the strip's More

/**
 * Scopes (M4 T2-05, docs/features/scopes.md): off by default; Alt+V (and the Colour tab's button) opens them at the top of the Effects tool; it measures the presented
 * frame (a text summary, a trace per scope), follows a colour change, switches scope, costs nothing while closed, and Escape closes it and gives
 * focus back. No sideways scroll with it open.
 */
const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4");

type Win = { __overcutStore: { getState(): { project: { sequences: { tracks: { kind: string; clips: { id: string }[] }[] }[] } }; setSelection(s: Set<string>): void } };

test("scopes: open from the keyboard and the Colour section, measure, switch, close", async ({ page }, info) => {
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
  await expect(page.getByTestId("scopes")).toHaveCount(0); // off by default

  // Keyboard: Alt+V opens, the active scope button has focus, the summary says what was measured.
  await page.keyboard.press("Alt+v");
  const panel = page.getByTestId("scopes");
  await expect(panel).toBeVisible();
  await expect(page.getByTestId("scopes-waveform")).toBeFocused();
  await expect(page.getByTestId("scopes-summary")).toContainText(/Highlights clipped \d+%, shadows crushed \d+%, brightness \d+%/, { timeout: 15_000 });
  await expect(panel.locator("canvas")).toHaveCount(1);
  const box = await panel.boundingBox();
  expect(box!.width).toBeGreaterThan(200);
  for (const id of ["scopes-waveform", "scopes-parade", "scopes-vector", "scopes-histogram", "scopes-close"]) { const b = (await page.getByTestId(id).boundingBox())!; expect(b.height).toBeGreaterThanOrEqual(43.5); expect(b.width).toBeGreaterThanOrEqual(43.5); }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // M4 UX rethink: the scopes sit in the Effects tool (its panel or phone sheet), never floating over the timeline, so there is nothing to move.
  await expect(page.getByTestId("fx-tool").getByTestId("scopes")).toHaveCount(1);
  await expect(page.getByTestId("scopes-move")).toHaveCount(0);

  // Switching scope.
  await page.getByTestId("scopes-vector").click();
  await expect(panel).toHaveAttribute("data-kind", "vector");
  await expect(panel.locator("canvas")).toHaveCount(1);
  await page.getByTestId("scopes-histogram").click();
  await expect(panel.locator("svg path.h-r")).toHaveCount(1);
  await expect(page.getByTestId("scopes-view")).toHaveAttribute("aria-label", /Histogram/);

  // Escape closes it.
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);

  await page.evaluate(() => {
    const s = (window as unknown as Win).__overcutStore;
    s.setSelection(new Set([s.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!.id]));
  });
  // The Colour section's button opens it too (the palette command is the same one).
  // Phone (EP-12): the Effects sheet that Alt+V opened lies over the tool strip until it is closed.
  if (phone) await page.getByRole("button", { name: "Close panel" }).click();
  if (phone) await stripTool(page, "edit");
  await openFx(page, "colour");
  await page.getByTestId("col-scopes").click();
  await expect(page.getByTestId("scopes")).toBeVisible();
  await expect(page.getByTestId("col-scopes")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("scopes-close").click();
  await expect(page.getByTestId("scopes")).toHaveCount(0);

  // Palette: Ctrl+K "scopes".
  await page.keyboard.press("Control+k");
  await page.locator(".palette-input").fill("scopes");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("scopes")).toBeVisible();
  expect(errors.filter((e) => !/favicon|Failed to load resource/.test(e))).toEqual([]);
});
