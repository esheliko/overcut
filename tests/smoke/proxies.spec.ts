import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

/**
 * Proxies (docs/features/proxies.md, ADR 0016): a 4K-class clip gets a lighter editing copy made in the background, with quiet progress on the
 * media item and next to the transport. A reload mid-job resumes where it stopped (finished segments are kept), the job finishes, and the preview
 * then decodes from the proxy while export reads the original. Fixture: `tests/fixtures/uhd4k.mp4` (3840x2160, 12 s at 15 fps, made by make.sh).
 */
const CLIP = resolve("tests/fixtures/uhd4k.mp4");
const FRAMES = 180;

type Item = { id: string; state: string; progress: number; reason: string; mode: string; source: string };
type Status = { items: Item[]; bytes: number; capBytes: number };
type Hook = {
  player: { seek(f: number): void };
  rpc(r: { name: string }): Promise<unknown>;
  stats(): Promise<{ scrubMs: number[] }>;
};

const status = (page: Page): Promise<Status | null> =>
  page.evaluate(async () => {
    const h = (window as unknown as { __overcutPreview?: Hook }).__overcutPreview;
    return h ? ((await h.rpc({ name: "proxy" })) as Status) : null;
  });

async function ready(page: Page) {
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
}

async function showBin(page: Page) {
  if ((page.viewportSize()?.width ?? 0) >= 720) return;
  const panel = page.getByTestId("panel-tool");
  if ((await panel.getAttribute("data-open")) !== "true") await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Media" }).click();
}

