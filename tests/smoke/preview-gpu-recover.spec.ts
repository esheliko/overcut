import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { openFx } from "./fx-open";

/**
 * A renderer that dies mid-session recovers by itself (render.md "Recovering from a GPU failure"). On a real GPU WebGPU can pass the start-up
 * self-test and still panic later (wgpu unwraps a refused `copyExternalImageToTexture`): the engine's WebAssembly instance then traps on every call
 * and the preview froze, so a new effect never showed. The test hook `fail-gpu` makes the next present throw what a trapped instance throws; the
 * preview must come back on a fresh canvas and Worker (WebGL2), on the same frame, with the effect drawn.
 */
const RED = resolve("tests/fixtures/solid-red.mp4");

type Win = {
  __overcutStore: { getState(): { project: { sequences: { tracks: { kind: string; clips: { id: string }[] }[] }[] }; playhead: number }; setSelection(s: Set<string>): void; setPlayhead(f: number): void };
  __overcutPreview: { rpc(r: unknown): Promise<unknown> };
  __oldPreview?: unknown;
};
const pixel = (page: Page): Promise<number[]> => page.evaluate(() => (window as unknown as Win).__overcutPreview.rpc({ name: "pixel", u: 0.5, v: 0.5 }) as Promise<number[]>);
const isRed = (p: number[]) => p[0]! > 190 && p[1]! < 60 && p[2]! < 60;
const isCyan = (p: number[]) => p[0]! < 60 && p[1]! > 190 && p[2]! > 190; // red inverted

test("a renderer that fails mid-session restarts on WebGL2 and redraws the paused frame with its effect", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "one viewport is enough: this is about the renderer, not layout");
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.getByTestId("media-input").setInputFiles(RED);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  await page.evaluate(() => {
    const s = (window as unknown as Win).__overcutStore;
    s.setSelection(new Set([s.getState().project.sequences[0]!.tracks.find((t) => t.kind === "video")!.clips[0]!.id]));
    s.setPlayhead(20);
  });
  await expect.poll(async () => isRed(await pixel(page)), { timeout: 15_000 }).toBe(true);

  await openFx(page, "effects");
  await page.getByTestId("fx-add").click();
  await page.getByTestId("fx-pick-overcut.invert").click();
  await expect.poll(async () => isCyan(await pixel(page)), { timeout: 15_000 }).toBe(true);

  // The renderer dies. The old canvas element is marked so the replacement can be told apart.
  await page.locator('[data-testid="preview-canvas"]').evaluate((el) => el.setAttribute("data-old", "1"));
  await page.evaluate(() => { const w = window as unknown as Win; w.__oldPreview = w.__overcutPreview; void w.__overcutPreview.rpc({ name: "fail-gpu" }); });

  // A new preview (new canvas element, new Worker) within a few seconds, on WebGL2, on the same frame, showing the inverted picture.
  await page.waitForFunction(() => { const w = window as unknown as Win; return w.__overcutPreview !== w.__oldPreview; }, undefined, { timeout: 10_000 });
  await expect(page.locator('[data-testid="preview-canvas"]')).toHaveCount(1);
  await expect(page.locator('[data-testid="preview-canvas"][data-old]')).toHaveCount(0);
  await expect.poll(async () => isCyan(await pixel(page)), { timeout: 10_000 }).toBe(true);
  const gpu = (await page.evaluate(() => (window as unknown as Win).__overcutPreview.rpc({ name: "gpu" }))) as { info: { backend: string } };
  expect(gpu.info.backend).toBe("webgl2");
  expect(await page.evaluate(() => (window as unknown as Win).__overcutStore.getState().playhead)).toBe(20);
  await expect(page.getByText("Something went wrong")).toHaveCount(0);
  expect(pageErrors).toEqual([]);
});
