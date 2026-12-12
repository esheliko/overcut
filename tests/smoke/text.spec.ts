import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { reveal } from "./phone-tools"; // M5 B0-17: a phone sheet shows one part of a long tool at a time

/**
 * M3 T1-03/T1-04 (`docs/features/text.md`): the Text tool. Tap Text, add a title, type "Hello שלום", change its colour and size; the preview shows
 * it, the export has the same picture (decoded again and compared at one frame), and the preview's compositor and the exporter's draw the same
 * pixels (golden parity, the render crate's tolerance of 3/255). Desktop and phone.
 */
const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4"); // 160x120, 30 fps, 1 s
const TICKS = 705_600_000;
const FRAME = 15;
/** `TEXT_SHOTS=<dir>` also saves a screenshot of the editor with the title (1440 x 900 on desktop, 390 x 844 on the phone) for the PR. */
const SHOTS = process.env.TEXT_SHOTS;

type Px = { width: number; height: number; data: number[] };
type Hook = {
  player: { seek(f: number): void; frame: number };
  stats(): Promise<{ scrubMs: number[] }>;
  shot(): Promise<{ width: number; height: number; data: Uint8ClampedArray }>;
  parity(f: number): Promise<{ error?: string; layers: number; texts: number; lit: boolean; previewVsReadback: number; previewVsCanvasCapture: number }>;
};

/** Pixels that are clearly the title's red (the clip under it is a grey test pattern with a few colours: none this red). */
const redCount = (d: ArrayLike<number>): number => {
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i]! > 180 && d[i + 1]! < 70 && d[i + 2]! < 70) n++;
  return n;
};

async function open(page: Page): Promise<void> {
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  // A 640 x 360 canvas so the title is big enough to look at (the clip is fitted inside).
  await page.evaluate(async () => {
    const { session } = (window as unknown as { __overcut: { session: { editing: { project(): Promise<{ sequences: { id: string }[] }> } } } }).__overcut;
    const store = (window as unknown as { __overcutStore: { apply(o: unknown[]): Promise<unknown> } }).__overcutStore;
    const seq = (await session.editing.project()).sequences[0]!;
    await store.apply([{ op: "set_canvas", sequence: seq.id, frame_rate: { num: 30, den: 1 }, resolution: { width: 640, height: 360 }, size_fixed: true, rate_fixed: false }]);
  });
}

async function shotAt(page: Page, f: number): Promise<Px> {
  return page.evaluate(async (f) => {
    const h = (window as unknown as { __overcutPreview: Hook }).__overcutPreview;
    const n = (await h.stats()).scrubMs.length;
    h.player.seek(f);
    const until = performance.now() + 15_000;
    while ((await h.stats()).scrubMs.length <= n && performance.now() < until) await new Promise((r) => setTimeout(r, 25));
    const s = await h.shot();
    return { width: s.width, height: s.height, data: Array.from(s.data) };
  }, f);
}

