import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * M3 T3-02 (`docs/features/shapes.md`): shapes, lines, arrows and SVG graphics, desktop 1280x800 and phone 390x844. Each kind is added from
 * the Text tool, recoloured orange and found in the preview; an SVG picture is imported and found; an unsafe SVG is refused with a message;
 * the exported file has the graphic at the same frame as the preview. `SHAPE_SHOTS=<dir>` saves screenshots, `SHAPE_BENCH=1` logs the cost of
 * three graphics at 1080p.
 */
const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4"); // 160x120, 30 fps, 1 s
const SHOTS = process.env.SHAPE_SHOTS;
const FRAME = 15;
const ORANGE = "#ff8000";
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20"><rect width="40" height="20" rx="4" fill="#ff8000"/><circle cx="20" cy="10" r="6" fill="#ffffff"/></svg>';
const UNSAFE = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect width="10" height="10"/></svg>';

type Hook = { player: { seek(f: number): void }; stats(): Promise<{ scrubMs: number[] }>; shot(): Promise<{ width: number; height: number; data: Uint8ClampedArray }> };
type Clip = { id: string; text?: { text: string; shape?: { kind: string; fill?: number[]; stroke?: { colour: number[] } } } };

const graphics = (page: Page) => page.evaluate(async () => {
  const { session } = (window as unknown as { __overcut: { session: { editing: { project(): Promise<{ sequences: { tracks: { clips: Clip[] }[] }[] }> } } } }).__overcut;
  return (await session.editing.project()).sequences[0]!.tracks.flatMap((t) => t.clips).filter((c) => c.text?.shape);
});

/** A screenshot for the PR: the phone at 360 x 640 (the test itself runs at 390 x 844), the desktop as it is. */
async function snap(page: Page, path: string, phone: boolean): Promise<void> {
  if (phone) { await page.setViewportSize({ width: 360, height: 640 }); await page.waitForTimeout(600); }
  await page.screenshot({ path });
  if (phone) { await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(300); }
}

async function open(page: Page): Promise<void> {
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  await page.evaluate(async () => {
    const { session } = (window as unknown as { __overcut: { session: { editing: { project(): Promise<{ sequences: { id: string }[] }> } } } }).__overcut;
    const store = (window as unknown as { __overcutStore: { apply(o: unknown[]): Promise<unknown> } }).__overcutStore;
    const seq = (await session.editing.project()).sequences[0]!;
    await store.apply([{ op: "set_canvas", sequence: seq.id, frame_rate: { num: 30, den: 1 }, resolution: { width: 640, height: 360 }, size_fixed: true, rate_fixed: false }]);
  });
}

async function textTool(page: Page, phone: boolean): Promise<void> {
  if (phone) {
    if (!(await page.getByTestId("strip-text").isVisible())) await page.locator(".tool-back").click();
    await page.getByTestId("strip-text").click();
  } else await page.getByRole("navigation", { name: /tools/i }).getByRole("button", { name: "Text" }).click();
  await expect(page.getByTestId("shapes-panel")).toBeVisible();
}

const isOrange = (r: number, g: number, b: number) => r > 200 && g > 90 && g < 170 && b < 70;

/** Orange pixels in the preview at `f`. */
async function orangeAt(page: Page, f = FRAME): Promise<number> {
  return page.evaluate(async ({ f, src }) => {
    const isOrange = new Function(`return ${src}`)() as (r: number, g: number, b: number) => boolean;
    const h = (window as unknown as { __overcutPreview: Hook }).__overcutPreview;
    const n = (await h.stats()).scrubMs.length;
    h.player.seek(f);
    const until = performance.now() + 15_000;
    while ((await h.stats()).scrubMs.length <= n && performance.now() < until) await new Promise((r) => setTimeout(r, 25));
    const s = await h.shot();
    let k = 0;
    for (let i = 0; i < s.data.length; i += 4) if (isOrange(s.data[i]!, s.data[i + 1]!, s.data[i + 2]!)) k++;
    return k;
  }, { f, src: isOrange.toString() });
}

