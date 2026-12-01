import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";

/**
 * R-07 / audit FMT-5 and ADR 0017 (docs/features/vfr-drift.md): `tests/fixtures/vfr-step.mp4` is 30 fps for 5 s, then 18.75 fps, at a millisecond
 * timescale; every picture carries its number in 8 binary stripes. Frame step across the rate change must show, at each step, the picture whose time
 * slot holds that 30 fps grid frame (before the fix every third step in the 30 fps part repeated the previous picture). Then a short real export of
 * the same clip: ffprobe stream starts and durations, and the pictures in the file at times on both sides of the change.
 */
const CLIP = resolve("tests/fixtures/vfr-step.mp4");

/** The picture grid frame `n` (30 fps) must show: its slot, 1/30 s apart to 5 s, then 1600/30 ms apart (pictures 150..243). */
const expected = (n: number): number => {
  const ms = (n * 1000) / 30;
  return ms < 5000 ? n : Math.min(243, 150 + Math.floor(((ms - 5000) * 30) / 1600 + 1e-9));
};

type Hook = {
  player: { seek(f: number): void; step(d: number): void; frame: number };
  stats(): Promise<{ scrubMs: number[] }>;
  gpu(): Promise<{ canvas: { width: number; height: number } }>;
  probe(x: number, y: number): Promise<number[]>;
};

/** The number the preview shows: one probe per stripe (centre of each 40 px column, middle row), white = 1. */
const shown = (page: Page): Promise<number> =>
  page.evaluate(async () => {
    const h = (window as unknown as { __overcutPreview: Hook }).__overcutPreview;
    const { canvas } = await h.gpu();
    let n = 0;
    for (let b = 0; b < 8; b++) {
      const px = await h.probe(Math.round(((b * 40 + 20) / 320) * canvas.width), canvas.height >> 1);
      if ((px[0] ?? 0) > 128) n |= 1 << b;
    }
    return n;
  });

/** Seek (or step) and wait until the exact frame, not a stand-in, has been drawn. */
async function go(page: Page, how: { seek: number } | { step: number }): Promise<void> {
  const before = await page.evaluate(async () => (await (window as unknown as { __overcutPreview: Hook }).__overcutPreview.stats()).scrubMs.length);
  await page.evaluate((how) => {
    const p = (window as unknown as { __overcutPreview: Hook }).__overcutPreview.player;
    if ("seek" in how) p.seek(how.seek);
    else p.step(how.step);
  }, how);
  await expect.poll(async () => page.evaluate(async () => (await (window as unknown as { __overcutPreview: Hook }).__overcutPreview.stats()).scrubMs.length), { timeout: 15_000 }).toBeGreaterThan(before);
}

test("frame step across a VFR rate change shows the right picture at every step (FMT-5)", async ({ page }, info) => {
  test.setTimeout(120_000);
  await page.goto("/");
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 20_000 });
  await page.getByTestId("preview-input").setInputFiles(CLIP);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  await expect.poll(() => page.evaluate(async () => (await (window as unknown as { __overcutPreview?: { media(): Promise<unknown[]> } }).__overcutPreview?.media())?.length ?? 0), { timeout: 20_000 }).toBeGreaterThan(0);
  await expect.poll(async () => { const b = (await page.getByTestId("preview-canvas").boundingBox())!; return Math.abs(b.width / b.height - 16 / 9); }).toBeLessThan(0.03);

  // The 30 fps part far from the change too: every third step used to repeat (grid 2, 5, 8... showed 1, 4, 7...).
  const start = info.project.name === "phone" ? 143 : 141;
  await go(page, { seek: start });
  const seen: [number, number, number][] = [[start, expected(start), await shown(page)]];
  for (let n = start + 1; n <= start + 15; n++) {
    await go(page, { step: 1 });
    seen.push([n, expected(n), await shown(page)]);
  }
  console.log("vfr step [grid frame, expected picture, shown picture]:", JSON.stringify(seen));
  for (const [n, want, got] of seen) expect(got, `grid frame ${n}`).toBe(want);
  for (const n of [2, 5, 8]) {
    await go(page, { seek: n });
    expect(await shown(page), `grid frame ${n}`).toBe(n);
  }
});

test("a VFR clip exports at 30 fps CFR: streams start at 0, audio and video lengths match, pictures on both sides of the change are right", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "export does not depend on the viewport");
  let ffprobe = true;
  try {
    execFileSync("ffprobe", ["-version"], { stdio: "ignore" });
  } catch {
    ffprobe = false;
  }
  test.skip(!ffprobe, "ffprobe is not installed here");
  test.setTimeout(180_000);
  await page.goto("/#export-harness");
  await page.waitForFunction(() => (window as unknown as { __exportHarness?: unknown }).__exportHarness !== undefined, null, { timeout: 30_000 });
  const base64 = readFileSync(CLIP).toString("base64");
  const seconds = 8;
  const r = await page.evaluate(
    (run) => (window as unknown as { __exportHarness: { run(r: unknown, keep: boolean): Promise<{ ok: boolean; message?: string; stats?: { frames: number }; slices?: string[] }> } }).__exportHarness.run(run, true),
    { seconds, width: 320, height: 180, realMedia: { base64, name: "vfr-step.mp4" }, settings: { container: "webm", videoCodec: "vp9", creationTime: 1_700_000_000_000, capture: "readback" } },
  );
  expect(r.message).toBeUndefined();
  expect(r.ok).toBe(true);
  expect(r.stats?.frames).toBe(seconds * 30);
  const file = info.outputPath("vfr-step.webm");
  writeFileSync(file, Buffer.concat((r.slices ?? []).map((s) => Buffer.from(s, "base64"))));
  // WebM streams carry no duration of their own: each stream's start and end come from its packets (first pts, last pts + duration).
  const probe = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=index,codec_type:packet=stream_index,pts_time,duration_time", "-of", "json", file], { maxBuffer: 1 << 26 }).toString()) as { streams: { index: number; codec_type: string }[]; packets: { stream_index: number; pts_time: string; duration_time?: string }[] };
  const span = (kind: string) => {
    const idx = probe.streams.find((x) => x.codec_type === kind)!.index;
    const p = probe.packets.filter((x) => x.stream_index === idx);
    const starts = p.map((x) => Number(x.pts_time));
    return { start: Math.min(...starts), end: Math.max(...p.map((x) => Number(x.pts_time) + Number(x.duration_time ?? 0))), packets: p.length };
  };
  const v = span("video");
  const a = span("audio");
  console.log("vfr export streams:", JSON.stringify({ video: v, audio: a }));
  expect(v.packets).toBe(seconds * 30);
  expect(v.start).toBeCloseTo(0, 3);
  expect(Math.abs(a.start)).toBeLessThan(0.0005);
  expect(v.end).toBeCloseTo(seconds, 2);
  expect(Math.abs(a.end - v.end)).toBeLessThan(0.021); // within one Opus frame, far under one video frame (33 ms)
  // Pictures in the file: output frame n shows the source picture of its slot (the same rule as the preview).
  for (const n of [2, 5, 140, 149, 151, 152, 160, 200, 239]) {
    const gray = execFileSync("ffmpeg", ["-v", "error", "-i", file, "-vf", `select=eq(n\\,${n}),scale=320:180,format=gray`, "-frames:v", "1", "-f", "rawvideo", "-"]);
    let got = 0;
    for (let b = 0; b < 8; b++) if ((gray[90 * 320 + b * 40 + 20] ?? 0) > 128) got |= 1 << b;
    expect(got, `exported frame ${n}`).toBe(expected(n));
  }
});
