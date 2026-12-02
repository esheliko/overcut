import { resolve } from "node:path";
import { expect, test } from "@playwright/test";

/**
 * PH-01 (owner, 2026-12-02: "android phone preview play is super slow and janky for a normal phone-shot short video", Galaxy S24). Root cause
 * (docs/PERFORMANCE.md "Phone clip playback"): when the decoder could not keep up, the quality ladder stepped down to rungs that resize every
 * decoded picture before the compositor. With no lighter copy and no scrub strip that is pure extra work, and on the GPU upload path an Android
 * phone uses it is a readback per frame: the preview sank to "light" (the owner's report: "light (down 5, up 2)") and stayed there.
 *
 * Deterministic on any runner: the decoders are paced to 45 pictures a second (`decode-pace`) for a 60 fps clip, so the decoder is ALWAYS too
 * slow, and the upload path is the S24's (`frame`, test hook `upload-path`). Asserted are counts, not times: the ladder stays on `full` (nothing
 * lighter exists for this clip), no picture is resized, the sound has no hole, and the clip is flagged for a lighter copy by its measured cost.
 * Fixture: `tests/fixtures/phone-portrait60.mp4` (coded 1920x1080 with a 90-degree rotation = 1080x1920 portrait, 60 fps VFR, GOP 60, AAC; make.sh).
 */
const CLIP = resolve("tests/fixtures/phone-portrait60.mp4");

type Stats = { presented: number; dropped: number; stalls: number; layerDraws: number; scaledPictures: number; lightPictures: number; audioUnderruns: number; yieldedToAudio: number; ladder: { rung: number; name: string; downs: number } };
type Hook = { player: { toggle(): void; seek(f: number): void }; rpc(r: Record<string, unknown>): Promise<unknown>; stats(): Promise<Stats> };
type ProxyItem = { state: string; reason: string; mode: string };

test("a phone-shot portrait 60 fps clip plays on the full rung when the decoder cannot keep up: no resized pictures, flagged for a lighter copy", async ({ page }, info) => {
  test.setTimeout(120_000);
  await page.goto("/?e2e=bare");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 20_000 });
  await page.getByTestId("preview-input").setInputFiles(CLIP);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 30_000 });

  // The resolution and seek-estimate rules give this clip neither a lighter copy nor a scrub strip (1080p, GOP 60): the case the owner hit.
  const before = await page.evaluate(async () => ((await (window as unknown as { __overcutPreview: Hook }).__overcutPreview.rpc({ name: "proxy" })) as { items: ProxyItem[] }).items[0]);
  expect(before?.state).toBe("none");

  const run = await page.evaluate(async () => {
    const h = (window as unknown as { __overcutPreview: Hook }).__overcutPreview;
    await h.rpc({ name: "upload-path", path: "frame" });
    await h.rpc({ name: "decode-pace", ms: 1000 / 45 });
    const a = await h.stats();
    h.player.toggle();
    await new Promise((r) => setTimeout(r, 5000));
    h.player.toggle();
    await h.rpc({ name: "decode-pace", ms: 0 });
    const b = await h.stats();
    const proxy = ((await h.rpc({ name: "proxy" })) as { items: ProxyItem[] }).items[0];
    return {
      presented: b.presented - a.presented, dropped: b.dropped - a.dropped, stalls: b.stalls - a.stalls, layerDraws: b.layerDraws - a.layerDraws,
      scaled: b.scaledPictures - a.scaledPictures, light: b.lightPictures - a.lightPictures, underruns: b.audioUnderruns - a.audioUnderruns,
      yielded: b.yieldedToAudio - a.yieldedToAudio, downs: b.ladder.downs - a.ladder.downs, rung: b.ladder.name, proxy,
    };
  });
  info.annotations.push({ type: "phone-clip", description: JSON.stringify(run) });

  // The decoder really was too slow (most draws held the previous picture), so the old ladder would have stepped down here.
  expect(run.stalls).toBeGreaterThan(run.layerDraws / 2);
  // ...and now it does not: nothing lighter exists, so the lower rungs would only add work.
  expect(run.downs).toBe(0);
  expect(run.rung).toBe("full");
  expect(run.scaled).toBe(0);
  expect(run.light).toBe(0);
  expect(run.underruns).toBe(0);
  expect(run.presented).toBeGreaterThan(30);
  // Measured too slow on this device: the clip gets a lighter copy (made while paused), whatever its resolution.
  expect(run.proxy?.reason).toBe("decode-cost");
  expect(run.proxy?.state).not.toBe("none");
});