test("a 4K clip gets a lighter copy in the background that survives a reload, then the preview plays from it and export reads the original", async ({ page }, info) => {
  test.setTimeout(420_000);
  await page.addInitScript(() => { delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker; }); // "Save" downloads (as in export-dialog.spec.ts)
  await page.goto("/?e2e=bare"); // the store hook (to shorten the export below), no seeded media
  await ready(page);
  await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 20_000 });
  await page.getByTestId("preview-input").setInputFiles(CLIP);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 30_000 });

  // Quality ladder (T1-02, docs/features/preview.md): played at once, before any lighter copy exists, the preview steps down to lighter pictures
  // instead of dropping frames, and the sound never has a gap. "The device cannot decode 4K in time" is made the same on every machine: the
  // decoders are paced to 8 pictures a second for this play (the `decode-pace` test hook; the clip is 15 fps). Before, the spec relied on the
  // runner's software decode being too slow, and a fast or idle CI runner kept up, so the ladder never had a reason to step down (downs = 0).
  // PH-01: the ladder now steps down only to rungs that make the playback lighter. Right after import there is no copy segment and no strip yet, so
  // the smaller-picture rungs are the only help, and they help on the CPU upload path only (pixels are copied). The play is pinned to that path;
  // the GPU-path case (stay on `full`) is phone-clip-play.spec.ts. Before, the path was whatever the runner's measurement chose.
  const ladder = await page.evaluate(async () => {
    const h = (window as unknown as { __overcutPreview: { player: { toggle(): void }; rpc(r: { name: string; ms?: number; path?: string }): Promise<unknown>; stats(): Promise<{ presented: number; dropped: number; times: number[]; audioUnderruns: number; ladder: { rung: number; downs: number } }> } }).__overcutPreview;
    await h.rpc({ name: "upload-path", path: "cpu" });
    await h.rpc({ name: "decode-pace", ms: 125 });
    const a = await h.stats();
    h.player.toggle();
    await new Promise((r) => setTimeout(r, 4000));
    h.player.toggle();
    await h.rpc({ name: "decode-pace", ms: 0 });
    const b = await h.stats();
    const t = b.times.slice(a.times.length);
    return { downs: b.ladder.downs, rung: b.ladder.rung, underruns: b.audioUnderruns - a.audioUnderruns, presented: b.presented - a.presented, dropped: b.dropped - a.dropped, fps: t.length > 1 ? (t.length - 1) / (t[t.length - 1]! - t[0]!) : 0 };
  });
  info.annotations.push({ type: "ladder", description: JSON.stringify(ladder) });
  expect(ladder.downs).toBeGreaterThan(0);
  expect(ladder.underruns).toBe(0);
  expect(ladder.presented).toBeGreaterThan(20);

  // The job starts by itself (4K = the policy says yes) and says so, quietly: next to the transport and on the media item.
  await expect.poll(async () => (await status(page))?.items[0]?.reason, { timeout: 30_000 }).toBe("resolution");
  const hint = page.getByTestId("proxy-hint");
  await expect(hint).toBeVisible({ timeout: 30_000 });
  await expect(hint).toHaveAttribute("title", /Preparing smooth playback \d+%/);
  await expect(page.getByTestId("proxy-caption")).toContainText(/Preparing smooth playback \d+ %/); // M5F-13: the words are on the picture, the bar keeps only its ring
  await showBin(page);
  await expect(page.getByTestId("bin-proxy-progress")).toContainText(/Preparing smooth playback \d+%/);
  await expect(page.getByTestId("bin-proxy-switch")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("dialog")).toHaveCount(0); // never a modal
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  // The file must be kept on the device to come back after a reload (no file handle here: ADR 0021).
  await expect(page.getByTestId("bin-storage")).toContainText("kept on this device", { timeout: 30_000 });

  // Reload once the first of the three segments is finished (progress counts frames, segments go front to back) and the job is not done.
  await expect.poll(async () => (await status(page))?.items[0]?.progress ?? 0, { timeout: 120_000, intervals: [50] }).toBeGreaterThan(0.34);
  const mid = (await status(page))!.items[0]!;
  expect(mid.state).not.toBe("ready");
  const before = Math.floor(mid.progress * 3) / 3; // whole segments (three of 4 s)
  info.annotations.push({ type: "reload at", description: `${Math.round(mid.progress * 100)}% (${mid.state})` });

  await page.reload();
  await ready(page);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 30_000 });
  // Resumed: the first report after the reload already counts the finished segments (it never restarts from 0), then it finishes.
  await expect.poll(async () => (await status(page))?.items[0]?.state ?? "none", { timeout: 30_000, intervals: [20] }).not.toBe("none");
  const first = (await status(page))!.items[0]!;
  expect(before).toBeGreaterThan(0.3);
  expect(first.progress).toBeGreaterThanOrEqual(before - 1e-6);
  info.annotations.push({ type: "after reload", description: `${Math.round(first.progress * 100)}% (${first.state})` });
  await expect.poll(async () => (await status(page))?.items[0]?.state, { timeout: 180_000, intervals: [250] }).toBe("ready");
  await expect(page.getByTestId("proxy-hint")).toHaveCount(0);
  const done = (await status(page))!;
  expect(done.items[0]!.source).toBe("proxy");
  expect(done.bytes).toBeGreaterThan(10_000);
  expect(done.bytes).toBeLessThan(5_000_000);

  // The player decodes from the proxy: seeks are answered from it (exact frames, original indices).
  const seeks = await page.evaluate(async (frames) => {
    const h = (window as unknown as { __overcutPreview: Hook }).__overcutPreview;
    const n0 = (await h.stats()).scrubMs.length;
    for (let i = 0; i < 6; i++) {
      h.player.seek(Math.floor(((i + 1) * frames) / 8));
      const until = performance.now() + 10_000;
      while ((await h.stats()).scrubMs.length < n0 + i + 1 && performance.now() < until) await new Promise((r) => setTimeout(r, 5));
    }
    return (await h.stats()).scrubMs.length - n0;
  }, FRAMES);
  expect(seeks).toBe(6);
  expect((await status(page))!.items[0]!.source).toBe("proxy");

  if (info.project.name !== "desktop") return; // export is engine work, not layout: one viewport is enough (as in export.spec.ts)
  // Export reads the original, never the proxy: the fixture's 2-px stripes survive a 1080p export of the 4K original (contrast ~170 between
  // neighbouring pixels) but not one made from a 720p copy (~5). The clips are trimmed to 2 s first (a 4K software decode is slow here).
  await page.evaluate(async () => {
    const { session } = (window as unknown as { __overcut: { session: { editing: { project(): Promise<unknown> } } } }).__overcut;
    const store = (window as unknown as { __overcutStore: { apply(o: unknown[]): Promise<unknown> } }).__overcutStore;
    const p = (await session.editing.project()) as { sequences: { tracks: { clips: { id: string }[] }[] }[] };
    await store.apply(p.sequences[0]!.tracks.flatMap((t) => t.clips.map((c) => ({ op: "trim_out", clip: c.id, end: 2 * 705_600_000 }))));
  });
  await page.getByTestId("export-open").click();
  await page.getByTestId("export-preset-youtube").check();
  await page.getByTestId("export-go").click();
  await expect(page.getByTestId("export-done")).toBeVisible({ timeout: 180_000 });
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-save").click()]);
  const out = (await download.path())!;
  // Decode frame 10 of the exported file in the page (a <video> element, no ffmpeg needed) and read the stripe patch at 1920x1080.
  const b64 = readFileSync(out).toString("base64");
  const contrast = await page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const v = document.createElement("video");
    v.muted = true;
    v.src = URL.createObjectURL(new Blob([bytes], { type: "video/mp4" }));
    await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error("video cannot decode the export")); });
    v.currentTime = 10.5 / 15;
    await new Promise((res) => { v.onseeked = res; });
    const c = new OffscreenCanvas(1920, 1080);
    const g = c.getContext("2d")!;
    g.drawImage(v, 0, 0, 1920, 1080);
    const px = g.getImageData(0, 0, 1920, 1080).data;
    const lum = (x: number, y: number) => { const i = (y * 1920 + x) * 4; return 0.299 * px[i]! + 0.587 * px[i + 1]! + 0.114 * px[i + 2]!; };
    let sum = 0;
    let n = 0;
    for (let y = 840; y < 980; y += 10) for (let x = 100; x < 379; x++) { sum += Math.abs(lum(x + 1, y) - lum(x, y)); n++; }
    return sum / n;
  }, b64);
  info.annotations.push({ type: "export stripe contrast", description: contrast.toFixed(1) });
  expect(contrast).toBeGreaterThan(60);
  // and the preview still decodes from the proxy afterwards
  expect((await status(page))!.items[0]!.source).toBe("proxy");
});