const seek0 = (page: Page) => page.evaluate(() => (window as unknown as { __overcutPreview: Hook }).__overcutPreview.player.seek(0));
const removeGraphics = (page: Page) => page.evaluate(async () => {
  const { session } = (window as unknown as { __overcut: { session: { editing: { project(): Promise<{ sequences: { tracks: { clips: Clip[] }[] }[] }> } } } }).__overcut;
  const store = (window as unknown as { __overcutStore: { apply(o: unknown[]): Promise<unknown>; setSelection(s: Set<string>): void } }).__overcutStore;
  const ids = (await session.editing.project()).sequences[0]!.tracks.flatMap((t) => t.clips).filter((c) => c.text?.shape).map((c) => c.id);
  if (ids.length) await store.apply(ids.map((clip) => ({ op: "delete", clip })));
});

test("shapes: add each kind and an SVG; the preview and the exported file draw them; an unsafe SVG is refused", async ({ page }, info) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const phone = info.project.name === "phone";
  await open(page);
  const base = await orangeAt(page);

  for (const kind of ["rect", "rounded_rect", "ellipse", "line", "arrow"]) {
    await seek0(page);
    await textTool(page, phone);
    await page.getByTestId(`shape-add-${kind}`).click();
    await expect.poll(async () => (await graphics(page)).map((c) => c.text!.shape!.kind)).toEqual([kind]);
    await expect(page.getByTestId("shape-section")).toBeVisible();
    const line = kind === "line" || kind === "arrow";
    await page.getByTestId(line ? "shape-stroke-colour" : "shape-fill-colour").fill(ORANGE);
    await expect.poll(async () => { const s = (await graphics(page))[0]!.text!.shape!; return (line ? s.stroke?.colour : s.fill)?.join(","); }).toBe("255,128,0");
    await expect.poll(() => orangeAt(page), { timeout: 20_000, message: `${kind} is drawn` }).toBeGreaterThan(base + (line ? 60 : 1500));
    await removeGraphics(page);
  }

  // An unsafe SVG is refused with a message; nothing is added.
  await seek0(page);
  await textTool(page, phone);
  await page.getByTestId("shape-svg-input").setInputFiles({ name: "bad.svg", mimeType: "image/svg+xml", buffer: Buffer.from(UNSAFE) });
  await expect(page.getByTestId("shape-svg-error")).toContainText("can't be used");
  expect(await graphics(page)).toEqual([]);

  // A good one is a graphic with its document.
  await page.getByTestId("shape-svg-input").setInputFiles({ name: "badge.svg", mimeType: "image/svg+xml", buffer: Buffer.from(SVG) });
  await expect.poll(async () => (await graphics(page)).map((c) => c.text!.shape!.kind)).toEqual(["svg"]);
  await expect(page.getByTestId("shape-svg-error")).toHaveCount(0);
  await expect.poll(() => orangeAt(page), { timeout: 20_000, message: "the SVG is drawn" }).toBeGreaterThan(base + 3000);
  const preview = await orangeAt(page);

  // Export through the production pipeline, decode the frame: the same graphic is there.
  const bytes = readFileSync(CLIP).toString("base64");
  const r = await page.evaluate(async ({ bytes, f, src }) => {
    const isOrange = new Function(`return ${src}`)() as (r: number, g: number, b: number) => boolean;
    type Engine = {
      editing: { project(): Promise<{ media: { id: string; kind: string }[]; sequences: { id: string }[] }> };
      export: { start(s: unknown): Promise<{ result: Promise<{ file(): Promise<File>; remove(): Promise<void> }> }> };
      media: { open(b: Blob, o: unknown): Promise<{ videoFrame(i: number): Promise<{ rgba: Uint8Array; width: number; height: number; release(): void }>; close(): Promise<void> }> };
    };
    const { engine } = (window as unknown as { __overcut: { engine: Engine } }).__overcut;
    const p = await engine.editing.project();
    const blob = new Blob([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], { type: "video/mp4" });
    const job = await engine.export.start({ sequence: p.sequences[0]!.id, sources: { [p.media.find((m) => m.kind === "video")!.id]: blob }, container: "webm", videoCodec: "vp9", videoBitrate: 20_000_000, hardware: "prefer-software", creationTime: 1_700_000_000_000 });
    const res = await job.result;
    const h = await engine.media.open(await res.file(), { gpu: false, audioRate: 48_000 });
    const fr = await h.videoFrame(f);
    let k = 0;
    for (let i = 0; i < fr.rgba.length; i += 4) if (isOrange(fr.rgba[i]!, fr.rgba[i + 1]!, fr.rgba[i + 2]!)) k++;
    const out = { size: [fr.width, fr.height], orange: k, px: fr.width * fr.height };
    fr.release();
    await h.close();
    await res.remove();
    return out;
  }, { bytes, f: FRAME, src: isOrange.toString() });
  const shot = await page.evaluate(async () => { const s = await (window as unknown as { __overcutPreview: Hook }).__overcutPreview.shot(); return s.width * s.height; });
  console.log(`shapes export (${info.project.name}):`, JSON.stringify({ ...r, preview, base, shot }));
  expect(r.size).toEqual([640, 360]);
  // The same share of the frame is orange in the preview and in the file (sizes differ; VP9 is lossy): within 15%.
  const share = (preview - base) / shot, fileShare = r.orange / r.px;
  expect(fileShare).toBeGreaterThan(share * 0.85);
  expect(fileShare).toBeLessThan(share * 1.15 + 0.01);
  expect(errors).toEqual([]);
  if (SHOTS) {
    // The SVG with an arrow on top (selected, so Details shows its fields).
    await seek0(page);
    await textTool(page, phone);
    await page.getByTestId("shape-add-arrow").click();
    await expect.poll(async () => (await graphics(page)).length).toBe(2);
    await page.evaluate(() => (window as unknown as { __overcutPreview: Hook }).__overcutPreview.player.seek(15));
    await page.waitForTimeout(500);
    await snap(page, `${SHOTS}/shape-svg-${info.project.name}.png`, phone);
  }
});

