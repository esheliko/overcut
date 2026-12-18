import { resolve } from "node:path";
import { expect, test } from "@playwright/test";

/**
 * MB-07 (docs/features/memory.md): with the low tier forced (`?mem=low`, the 4 GB phone), scrubbing and playing keep the decoded-frame cache under
 * the low-tier cap, a hidden page lets go of the rebuildable caches (never the project), and an export still completes.
 */
const CLIP = resolve("tests/fixtures/phone-portrait60.mp4");
const MB = 1024 * 1024;

type Mem = { tier: string; openFeeds: number; frames: number; frameBytes: number; workerThumbs: number; sheds: number; soft: number; hard: number; caps: { frameBytes: number; frameCount: number; workerThumbs: number } };
type Hook = { player: { toggle(): void; seek(f: number): void; endFrame: number }; rpc(r: Record<string, unknown>): Promise<unknown> };

test("low tier: scrub + play stay under the cap, a hidden page sheds the frames, the project is untouched", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "memory does not depend on the viewport");
  test.setTimeout(120_000);
  await page.goto("/?e2e=bare&mem=low");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 20_000 });
  await page.getByTestId("preview-input").setInputFiles(CLIP);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 30_000 });

  const run = await page.evaluate(async () => {
    const h = (window as unknown as { __overcutPreview: Hook }).__overcutPreview;
    const mem = () => h.rpc({ name: "memory" }) as Promise<Mem>;
    const end = Math.max(30, h.player.endFrame);
    let peakBytes = 0, peakFrames = 0;
    const sample = async () => { const m = await mem(); peakBytes = Math.max(peakBytes, m.frameBytes); peakFrames = Math.max(peakFrames, m.frames); };
    for (let i = 0; i < 40; i++) { h.player.seek(Math.floor(((i * 37) % 100) / 100 * (end - 1))); await new Promise((r) => setTimeout(r, 60)); await sample(); }
    h.player.toggle();
    for (let i = 0; i < 6; i++) { await new Promise((r) => setTimeout(r, 400)); await sample(); }
    h.player.toggle();
    h.player.seek(Math.floor(end / 2));
    await new Promise((r) => setTimeout(r, 300));
    const before = await mem();
    // The page's own signal (hidden) reaches the Worker as a message; the rpc then sheds and reads in one step, so no refill is in between.
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
    const after = (await h.rpc({ name: "memory", shed: "soft" })) as Mem;
    // Decoders: playing opened some; a hard shed while paused closes them, and playing again reopens them (nothing is lost).
    h.player.toggle();
    await new Promise((r) => setTimeout(r, 800));
    const playingMem = await mem();
    h.player.toggle();
    await new Promise((r) => setTimeout(r, 300));
    const shed = (await h.rpc({ name: "memory", shed: "hard" })) as Mem;
    const f0 = ((await h.rpc({ name: "position" })) as { frame: number }).frame;
    h.player.toggle();
    await new Promise((r) => setTimeout(r, 800));
    const f1 = ((await h.rpc({ name: "position" })) as { frame: number }).frame;
    h.player.toggle();
    return { peakBytes, peakFrames, before, after, endFrame: h.player.endFrame, feeds: { playing: playingMem.openFeeds, afterShed: shed.openFeeds }, advanced: f1 - f0 };
  });
  info.annotations.push({ type: "memory-low", description: JSON.stringify({ peakBytes: run.peakBytes, peakFrames: run.peakFrames, before: run.before.frames, after: run.after.frames }) });

  expect(run.before.tier).toBe("low");
  expect(run.before.caps.frameBytes).toBe(48 * MB);
  expect(run.peakBytes).toBeLessThanOrEqual(48 * MB);
  expect(run.peakFrames).toBeLessThanOrEqual(4);
  expect(run.after.soft).toBeGreaterThan(run.before.soft); // the hidden signal and the rpc both shed
  expect(run.after.frames).toBeLessThanOrEqual(Math.floor(run.before.frames * 0.25) + 1);
  expect(run.after.frameBytes).toBeLessThanOrEqual(run.before.frameBytes);
  // The project is not a cache: the clip is still loaded and the preview still has its length.
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true");
  expect(run.endFrame).toBeGreaterThan(0);
  // Idle decoders are closed by a hard shed and playback still works afterwards.
  expect(run.feeds.playing).toBeGreaterThan(0);
  expect(run.feeds.afterShed).toBe(0);
  expect(run.advanced).toBeGreaterThan(5);
});

test("low tier: an export still completes and the JS heap stays modest", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "export does not depend on the viewport");
  test.setTimeout(120_000);
  await page.goto("/?mem=low#export-harness");
  await page.waitForFunction(() => (window as unknown as { __exportHarness?: unknown }).__exportHarness !== undefined, null, { timeout: 30_000 });
  const out = await page.evaluate(async () => {
    const r = await (window as unknown as { __exportHarness: { run(r: unknown, keep: boolean): Promise<{ ok: boolean; fileBytes?: number; code?: string }> } }).__exportHarness.run({ seconds: 3, settings: { container: "webm", videoCodec: "vp9" } }, false);
    const m = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
    return { ok: r.ok, code: r.code, bytes: r.fileBytes ?? 0, heap: m?.usedJSHeapSize ?? 0 };
  });
  info.annotations.push({ type: "memory-export-low", description: JSON.stringify(out) });
  expect(out.code).toBeUndefined();
  expect(out.ok).toBe(true);
  expect(out.bytes).toBeGreaterThan(10_000);
  if (out.heap) expect(out.heap).toBeLessThan(512 * MB);
});
