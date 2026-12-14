import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/**
 * M2-032 (EX-05): GIF, animated WebP, APNG, a still frame and an image sequence, end to end in Chromium.
 * 1. Engine level (`/#export-harness`, the 1280x720 test pattern at 30 fps): a 2 s range from 1 s as each format, decoded back in the page
 *    (`ImageDecoder`: frame count and summed frame durations) and, for GIF / APNG / PNG, with ffprobe.
 * 2. The dialog (desktop and phone): "GIF & pictures", each animated format and a still, through the queue, shown in the queue panel, saved.
 */
const FIX = resolve("crates/media/tests/fixtures");

type Outcome = { ok: boolean; code?: string; message?: string; mime?: string; fileBytes?: number; stats?: { frames: number; encodeMs: number; durationSeconds: number; codecs: string }; leftoverFiles: number; slices?: string[] };
type Decoded = { each: number[]; frames: number; durationUs: number; width: number; height: number; repetition: number | null };

async function harness(page: Page) {
  await page.goto("/#export-harness");
  await page.waitForFunction(() => (window as unknown as { __exportHarness?: unknown }).__exportHarness !== undefined, null, { timeout: 30_000 });
}
const run = (page: Page, settings: Record<string, unknown>) =>
  page.evaluate((s) => (window as unknown as { __exportHarness: { run(r: unknown, keep: boolean): Promise<Outcome> } }).__exportHarness.run({ seconds: 4, settings: s }, true), settings);

/** Frame count, total duration and size as the browser's own image decoder sees the file. */
const decode = (page: Page, slices: string[], type: string) =>
  page.evaluate(async ([slices, type]) => {
    const bytes = new Blob(slices.map((s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))));
    const d = new (window as unknown as { ImageDecoder: new (o: { data: ReadableStream; type: string }) => { tracks: { ready: Promise<void>; selectedTrack: { frameCount: number; repetitionCount: number } | null }; decode(o: { frameIndex: number }): Promise<{ image: VideoFrame }>; close(): void } }).ImageDecoder({ data: bytes.stream(), type });
    await d.tracks.ready;
    const track = d.tracks.selectedTrack!;
    let durationUs = 0;
    const each: number[] = [];
    let width = 0;
    let height = 0;
    for (let i = 0; i < track.frameCount; i++) {
      const { image } = await d.decode({ frameIndex: i });
      durationUs += image.duration ?? 0;
      each.push(image.duration ?? 0);
      width = image.displayWidth;
      height = image.displayHeight;
      image.close();
    }
    const out = { each, frames: track.frameCount, durationUs, width, height, repetition: Number.isFinite(track.repetitionCount) ? track.repetitionCount : null };
    d.close();
    return out;
  }, [slices, type] as const) as Promise<Decoded>;

const toFile = (slices: string[], name: string): string => {
  const dir = mkdtempSync(join(tmpdir(), "overcut-fmt-"));
  const p = join(dir, name);
  writeFileSync(p, Buffer.concat(slices.map((s) => Buffer.from(s, "base64"))));
  return p;
};
/** ffprobe is a second, independent decoder where it is installed (as in export.spec.ts; the CI runner has none): the browser's decoder always checks. */
const HAS_FFPROBE = (() => { try { execFileSync("ffprobe", ["-version"], { stdio: "ignore" }); return true; } catch { return false; } })();
const ffprobeFrames = (file: string): { frames: number; width: number; height: number; duration: number } => {
  const j = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-count_frames", "-select_streams", "v:0", "-show_entries", "stream=nb_read_frames,width,height:format=duration", "-of", "json", file]).toString()) as { streams: { nb_read_frames: string; width: number; height: number }[]; format: { duration?: string } };
  const s = j.streams[0]!;
  return { frames: Number(s.nb_read_frames), width: s.width, height: s.height, duration: Number(j.format.duration ?? 0) };
};

// 2 s from 1 s at 15 fps = 30 frames, 480x270 (the 16:9 test pattern scaled down).
const RANGE = { frameRate: { num: 15, den: 1 }, range: { startFrame: 15, endFrame: 45 }, width: 480, height: 270 };

