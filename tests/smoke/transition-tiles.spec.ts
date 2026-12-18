import { expect, test } from "@playwright/test";
import { resolve } from "node:path";

/** M5F-17: the transition cards show the middle of the transition between the two clips around the cut (a still, made lazily); the names stay readable. */
const A = resolve("crates/media/tests/fixtures", "flash_click.mp4");
const B = resolve("crates/media/tests/fixtures", "h264_aac.mp4");
type Hook = { __overcutStore: { getState(): { project: null | { sequences: { tracks: { kind: string; clips: { id: string }[] }[] }[] } }; setSelection(s: Set<string>): void } };

test("transition cards get a still from the two clips around the cut; the word stays on the card", async ({ page }, info) => {
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (info.project.name === "phone") await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles([A, B]);
  await expect.poll(() => page.evaluate(() => (window as unknown as Hook).__overcutStore.getState().project?.sequences[0]?.tracks.find((t) => t.kind === "video")?.clips.length ?? 0), { timeout: 30_000 }).toBe(2);
  const id = await page.evaluate(() => (window as unknown as Hook).__overcutStore.getState().project!.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[1]!.id);
  await page.keyboard.press("Escape");
  await page.evaluate((id) => { (window as unknown as Hook).__overcutStore.setSelection(new Set([id])); window.dispatchEvent(new CustomEvent("overcut:command", { detail: { c: "effects", tab: "transition", open: true } })); }, id);
  const card = page.getByTestId("transition-pop-dissolve");
  await expect(card).toBeVisible({ timeout: 15_000 });
  // The still arrives a little later (a hidden GPU render): poll for its first sighting. No GPU: the card stays word-only, which is the fallback.
  await expect.poll(() => card.locator(".tp-thumb").count(), { timeout: 20_000 }).toBeGreaterThan(0);
  await expect(card.locator("b")).toHaveText("Dissolve");
});
