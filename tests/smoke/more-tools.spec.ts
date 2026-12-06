import { expect, test } from "@playwright/test";
import { resolve } from "node:path";

/**
 * Lane T (final-audit fixes FD5-4, FP5-4/5/6, FD5-2): masks, speed ramp, make nested clip and copy/paste effects are one tap from the Effects tool
 * ("More" tab) and the palette finds "mask" and "ramp"; the scopes panel on a wide screen can be moved to another corner.
 */
const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4"); // 160x120, 30 fps, 1 s
type Win = { __overcutStore: { getState(): { project: { sequences: unknown[] & { tracks: { kind: string; clips: { id: string }[] }[] }[] } }; setSelection(s: Set<string>): void } };

test("More tools: palette 'mask' and 'ramp' open the More tab, with nested, copy/paste effects, masks and the ramp in reach; scopes move", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  const vp = /^(\d+)x(\d+)$/.exec(process.env.SHOT_VP ?? ""); // before/after screenshots at the sizes of the brief
  if (vp) await page.setViewportSize({ width: Number(vp[1]), height: Number(vp[2]) });
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  if (phone) await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  if (phone) await page.keyboard.press("Escape");
  await page.evaluate(() => {
    const s = (window as unknown as Win).__overcutStore;
    s.setSelection(new Set([s.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!.id]));
  });

  for (const [query, label] of [["mask", /Add a mask/], ["ramp", /Speed ramp/]] as const) {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("Control+k");
    await page.getByTestId("palette-input").fill(query);
    await expect(page.getByTestId("palette").getByRole("option").first()).toContainText(label);
    await page.getByTestId("palette-input").press("Enter");
    await expect(page.getByTestId("fx-more")).toBeVisible();
  }
  await expect(page.getByTestId("fx-more-masks")).toBeVisible();
  const shot = async (name: string) => { if (process.env.SHOT_DIR) { const v = page.viewportSize()!; await page.screenshot({ path: `${process.env.SHOT_DIR}-${name}-${v.width}x${v.height}.png` }); } };
  await shot("more");
  await expect(page.getByTestId("fx-more-ramp")).toBeVisible();
  for (const id of ["fx-more-copy", "fx-more-paste", "fx-more-nest"]) {
    const b = (await page.getByTestId(id).boundingBox())!;
    expect(b.height, id).toBeGreaterThanOrEqual(43.5);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  // Make nested clip from the button: the project gains a second sequence.
  await page.getByTestId("fx-more-nest").evaluate((el) => (el as HTMLElement).click());
  await expect.poll(() => page.evaluate(() => (window as unknown as Win).__overcutStore.getState().project.sequences.length)).toBe(2);

  // Scopes (wide screens): the panel starts top right, the move button takes it to the next corner.
  if (!phone) {
    await page.keyboard.press("Alt+v");
    await expect(page.getByTestId("scopes")).toHaveAttribute("data-corner", "top-right");
    await page.waitForTimeout(800);
    await shot("scopes");
    await page.getByTestId("scopes-move").click();
    await expect(page.getByTestId("scopes")).toHaveAttribute("data-corner", "bottom-right");
    const b = (await page.getByTestId("scopes-move").boundingBox())!;
    expect(b.height).toBeGreaterThanOrEqual(43.5);
  }
  expect(errors.filter((e) => !/favicon|Failed to load resource/.test(e))).toEqual([]);
});