test.describe("image formats, engine level", () => {
  test.skip(({ viewport }) => (viewport?.width ?? 0) < 720, "engine-level checks once, on the desktop project");

  for (const [kind, type, ext] of [["gif", "image/gif", "gif"], ["webp", "image/webp", "webp"], ["apng", "image/apng", "png"]] as const) {
    test(`${kind}: a 2 s range decodes back to 30 frames and 2 s, looping forever`, async ({ page }) => {
      test.setTimeout(120_000);
      await harness(page);
      const r = await run(page, { ...RANGE, image: { kind } });
      expect(r.ok, r.message).toBe(true);
      expect(r.mime).toBe(type);
      expect(r.stats!.frames).toBe(30);
      expect(r.leftoverFiles).toBe(0); // the harness removes the finished file after reading it
      const d = await decode(page, r.slices!, type === "image/apng" ? "image/png" : type);
      expect(d.frames).toBe(30);
      expect([d.width, d.height]).toEqual([480, 270]);
      // The files carry exact totals (GIF centiseconds and WebP milliseconds carried forward, APNG the exact 1/15 s); Chromium's decoder truncates
      // each APNG delay to whole ms, so up to 1 ms per frame is the decoder's (ffprobe checks the exact length below).
      expect(Math.abs(d.durationUs - 2_000_000), JSON.stringify(d.each)).toBeLessThanOrEqual(kind === "apng" ? 30_000 : 0);
      expect(d.repetition === null || d.repetition === Infinity || d.repetition === 0 || d.repetition === -1).toBe(true);
      if (kind !== "webp" && HAS_FFPROBE) {
        // ffmpeg's own demuxers agree (its WebP decoder does not read animations, so WebP is checked by the browser only).
        const f = ffprobeFrames(toFile(r.slices!, `out.${ext === "png" ? "apng" : ext}`));
        expect(f.frames).toBe(30);
        expect([f.width, f.height]).toEqual([480, 270]);
        if (f.duration > 0) expect(Math.abs(f.duration - 2)).toBeLessThanOrEqual(0.001); // ffprobe reports no total for APNG
      }
      console.log(`[formats] ${kind} 480x270 30 frames: ${r.fileBytes} bytes, ${Math.round(r.stats!.encodeMs)} ms`);
    });
  }

  test("still frame (PNG, JPEG, WebP) and a PNG image sequence", async ({ page }) => {
    test.setTimeout(120_000);
    await harness(page);
    for (const [format, type, magic] of [["png", "image/png", [0x89, 0x50]], ["jpeg", "image/jpeg", [0xff, 0xd8]], ["webp", "image/webp", [0x52, 0x49]]] as const) {
      const r = await run(page, { image: { kind: "still", format }, range: { startFrame: 31, endFrame: 32 } });
      expect(r.ok, r.message).toBe(true);
      expect(r.mime).toBe(type);
      expect(r.stats!.frames).toBe(1);
      const head = Buffer.from(r.slices![0]!, "base64");
      expect([head[0], head[1]]).toEqual(magic);
      const d = await decode(page, r.slices!, type);
      expect([d.frames, d.width, d.height]).toEqual([1, 1280, 720]);
    }
    if (HAS_FFPROBE) {
      const png = await run(page, { image: { kind: "still", format: "png" }, range: { startFrame: 31, endFrame: 32 } });
      const f = ffprobeFrames(toFile(png.slices!, "still.png"));
      expect([f.frames, f.width, f.height]).toEqual([1, 1280, 720]);
    }

    const seq = await run(page, { image: { kind: "sequence", format: "png" }, frameRate: { num: 10, den: 1 }, range: { startFrame: 10, endFrame: 15 }, width: 320, height: 180 });
    expect(seq.ok, seq.message).toBe(true);
    expect(seq.mime).toBe("application/zip");
    const zip = Buffer.concat(seq.slices!.map((s) => Buffer.from(s, "base64")));
    const names: string[] = [];
    for (let at = 0; zip.readUInt32LE(at) === 0x04034b50;) {
      const size = zip.readUInt32LE(at + 18);
      const n = zip.readUInt16LE(at + 26);
      names.push(zip.subarray(at + 30, at + 30 + n).toString());
      const body = zip.subarray(at + 30 + n, at + 30 + n + size);
      expect([body[0], body[1], body[2], body[3]]).toEqual([0x89, 0x50, 0x4e, 0x47]);
      at += 30 + n + size;
    }
    expect(names).toEqual(["frame_00001.png", "frame_00002.png", "frame_00003.png", "frame_00004.png", "frame_00005.png"]);
  });

  test("a GIF above 50 fps is refused before any file exists", async ({ page }) => {
    await harness(page);
    const r = await run(page, { image: { kind: "gif" }, frameRate: { num: 60, den: 1 }, range: { startFrame: 0, endFrame: 10 } });
    expect(r.ok).toBe(false);
    expect(r.code).toBe("invalid_settings");
    expect(r.leftoverFiles).toBe(0);
  });

  test("measured: 2 s of 1080p as GIF, WebP and APNG", async ({ page }) => {
    test.setTimeout(240_000);
    await harness(page);
    for (const kind of ["gif", "webp", "apng"]) {
      const r = await page.evaluate((s) => (window as unknown as { __exportHarness: { run(r: unknown, keep: boolean): Promise<Outcome> } }).__exportHarness.run({ seconds: 2, width: 1920, height: 1080, settings: s }, false), { image: { kind }, frameRate: { num: 15, den: 1 } });
      expect(r.ok, r.message).toBe(true);
      expect(r.stats!.frames).toBe(30);
      console.log(`[formats] measured ${kind} 1920x1080 15 fps 2 s (30 frames): ${r.fileBytes} bytes, ${Math.round(r.stats!.encodeMs)} ms`);
    }
  });
});

