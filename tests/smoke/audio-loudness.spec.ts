import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { measure } from "../../packages/engine-client/src/audio-loudness";

/**
 * T1-09 (AU-07, the M3 "Loudness" exit): the export dialog's "Normalize loudness" (default -14 LUFS) and the production export pipeline: a file exported
 * with it, decoded again, measures -14 LUFS +-1 integrated with its true peak at or under -1 dBTP (`docs/features/loudness.md`).
 */
const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4"); // 160x120, 30 fps, 1 s, testsrc + sine (about -18 dBFS)

test.beforeEach(async ({ page }) => {
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 20_000 });
  await page.getByTestId("preview-input").setInputFiles(CLIP);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
});

test("export dialog: Normalize loudness sits in Advanced, -14 LUFS by default, and the choice is remembered", async ({ page }) => {
  await page.getByTestId("export-open").click();
  await expect(page.getByTestId("export-dialog")).toBeVisible();
  const adv = page.getByTestId("export-adv");
  await expect(adv).toBeVisible({ timeout: 10_000 });
  await adv.locator("summary").click();
  const row = page.getByTestId("export-loudness");
  await expect(row).toHaveAttribute("data-value", "web");
  await expect(row.getByRole("radio")).toHaveCount(5); // M5P-19: web, podcast, TV (EU), TV (US), off
  for (const r of await row.getByRole("radio").all()) expect((await r.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByTestId("export-loudness-podcast").click();
  await expect(row).toHaveAttribute("data-value", "podcast");
  // the preset is not turned into "custom" by it (a platform's size cap stays)
  await expect(page.getByTestId("export-cap-note")).toHaveCount(0);
});

test("a file exported with Normalize loudness measures -14 LUFS +-1 with true peak <= -1 dBTP", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "export does not depend on the viewport");
  test.setTimeout(180_000);
  const bytes = readFileSync(CLIP).toString("base64");
  const run = (loudness: { target: number } | undefined) =>
    page.evaluate(async ({ bytes, loudness }) => {
      type Engine = {
        editing: { project(): Promise<unknown> };
        export: { start(s: unknown): Promise<{ onProgress(l: (p: { phase: string }) => void): () => void; result: Promise<{ stats: { loudness?: unknown }; file(): Promise<File>; remove(): Promise<void> }> }> };
        media: { open(b: Blob, o: unknown): Promise<{ audio(start: number, count: number): Promise<Float32Array>; close(): Promise<void> }> };
      };
      const { engine } = (window as unknown as { __overcut: { engine: Engine } }).__overcut;
      type P = { media: { id: string }[]; sequences: { id: string }[] };
      const p = (await engine.editing.project()) as P;
      const blob = new Blob([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], { type: "video/mp4" });
      const job = await engine.export.start({ sequence: p.sequences[0]!.id, sources: { [p.media[0]!.id]: blob }, container: "webm", videoCodec: "vp9", videoBitrate: 2_000_000, hardware: "prefer-software", creationTime: 1_700_000_000_000, ...(loudness ? { loudness } : null) });
      const phases = new Set<string>();
      job.onProgress((pr) => phases.add(pr.phase));
      const res = await job.result;
      const file = await res.file();
      const h = await engine.media.open(file, { gpu: false, audioRate: 48_000 });
      const pcm = await h.audio(0, 48_000); // interleaved stereo
      await h.close();
      await res.remove();
      return { pcm: Array.from(pcm), report: res.stats.loudness ?? null, phases: [...phases] };
    }, { bytes, loudness });
  const lufs = (pcm: number[]) => {
    const n = pcm.length / 2;
    const l = new Float32Array(n);
    const r = new Float32Array(n);
    for (let i = 0; i < n; i++) { l[i] = pcm[i * 2]!; r[i] = pcm[i * 2 + 1]!; }
    return measure(l, r, 48_000);
  };
  const plain = lufs((await run(undefined)).pcm);
  const norm = await run({ target: -14 });
  const out = lufs(norm.pcm);
  console.log("loudness export:", JSON.stringify({ plain, out, report: norm.report, phases: norm.phases }));
  expect(plain.integrated).toBeLessThan(-16); // the clip as made is well under the target, so the test shows a real change
  expect(Math.abs(out.integrated - -14)).toBeLessThanOrEqual(1);
  expect(out.truePeakDb).toBeLessThanOrEqual(-1);
  expect(norm.phases[0]).toBe("measuring"); // before any frame: the progress bar never steps back
});
