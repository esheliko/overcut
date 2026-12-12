import { expect, test, type Page } from "@playwright/test";
import { openFx } from "./fx-open";
import { resolve } from "node:path";
import { reveal, stripTool } from "./phone-tools";

/**
 * M5 lane R (M5A-2, M5A-12): "Apply to all clips" for a look and for an effect, "Apply to all cuts" for a transition. Each is ONE undo step,
 * says what it did in a note that carries Undo, and the picture shows it (the preview canvas changes). Copy and Paste of effects show a note.
 */
const FIX = resolve("crates/media/tests/fixtures");
interface Clip { id: string; start: number; effects?: { id: string; effect: string }[]; transition?: { effect: string } | null }
type Win = { __overcutStore: { getState(): { project: { sequences: { tracks: { kind: string; clips: Clip[] }[] }[] } }; setSelection(s: Set<string>): void; setPlayhead(f: number): void } };
const clips = (page: Page): Promise<Clip[]> => page.evaluate(() => (window as unknown as Win).__overcutStore.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips);
const select = (page: Page, i: number) => page.evaluate((k) => { const s = (window as unknown as Win).__overcutStore; s.setSelection(new Set([s.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[k]!.id])); }, i);
const canvas = (page: Page) => page.locator(".canvas").screenshot();

test("apply to all: a look, an effect and a transition reach every clip in one undo step", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles([resolve(FIX, "h264_aac.mp4"), resolve(FIX, "flash_click.mp4"), resolve(FIX, "h264_aac.mov")]);
  await expect(page.locator("#tl-summary")).toContainText("3 clips", { timeout: 30_000 });
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  await select(page, 0);
  if (phone) await stripTool(page, "edit");

  // A look: one tap on "Apply to all clips" puts it on all three, one undo step.
  await openFx(page, "colour");
  await reveal(page.getByTestId("col-look-overcut.look-noir"));
  const plain = await canvas(page);
  await page.getByTestId("col-look-overcut.look-noir").click();
  await expect.poll(async () => (await clips(page))[0]!.effects?.map((e) => e.effect)).toEqual(["overcut.look-noir"]);
  await expect(page.getByTestId("col-look-all")).toBeVisible();
  await page.getByTestId("col-look-all").click();
  await expect.poll(async () => (await clips(page)).map((c) => c.effects?.map((e) => e.effect))).toEqual([["overcut.look-noir"], ["overcut.look-noir"], ["overcut.look-noir"]]);
  await expect(page.getByTestId("fx-all-note")).toContainText("Applied Noir to 3 clips");
  await expect.poll(async () => !(await canvas(page)).equals(plain)).toBe(true); // the picture shows the look
  await page.getByTestId("fx-all-undo").click(); // one step: the other two clips lose it, the first keeps the look it was picked with
  await expect.poll(async () => (await clips(page)).map((c) => c.effects?.length ?? 0)).toEqual([1, 0, 0]);

  // An effect: Apply to all clips on its card.
  await openFx(page, "effects");
  await page.getByTestId("fx-add").click();
  await page.getByTestId("fx-pick-overcut.vignette").click();
  await expect(page.getByTestId("fx-card-1")).toBeVisible();
  await page.getByTestId("fx-all-1").click();
  await expect.poll(async () => (await clips(page)).map((c) => c.effects?.map((e) => e.effect))).toEqual([["overcut.look-noir", "overcut.vignette"], ["overcut.vignette"], ["overcut.vignette"]]);
  await expect(page.getByTestId("fx-all-note")).toContainText("Applied Vignette to 2 clips");

  // Copy shows a "Copied" note.
  await page.getByTestId("fx-copy").click();
  await expect(page.getByTestId("fx-copied-note")).toContainText("Copied 2 effects");

  // A transition: the one picked on the first cut goes on every cut.
  await openFx(page, "transition");
  await reveal(page.getByTestId("transition-dissolve"));
  await page.getByTestId("transition-dissolve").click();
  await expect.poll(async () => (await clips(page))[1]!.transition?.effect).toBe("overcut.dissolve");
  await expect(page.getByTestId("fx-transition-all")).toBeVisible();
  await page.getByTestId("fx-transition-all").click();
  await expect.poll(async () => (await clips(page)).map((c) => c.transition?.effect ?? null)).toEqual([null, "overcut.dissolve", "overcut.dissolve"]);
  await expect(page.getByTestId("fx-all-note")).toContainText("Applied to 2 cuts");
  await page.getByTestId("fx-all-undo").click();
  await expect.poll(async () => (await clips(page)).map((c) => c.transition?.effect ?? null)).toEqual([null, "overcut.dissolve", null]);
});