/**
 * M3 W1-03: every picture format draws titles like the video exporters do. A title on a solid magenta box (a colour the test pattern never has)
 * over the pattern, a 2 s range exported as each format; one decoded frame of each (the ZIP's first picture for a sequence) must show the box.
 * Desktop: a 16:9 sequence; phone: a 9:16 one (the title wraps and sits on a portrait canvas).
 */
test.describe("image formats draw titles", () => {
  const TITLE = { text: "OverCut שלום", size: 0.1, colour: [255, 255, 255], align: "center", wrap: 0.9, background: { colour: [255, 0, 255], opacity: 1, padding: 0.4 } };
  type Run = { ok: boolean; message?: string; mime?: string; slices?: string[] };
  const exportWith = (page: Page, portrait: boolean, image: Record<string, unknown>, title: boolean) =>
    page.evaluate(([portrait, image, title, TITLE]) => {
      const [w, h] = portrait ? [720, 1280] : [1280, 720];
      const out = portrait ? { width: 270, height: 480 } : { width: 480, height: 270 };
      const settings = { frameRate: { num: 15, den: 1 }, range: { startFrame: 15, endFrame: 45 }, ...out, image };
      return (window as unknown as { __exportHarness: { run(r: unknown, keep: boolean): Promise<Run> } }).__exportHarness.run({ seconds: 4, width: w, height: h, settings, ...(title ? { title: TITLE } : {}) }, true);
    }, [portrait, image, title, TITLE] as const);
  /** Share of the frame's pixels that are the title box's magenta (lossy formats and GIF's palette leave it close, not exact). */
  const magenta = (page: Page, slices: string[], type: string, frameIndex: number) =>
    page.evaluate(async ([slices, type, frameIndex]) => {
      const bytes = new Blob(slices.map((s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))));
      const d = new (window as unknown as { ImageDecoder: new (o: { data: ReadableStream; type: string }) => { tracks: { ready: Promise<void> }; decode(o: { frameIndex: number }): Promise<{ image: VideoFrame }>; close(): void } }).ImageDecoder({ data: bytes.stream(), type });
      await d.tracks.ready;
      const { image } = await d.decode({ frameIndex });
      const c = new OffscreenCanvas(image.displayWidth, image.displayHeight);
      const g = c.getContext("2d")!;
      g.drawImage(image, 0, 0);
      image.close();
      d.close();
      const px = g.getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 0; i < px.length; i += 4) if (px[i]! > 180 && px[i + 1]! < 80 && px[i + 2]! > 180) n++;
      return n / (c.width * c.height);
    }, [slices, type, frameIndex] as const);
  /** The first file of a stored (uncompressed) ZIP, as one base64 slice. */
  const firstInZip = (slices: string[]): string => {
    const zip = Buffer.concat(slices.map((s) => Buffer.from(s, "base64")));
    expect(zip.readUInt32LE(0)).toBe(0x04034b50);
    const size = zip.readUInt32LE(18);
    const n = zip.readUInt16LE(26);
    return zip.subarray(30 + n, 30 + n + size).toString("base64");
  };

  test("GIF, WebP, APNG, stills and image sequences show the title", async ({ page }, info) => {
    test.setTimeout(240_000);
    const portrait = info.project.name === "phone";
    await harness(page);
    // Control: without the title no pixel is the box's magenta, so the check below sees the title and nothing else.
    const plain = await exportWith(page, portrait, { kind: "gif" }, false);
    expect(plain.ok, plain.message).toBe(true);
    expect(await magenta(page, plain.slices!, "image/gif", 3)).toBe(0);
    const formats: [Record<string, unknown>, string][] = [
      [{ kind: "gif" }, "image/gif"],
      [{ kind: "webp" }, "image/webp"],
      [{ kind: "apng" }, "image/png"],
      [{ kind: "still", format: "png" }, "image/png"],
      [{ kind: "still", format: "jpeg" }, "image/jpeg"],
      [{ kind: "still", format: "webp" }, "image/webp"],
      [{ kind: "sequence", format: "png" }, "image/png"],
      [{ kind: "sequence", format: "jpeg" }, "image/jpeg"],
    ];
    const seen: Record<string, number> = {};
    for (const [image, type] of formats) {
      const r = await exportWith(page, portrait, image, true);
      const name = `${image.kind}${image.format ? `-${image.format}` : ""}`;
      expect(r.ok, `${name}: ${r.message}`).toBe(true);
      const animated = image.kind === "gif" || image.kind === "webp" || image.kind === "apng";
      const share = image.kind === "sequence" ? await magenta(page, [firstInZip(r.slices!)], type, 0) : await magenta(page, r.slices!, type, animated ? 3 : 0);
      seen[name] = Math.round(share * 1000) / 1000;
      expect(share, `${name}: the title's box is in the picture`).toBeGreaterThan(0.02);
    }
    console.log(`[formats] title share of the frame (${info.project.name}):`, JSON.stringify(seen));
  });
});