// W3-1 (docs/features/proxies.md "Root cause of W3-1"): playing right after the import used to end the build at one segment with an unlisted
// file and the item marked failed: the build paused mid-segment, the playhead moved into another segment, the build resumed there, and the
// segment that was being encoded was then refused by the job. Now it finishes; W3-3: the quality ladder climbs back once the copy is complete.
test("playing right after the import (and again mid-build) never stops the lighter copy; the ladder climbs back once it is complete", async ({ page }, info) => {
  test.setTimeout(300_000);
  await page.goto("/?e2e=bare");
  await ready(page);
  await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 20_000 });
  await page.getByTestId("preview-input").setInputFiles(CLIP);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 30_000 });
  const t0 = Date.now();
  type Ladder = { rung: number; name: string; downs: number; ups: number };
  const play = (ms: number) =>
    page.evaluate(async (ms) => {
      const h = (window as unknown as { __overcutPreview: { player: { toggle(): void }; stats(): Promise<{ ladder: Ladder }> } }).__overcutPreview;
      h.player.toggle();
      await new Promise((r) => setTimeout(r, ms));
      h.player.toggle();
      return (await h.stats()).ladder;
    }, ms);
  // Play within 1 s of the import, for 5 s.
  const first = await play(5000);
  expect(Date.now() - t0).toBeLessThan(1000 + 5000 + 2000);
  info.annotations.push({ type: "ladder after the first play", description: JSON.stringify(first) });

  const seen = new Set<string>();
  const state = async () => { const it = (await status(page))?.items[0]; if (it) seen.add(it.state); return it; };
  // Once a segment is being encoded, play again across the next segment boundary: the build pauses mid-segment and the playhead moves on.
  await expect.poll(async () => (await state())?.state, { timeout: 60_000, intervals: [50] }).toBe("building");
  await play(5000);
  await expect.poll(async () => (await state())?.state, { timeout: 180_000, intervals: [100] }).toBe("ready");
  const done = (await state())!;
  info.annotations.push({ type: "states", description: [...seen].join(" ") });
  expect(seen.has("failed")).toBe(false);
  expect(done.progress).toBe(1);
  expect(done.source).toBe("proxy");
  expect((await status(page))!.bytes).toBeGreaterThan(100_000); // three segments, not a one-segment stub
  await showBin(page);
  await expect(page.getByTestId("bin-proxy-stopped")).toHaveCount(0);

  // W3-3: the ladder went down while the heavy original played; with the copy complete it is back on "proxy" (same pictures as "full") or "full".
  await page.evaluate(() => (window as unknown as { __overcutPreview: { player: { seek(f: number): void } } }).__overcutPreview.player.seek(0));
  const after = await play(3000);
  info.annotations.push({ type: "ladder after the copy", description: JSON.stringify(after) });
  expect(after.rung).toBeLessThanOrEqual(1);

  // FP-2: even the complete copy decodes late (a slow phone; made certain on any runner with the `decode-pace` hook: 8 pictures a second for a
  // 15 fps clip). The ladder sinks to "light" and, since every rung is as bad, tries upwards anyway instead of staying there for good; once
  // decoding keeps up again it climbs back to "proxy" / "full".
  const pace = (ms: number) => page.evaluate((ms) => (window as unknown as { __overcutPreview: { rpc(r: { name: string; ms: number }): Promise<unknown> } }).__overcutPreview.rpc({ name: "decode-pace", ms }), ms);
  // P-02 (flake "sank to light", once in CI): with the copy complete, its strip is dropped and the copy reads the same pictures as "full", so the
  // only lighter rungs left are the smaller pictures, which help on the CPU upload path only (PH-01). The path was whatever the runner's timing
  // measurement had chosen (or not yet chosen) by then: on `frame` the ladder rightly stays on "full" and never sinks. Pinned like the first test.
  await page.evaluate(() => (window as unknown as { __overcutPreview: { rpc(r: { name: string; path: string }): Promise<unknown> } }).__overcutPreview.rpc({ name: "upload-path", path: "cpu" }));
  const rungs = () => page.evaluate(async () => (await (window as unknown as { __overcutPreview: { stats(): Promise<{ rungs: [number, number][] }> } }).__overcutPreview.stats()).rungs);
  const seen0 = (await rungs()).length;
  await pace(125);
  const slow = await play(10_000);
  const slowMoves = (await rungs()).slice(seen0).map((m) => m[1]);
  info.annotations.push({ type: "ladder while decoding late", description: JSON.stringify({ slow, slowMoves }) });
  const bottom = slowMoves.indexOf(3);
  expect(bottom, "sank to light").toBeGreaterThanOrEqual(0);
  expect(slowMoves.slice(bottom + 1).some((r) => r < 3), "tried upwards from light").toBe(true);
  await pace(0);
  await page.evaluate(() => (window as unknown as { __overcutPreview: { player: { seek(f: number): void } } }).__overcutPreview.player.seek(0));
  const back = await play(10_000);
  info.annotations.push({ type: "ladder once decoding keeps up", description: JSON.stringify(back) });
  expect(back.rung).toBeLessThanOrEqual(1);
  expect(back.ups).toBeGreaterThan(slow.ups);
});