test("text tool: add a title, type Hebrew, recolour and resize it; preview and export show the same title", async ({ page }, info) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const phone = info.project.name === "phone";
  if (SHOTS && !phone) await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);

  // Tap Text (the rail on desktop, the bottom strip on a phone), then Add text.
  if (phone) await page.getByTestId("strip-text").click();
  else await page.getByRole("navigation", { name: /tools/i }).getByRole("button", { name: "Text" }).click();
  await page.getByTestId("text-add").click();
  await expect(page.locator("#tl-summary")).toContainText("2 clips");
  const words = page.getByTestId("text-words");
  await expect(words).toBeVisible();
  await words.fill("Hello שלום");
  await reveal(page.getByTestId("text-colour")); // M5 B0-17: open its part of the phone sheet
  await page.getByTestId("text-colour").fill("#ff0000");
  // CI-04: typing "1" then "20" key by key applies nothing until the field commits, so no 1% title flashes.
  const sizeOf = () => page.evaluate(async () => {
    const { session } = (window as unknown as { __overcut: { session: { editing: { project(): Promise<{ sequences: { tracks: { kind: string; clips: { text?: { size?: number } }[] }[] }[] }> } } } }).__overcut;
    return (await session.editing.project()).sequences[0]!.tracks.find((t) => t.kind === "text")?.clips[0]?.text?.size;
  });
  const sizeField = page.getByTestId("text-size");
  const was = await sizeOf();
  await sizeField.click();
  await sizeField.press("ControlOrMeta+a");
  await sizeField.pressSequentially("1");
  await page.waitForTimeout(300);
  expect(await sizeOf()).toBe(was);
  await sizeField.pressSequentially("2");
  await sizeField.press("Enter");
  await expect.poll(sizeOf).toBeCloseTo(0.12, 5);
  await sizeField.press("ControlOrMeta+a");
  await sizeField.pressSequentially("20");
  await sizeField.blur();

  // The document holds the title on a text track with what was typed.
  await expect.poll(() => page.evaluate(async () => {
    const { session } = (window as unknown as { __overcut: { session: { editing: { project(): Promise<{ sequences: { tracks: { kind: string; clips: { text?: { text: string; colour?: number[]; size?: number } }[] }[] }[] }> } } } }).__overcut;
    const tr = (await session.editing.project()).sequences[0]!.tracks.find((t) => t.kind === "text");
    const c = tr?.clips[0]?.text;
    return c ? `${c.text}|${c.colour?.join(",")}|${c.size}` : "";
  }), { timeout: 10_000 }).toBe("Hello שלום|255,0,0|0.2");

  // The preview draws it (fonts load on demand: poll until the red title is there).
  let shot: Px = { width: 0, height: 0, data: [] };
  await expect.poll(async () => { shot = await shotAt(page, FRAME); return redCount(shot.data); }, { timeout: 20_000 }).toBeGreaterThan(200);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/text-${info.project.name}.png` });

  // Golden parity: the preview's compositor and the exporter's draw the same pixels for the frame with the title.
  if (!phone) {
    const r = await page.evaluate((f) => (window as unknown as { __overcutPreview: Hook }).__overcutPreview.parity(f), FRAME);
    console.log("text parity:", JSON.stringify(r));
    expect(r.error).toBeUndefined();
    expect(r.texts).toBe(1);
    expect(r.layers).toBe(2);
    expect(r.previewVsReadback).toBeLessThanOrEqual(3);
    expect(r.previewVsCanvasCapture).toBeLessThanOrEqual(3);
  }

  // Export through the production pipeline, decode the file again, compare the frame with the preview's.
  const bytes = readFileSync(CLIP).toString("base64");
  const r = await page.evaluate(async ({ bytes, f, shot }) => {
    type Engine = {
      editing: { project(): Promise<{ media: { id: string; kind: string }[]; sequences: { id: string }[] }> };
      export: { start(s: unknown): Promise<{ result: Promise<{ file(): Promise<File>; remove(): Promise<void>; stats: { frames: number } }> }> };
      media: { open(b: Blob, o: unknown): Promise<{ info: { video?: { packets: number } }; videoFrame(i: number): Promise<{ kind: string; rgba: Uint8Array; width: number; height: number; release(): void }>; close(): Promise<void> }> };
    };
    const { engine } = (window as unknown as { __overcut: { engine: Engine } }).__overcut;
    const p = await engine.editing.project();
    const blob = new Blob([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], { type: "video/mp4" });
    const job = await engine.export.start({ sequence: p.sequences[0]!.id, sources: { [p.media.find((m) => m.kind === "video")!.id]: blob }, container: "webm", videoCodec: "vp9", videoBitrate: 20_000_000, hardware: "prefer-software", creationTime: 1_700_000_000_000 });
    const res = await job.result;
    const h = await engine.media.open(await res.file(), { gpu: false, audioRate: 48_000 });
    const fr = await h.videoFrame(f);
    const got = { width: fr.width, height: fr.height, rgba: Array.from(fr.rgba) };
    fr.release();
    await h.close();
    await res.remove();
    // Mean absolute difference on a 64 x 36 area-averaged copy of both (the canvas and the file have their own sizes; VP9 is lossy).
    const W = 64, H = 36;
    const small = (d: ArrayLike<number>, w: number, hh: number): Float64Array => {
      const out = new Float64Array(W * H * 3), cnt = new Float64Array(W * H);
      for (let y = 0; y < hh; y++) for (let x = 0; x < w; x++) {
        const o = Math.min(H - 1, Math.floor((y * H) / hh)) * W + Math.min(W - 1, Math.floor((x * W) / w));
        for (let c = 0; c < 3; c++) out[o * 3 + c] = out[o * 3 + c]! + d[(y * w + x) * 4 + c]!;
        cnt[o] = cnt[o]! + 1;
      }
      for (let o = 0; o < W * H; o++) for (let c = 0; c < 3; c++) out[o * 3 + c] = out[o * 3 + c]! / cnt[o]!;
      return out;
    };
    const a = small(shot.data, shot.width, shot.height), b = small(got.rgba, got.width, got.height);
    let s = 0;
    for (let i = 0; i < a.length; i++) s += Math.abs(a[i]! - b[i]!);
    let red = 0;
    for (let i = 0; i < got.rgba.length; i += 4) if (got.rgba[i]! > 180 && got.rgba[i + 1]! < 70 && got.rgba[i + 2]! < 70) red++;
    return { frames: res.stats.frames, size: [got.width, got.height], diff: s / a.length, red };
  }, { bytes, f: FRAME, shot });
  console.log(`text export (${info.project.name}):`, JSON.stringify(r));
  expect(r.size).toEqual([640, 360]);
  expect(r.frames).toBe(3 * 30); // the title (3 s) is longer than the 1 s clip: the export runs to its end
  expect(r.red, "the exported frame has the red title").toBeGreaterThan(200);
  // The phone's preview canvas is about half the export's width, so the title is rasterized at that size there (sharp on screen): a looser bound.
  expect(r.diff, "preview vs export at the title's frame").toBeLessThan(phone ? 8 : 4);
  expect(errors).toEqual([]);
  void TICKS;
});

/** `TEXT_BENCH=1`: the measured cost of titles in the render path (3 titles on a 1920 x 1080 sequence; frame times logged for the PR, not asserted; no per-frame upload, asserted). */
test("text cost: three titles at 1080p (measurement)", async ({ page }, info) => {
  test.skip(!process.env.TEXT_BENCH || info.project.name !== "desktop", "a measurement, run on demand");
  test.setTimeout(180_000);
  await open(page);
  const r = await page.evaluate(async () => {
    const { session } = (window as unknown as { __overcut: { session: { editing: { project(): Promise<{ sequences: { id: string; tracks: unknown[] }[] }> } } } }).__overcut;
    const store = (window as unknown as { __overcutStore: { apply(o: unknown[]): Promise<unknown> } }).__overcutStore;
    const seq = (await session.editing.project()).sequences[0]!;
    const id = (n: number) => n.toString(16).padStart(32, "0");
    const T = 705_600_000;
    const base = { font: "sans", size: 0.08, colour: [255, 255, 255], align: "center", line_spacing: 1.2, wrap: 0.9 };
    const styles = [
      { ...base, text: "Hello שלום" },
      { ...base, text: "مرحبا بالعالم 你好世界", stroke: { colour: [0, 0, 0], width: 0.08 }, shadow: { colour: [0, 0, 0], opacity: 0.5, offset_x: 0.04, offset_y: 0.06, blur: 0.08 } },
      { ...base, text: "A longer subtitle line that wraps onto a second line at this width", size: 0.05, background: { colour: [0, 0, 0], opacity: 0.6, padding: 0.3 } },
    ];
    const ops: unknown[] = [{ op: "set_canvas", sequence: seq.id, frame_rate: { num: 30, den: 1 }, resolution: { width: 1920, height: 1080 }, size_fixed: true, rate_fixed: false }];
    styles.forEach((text, i) => {
      ops.push({ op: "add_track", sequence: seq.id, index: seq.tracks.length + i, track: { id: id(0x9000 + i), kind: "text", name: `T${i + 1}`, muted: false, locked: false, clips: [] } });
      ops.push({ op: "insert_clip", track: id(0x9000 + i), clip: { id: id(0x9100 + i), media: "0".repeat(32), start: 0, source_in: 0, duration: T, text } });
      ops.push({ op: "set_clip_transform", clip: id(0x9100 + i), transform: { position_y: { value: -0.3 + 0.3 * i } } });
    });
    await store.apply(ops);
    const h = (window as unknown as { __overcutPreview: { parity(f: number): Promise<unknown> } }).__overcutPreview;
    await new Promise((res) => setTimeout(res, 1500));
    return h.parity(5);
  });
  console.log("text cost (1080p, 3 titles):", JSON.stringify(r));
  // W1-05: the cached bitmaps stay in their compositor slots; the timed frames upload nothing.
  expect((r as { bench: { uploadsWhileTimed: number } }).bench.uploadsWhileTimed, "title bitmaps are not uploaded per frame").toBe(0);
});

/** The first title's colour in the saved project. */
async function titleColour(page: Page): Promise<number[] | null> {
  return page.evaluate(async () => {
    type Doc = { sequences: { tracks: { clips: { text?: { colour?: number[] } }[] }[] }[] };
    const { session } = (window as unknown as { __overcut: { session: { editing: { project(): Promise<Doc> } } } }).__overcut;
    const p = await session.editing.project();
    for (const tr of p.sequences[0]!.tracks) for (const c of tr.clips) if (c.text) return c.text.colour ?? null;
    return null;
  });
}

test("text: Add text puts focus in the words; colour by hex field and swatches (W1A-2, W1A-3)", async ({ page }, info) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const phone = info.project.name === "phone";
  await page.setViewportSize(phone ? { width: 360, height: 640 } : { width: 1280, height: 800 });
  await open(page);
  if (phone) await page.getByTestId("strip-text").click();
  else await page.getByRole("navigation", { name: /tools/i }).getByRole("button", { name: "Text" }).click();
  await page.getByTestId("text-add").click();

  // Zero Tabs and no extra tap: the words field has focus with the placeholder selected, so typing replaces it.
  const words = page.getByTestId("text-words");
  await expect(words).toBeFocused({ timeout: 10_000 });
  await page.keyboard.type("Hi");
  await expect(words).toHaveValue("Hi");

  // A hex colour applies as typed; a bad one says so and changes nothing; a swatch is one tap.
  const hex = page.getByTestId("text-colour-hex");
  await reveal(hex); // M5 B0-17: open its part of the phone sheet
  await hex.fill("#ff0000");
  await expect.poll(() => titleColour(page), { timeout: 10_000 }).toEqual([255, 0, 0]);
  await hex.fill("#ff00zz");
  await hex.press("Enter");
  await expect(page.getByTestId("text-colour-error")).toBeVisible();
  await expect(hex).toHaveAttribute("aria-invalid", "true");
  expect(await titleColour(page)).toEqual([255, 0, 0]);
  await page.getByTestId("text-colour-swatch-yellow").click();
  await expect.poll(() => titleColour(page), { timeout: 10_000 }).toEqual([255, 212, 0]);
  await expect(page.getByTestId("text-colour-error")).toHaveCount(0);
  await expect(hex).toHaveValue("#ffd400");
  await expect(page.getByTestId("text-colour-swatch-yellow")).toHaveAttribute("aria-pressed", "true");
  for (const id of ["white", "yellow", "black", "red", "blue"]) {
    const b = (await page.getByTestId(`text-colour-swatch-${id}`).boundingBox())!;
    expect(Math.min(b.width, b.height), `${id} swatch is a 44 px target`).toBeGreaterThanOrEqual(44);
  }
  expect(await page.evaluate(() => document.scrollingElement!.scrollWidth <= innerWidth), "no horizontal page scroll").toBe(true);
  if (process.env.TEXT_SHOTS) await page.getByTestId("text-colour-field").evaluate((el) => el.scrollIntoView({ block: "start" }));
  if (process.env.TEXT_SHOTS) await page.screenshot({ path: `${process.env.TEXT_SHOTS}/text-colour-${phone ? "360x640" : "1280x800"}.png` });
  expect(errors).toEqual([]);
});

test("text: double-click a title on the picture edits its words, even with the video under it selected; typing never edits the timeline (sim8 M1)", async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await open(page);
  const strip = page.getByTestId("strip-text");
  if (await strip.isVisible()) await strip.click();
  else await page.getByRole("navigation", { name: /tools/i }).getByRole("button", { name: "Text" }).click();
  await page.getByTestId("text-add").click();
  await expect(page.locator("#tl-summary")).toContainText("2 clips");
  const state = () => page.evaluate(() => {
    const s = (window as unknown as { __overcutStore: { getState(): { selection: Set<string>; project: { sequences: { tracks: { kind: string; clips: { id: string; start: number; duration: number; text?: { text: string } }[] }[] }[] } } } }).__overcutStore.getState();
    const tracks = s.project.sequences[0]!.tracks;
    return { sel: [...s.selection], title: tracks.find((t) => t.kind === "text")!.clips[0]!, video: tracks.find((t) => t.kind === "video")!.clips[0]!, layout: JSON.stringify(tracks.map((t) => t.clips.map((c) => [c.start, c.duration]))) };
  });
  const before = await state();
  // The person picks the video clip (its frame now covers the whole picture), then double-clicks the title's words in the middle of the picture.
  await page.evaluate((id) => (window as unknown as { __overcutStore: { setSelection(s: Set<string>): void } }).__overcutStore.setSelection(new Set([id])), before.video.id);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const box = (await page.locator(".canvas").boundingBox())!;
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(async () => (await state()).sel.join()).toBe(before.title.id);
  await expect(page.getByTestId("text-words")).toBeFocused();
  await page.keyboard.type("Fresh bakes", { delay: 20 });
  await expect.poll(async () => (await state()).title.text?.text).toBe("Fresh bakes");
  // None of those letters reached the timeline (s = split, r = loop, l = play...): same clips, same places, no full screen.
  const after = await state();
  expect(after.layout).toBe(before.layout);
  expect(await page.evaluate(() => !!document.fullscreenElement)).toBe(false);
  await expect(page.locator(".stage")).not.toHaveAttribute("data-fs", /.+/);
  expect(errors).toEqual([]);
});