/** `SHAPE_BENCH=1`: preview frame time on a 1920x1080 sequence without graphics and with three (a rounded rectangle, an arrow, an SVG). */
test("shapes cost: three graphics at 1080p (measurement)", async ({ page }, info) => {
  test.skip(!process.env.SHAPE_BENCH || info.project.name !== "desktop", "a measurement, run on demand");
  test.setTimeout(180_000);
  await open(page);
  const r = await page.evaluate(async (svg) => {
    const { session } = (window as unknown as { __overcut: { session: { editing: { project(): Promise<{ sequences: { id: string; tracks: unknown[] }[] }> } } } }).__overcut;
    const store = (window as unknown as { __overcutStore: { apply(o: unknown[]): Promise<unknown> } }).__overcutStore;
    const h = (window as unknown as { __overcutPreview: Hook }).__overcutPreview;
    const seq = (await session.editing.project()).sequences[0]!;
    await store.apply([{ op: "set_canvas", sequence: seq.id, frame_rate: { num: 30, den: 1 }, resolution: { width: 1920, height: 1080 }, size_fixed: true, rate_fixed: false }]);
    const run = async () => {
      const ms: number[] = [];
      for (let i = 0; i < 3; i++) for (let f = 0; f < 20; f++) {
        const n = (await h.stats()).scrubMs.length;
        h.player.seek(f);
        while ((await h.stats()).scrubMs.length <= n) await new Promise((r) => setTimeout(r, 5));
        ms.push((await h.stats()).scrubMs.at(-1)!);
      }
      ms.sort((a, b) => a - b);
      return { mean: Math.round((ms.reduce((a, b) => a + b, 0) / ms.length) * 10) / 10, median: ms[ms.length >> 1], p90: ms[Math.floor(ms.length * 0.9)] };
    };
    const none = await run();
    const id = (n: number) => n.toString(16).padStart(32, "0");
    const shapes = [
      { kind: "rounded_rect", width: 0.6, height: 0.3, fill: [10, 132, 255], corner: 0.2, stroke: { colour: [255, 255, 255], width: 0.01 } },
      { kind: "arrow", width: 0.5, height: 0.06, stroke: { colour: [255, 212, 0], width: 0.016 } },
      { kind: "svg", width: 0.8, height: 0.4, svg },
    ];
    const ops: unknown[] = [];
    shapes.forEach((shape, i) => {
      ops.push({ op: "add_track", sequence: seq.id, index: seq.tracks.length + i, track: { id: id(0x9000 + i), kind: "text", name: `G${i + 1}`, muted: false, locked: false, clips: [] } });
      ops.push({ op: "insert_clip", track: id(0x9000 + i), clip: { id: id(0x9100 + i), media: "0".repeat(32), start: 0, source_in: 0, duration: 705_600_000, text: { text: "", shape } } });
    });
    await store.apply(ops);
    const t0 = performance.now();
    await run(); // first pass rasterizes (cached after)
    const first = performance.now() - t0;
    const three = await run();
    return { none, three, firstPassMs: Math.round(first) };
  }, SVG);
  console.log("shapes cost (1080p, 60 frames):", JSON.stringify(r));
});