const TICKS = 705_600_000;
const SHOTS = process.env.FORMAT_SHOTS; // a folder: screenshots of the format picker and the size warning (1440x900 and 390x844)
type Hooks = { __overcut: { engine: { editing: { project(): Promise<unknown> } } }; __overcutStore: { apply(o: unknown[]): Promise<unknown> } };

/** The 1 s fixture, repeated `copies` times on V1 (one second each), on a `width` x `height` canvas at 30 fps. */
async function ready(page: Page, copies: number, width = 640, height = 360) {
  await page.addInitScript(() => {
    delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker;
    try { localStorage.removeItem("overcut.export.image"); localStorage.removeItem("overcut.export.kind"); } catch { /* fresh profile */ }
  });
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.getByTestId("media-input").setInputFiles(resolve(FIX, "vp9_opus.webm"));
  await expect(page.locator("#tl-summary")).toContainText("1 clip", { timeout: 30_000 });
  await page.evaluate(async ({ TICKS, copies, width, height }) => {
    const w = window as unknown as Hooks;
    type P = { media: { id: string }[]; sequences: { id: string; tracks: { id: string; kind: string; clips: { id: string }[] }[] }[] };
    const p = (await w.__overcut.engine.editing.project()) as P;
    const seq = p.sequences[0]!;
    const v1 = seq.tracks.find((t) => t.kind === "video")!;
    const ops: unknown[] = [{ op: "set_canvas", sequence: seq.id, frame_rate: { num: 30, den: 1 }, resolution: { width, height }, size_fixed: true, rate_fixed: true }];
    // The fixture is 1.008 s: trim the first clip to exactly 1 s so the edit is a whole number of seconds.
    for (const t of seq.tracks) for (const c of t.clips) ops.push({ op: "trim_out", clip: c.id, end: TICKS });
    for (let k = 1; k < copies; k++) ops.push({ op: "insert_clip", track: v1.id, clip: { id: (0xa000 + k).toString(16).padStart(32, "0"), media: p.media[0]!.id, start: k * TICKS, source_in: 0, duration: TICKS } });
    await w.__overcutStore.apply(ops);
  }, { TICKS, copies, width, height });
  await expect(page.locator("#tl-summary")).toContainText(copies === 1 ? "1 clip" : `${copies} clips`);
}

