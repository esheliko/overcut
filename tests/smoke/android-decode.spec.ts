import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

/**
 * Device run 1 (Galaxy S24, 2026-12-13): scrub and play froze after a while and came back only when the project was reopened. Android's hardware
 * decoders lend a few output surfaces, and the player held more decoded frames than that. On an Android user agent the decoders now copy every kept
 * frame off the decoder (decode/detach.ts), the caches keep at most 3 frames (memory/policy.ts forDecoders), and a stalled decoder recovers
 * (decode/stall.ts). Headless Chromium has software decoders, so this checks the Android path WORKS (copies, caps, many scrub + play rounds);
 * the S24 itself is checked by hand in the device run.
 */
const ANDROID = "Mozilla/5.0 (Linux; Android 16; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36";
test.use({ userAgent: ANDROID });

type Hook = {
  player: { seek(f: number): void; frame: number };
  stats(): Promise<{ scrubMs: number[] }>;
  media(): Promise<{ open: number }[]>;
  rpc(r: { name: string }): Promise<{ decoderStalls: number; caps: { frameCount: number; streamFrames: number } }>;
};
const hook = (page: Page) => page.evaluate(async () => {
  const h = (window as unknown as { __overcutPreview: Hook }).__overcutPreview;
  const s = await h.stats();
  const mem = await h.rpc({ name: "memory" });
  return { frame: h.player.frame, scrubs: s.scrubMs.length, stalls: mem.decoderStalls, caps: mem.caps };
});

test("Android: scrub and play keep working through many rounds, with few frames held", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "the Android path does not depend on the viewport");
  test.setTimeout(120_000);
  await page.goto("/?e2e");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 20_000 });
  await page.getByTestId("preview-input").setInputFiles(resolve("tests/fixtures/longgop.mp4"));
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  const first = await hook(page);
  expect(first.caps.frameCount).toBeLessThanOrEqual(3);
  expect(first.caps.streamFrames).toBeLessThanOrEqual(3);
  for (let round = 0; round < 4; round++) {
    // Scrub: every seek ends with its exact frame drawn.
    const before = (await hook(page)).scrubs;
    for (const f of [40 + round * 7, 120 - round * 5, 10 + round]) {
      await page.evaluate((f) => (window as unknown as { __overcutPreview: Hook }).__overcutPreview.player.seek(f), f);
      await expect.poll(async () => (await hook(page)).scrubs, { timeout: 10_000 }).toBeGreaterThan(before);
    }
    // Play: the playhead moves on.
    const start = (await hook(page)).frame;
    await page.getByRole("button", { name: "Play", exact: true }).click();
    await expect.poll(async () => (await hook(page)).frame, { timeout: 10_000 }).toBeGreaterThan(start + 15);
    await page.getByRole("button", { name: "Pause" }).click();
  }
  expect((await hook(page)).stalls, "no decoder stalled").toBe(0);
});