const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function shoot(page: Page, phone: boolean, name: string) {
  if (!SHOTS) return;
  await page.getByTestId("export-dialog").screenshot({ path: join(SHOTS, `${name}-${phone ? "phone" : "desktop"}.png`) });
}

/** Picks a picture format with the chips (W3-5): the kind first, then the format within it. */
async function pickImage(page: Page, id: string) {
  const kind = id.startsWith("still-") ? "still" : id.startsWith("seq-") ? "sequence" : "animated";
  await page.getByTestId(`export-image-type-${kind}`).click();
  await page.getByTestId(`export-image-format-${id}`).click();
  await expect(page.getByTestId("export-image-format")).toHaveAttribute("data-value", id);
}

test("the dialog exports a 2 s edit as GIF, WebP, APNG and a still frame through the queue", async ({ page }, info) => {
  test.setTimeout(300_000);
  const phone = info.project.name === "phone";
  if (SHOTS) await page.setViewportSize(phone ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await ready(page, 2);
  await page.getByTestId("export-open").click();
  const dialog = page.getByTestId("export-dialog");
  await expect(dialog).toBeVisible();
  await page.getByTestId("export-kind-image").click();
  await expect(page.getByTestId("export-kind-image")).toHaveAttribute("aria-checked", "true");
  for (const b of await page.getByTestId("export-kind").getByRole("radio").all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  // W3-5: chips, not native selects: every kind and format is a visible, 44 px choice.
  await expect(page.getByTestId("export-image").locator("select")).toHaveCount(0);
  await expect(page.getByTestId("export-image-type").getByRole("radio")).toHaveText(["Animated", "Still frame", "Sequence (ZIP)"]);
  await expect(page.getByTestId("export-image-format").getByRole("radio")).toHaveText(["GIF", "WebP", "APNG"]);
  for (const b of await page.getByTestId("export-image").getByRole("radio").all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await pickImage(page, "seq-png");
  await expect(page.getByTestId("export-image-format").getByRole("radio")).toHaveText(["PNG", "JPEG"]);
  expect(await noOverflow(page)).toBeLessThanOrEqual(0);
  await shoot(page, phone, "format-picker");

  const done: string[] = [];
  for (const [id, mime] of [["gif", "image/gif"], ["webp", "image/webp"], ["apng", "image/apng"], ["still-png", "image/png"]] as const) {
    if (done.length) {
      await page.getByTestId("export-again").click(); // back to the settings from the done view
      await expect(page.getByTestId("export-image-format")).toBeVisible();
    }
    await pickImage(page, id);
    await expect(page.getByTestId("export-image-estimate")).toContainText(/About .*\s(KB|MB|bytes)/);
    let frames = 1;
    let fps = 30;
    if (id !== "still-png") {
      await page.getByTestId("export-image-range-all").click();
      fps = Number(await page.getByTestId("export-image-fps").getAttribute("data-value"));
      await expect(page.getByTestId("export-image-what")).toContainText(`0:00 to 0:02 · ${2 * fps} frames`);
      frames = 2 * fps;
    }
    await page.getByTestId("export-go").click();
    await expect(dialog).toHaveAttribute("data-phase", "done", { timeout: 120_000 });
    await expect(dialog.locator("dd").filter({ hasText: /^(GIF|WebP|APNG|PNG)$/ })).toHaveCount(1);
    // The file the person gets decodes back to the frames and the length the dialog promised.
    const download = page.waitForEvent("download");
    await page.getByTestId("export-save").click();
    const d = await decode(page, [readFileSync((await (await download).path())!).toString("base64")], mime === "image/apng" ? "image/png" : mime);
    expect(d.frames).toBe(frames);
    if (frames > 1) expect(Math.abs(d.durationUs - 2_000_000), `${id}: ${JSON.stringify(d.each)}`).toBeLessThanOrEqual(id === "apng" ? frames * 1000 : 0); // see the engine-level test
    done.push(id);
  }
  expect(errors).toEqual([]);
});

test("a long GIF warns before export, with its size, and the picker fits the screen", async ({ page }, info) => {
  test.setTimeout(120_000);
  const phone = info.project.name === "phone";
  if (SHOTS) await page.setViewportSize(phone ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  await ready(page, 40, 1920, 1080);
  await page.getByTestId("export-open").click();
  await page.getByTestId("export-kind-image").click();
  await pickImage(page, "gif");
  await page.getByTestId("export-image-range-2").click();
  await expect(page.getByTestId("export-image-warning")).toHaveCount(0);
  await expect(page.getByTestId("export-go")).toHaveText("Export");
  await page.getByTestId("export-image-range-all").click();
  await page.getByTestId("export-image-size-1920").click();
  // Long, always (40 s); big depends on the measured sample of this picture (W3-4), so it is not asserted here (unit-tested).
  await expect(page.getByTestId("export-image-warning").filter({ hasText: /^Long animation\./ })).toHaveCount(1);
  await expect(page.getByTestId("export-go")).toHaveText("Export anyway");
  expect(await noOverflow(page)).toBeLessThanOrEqual(0);
  await page.getByTestId("export-image-warning").last().scrollIntoViewIfNeeded();
  await shoot(page, phone, "size-warning");

  // Picture exports share the video queue (#286): a long PNG sequence runs, a 2 s GIF queued behind it is in the panel, and runs once the
  // sequence is cancelled.
  await pickImage(page, "seq-png");
  await page.getByTestId("export-go").click();
  const dialog = page.getByTestId("export-dialog");
  await expect(dialog).toHaveAttribute("data-phase", "running", { timeout: 30_000 });
  await page.getByTestId("export-another").click();
  await pickImage(page, "gif");
  await page.getByTestId("export-image-range-2").click();
  await page.getByTestId("export-image-size-320").click();
  await page.getByTestId("export-go").click();
  await expect(page.getByTestId("export-toast")).toHaveText("Added to the export queue (2nd)");
  await page.getByTestId("export-chip").click();
  await expect(page.locator('[data-testid="export-q-row"][data-state="queued"]')).toHaveCount(1);
  await page.getByTestId("export-cancel").click();
  await expect(dialog).toHaveAttribute("data-phase", "done", { timeout: 60_000 });
  await expect(dialog.locator("dd").filter({ hasText: /^GIF$/ })).toHaveCount(1);
});

test("W3-5: with an in/out range set, picture exports default to it (else 5 s from the playhead)", async ({ page }) => {
  await ready(page, 12);
  await page.getByTestId("export-open").click();
  await page.getByTestId("export-kind-image").click();
  await pickImage(page, "gif");
  await expect(page.getByTestId("export-image-range")).toHaveAttribute("data-value", "5");
  await expect(page.getByTestId("export-image-range-range")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.evaluate(async (TICKS) => {
    const w = window as unknown as Hooks;
    const p = (await w.__overcut.engine.editing.project()) as { sequences: { id: string }[] };
    await w.__overcutStore.apply([{ op: "set_range", sequence: p.sequences[0]!.id, range: { start: 3 * TICKS, end: 7 * TICKS } }]);
  }, TICKS);
  await page.getByTestId("export-open").click();
  await page.getByTestId("export-kind-image").click();
  await expect(page.getByTestId("export-image-range")).toHaveAttribute("data-value", "range");
  await expect(page.getByTestId("export-image-range-range")).toHaveText("In/out 0:03–0:07");
  await expect(page.getByTestId("export-image-what")).toContainText("0:03 to 0:07 · 60 frames"); // 4 s at the GIF's 15 fps
});
