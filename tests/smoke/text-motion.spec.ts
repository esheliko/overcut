import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { reveal } from "./phone-tools"; // M5 B0-16: a phone sheet shows one part of a long tool at a time

/**
 * M3 T1-06 / T2-01 (`docs/features/subtitles.md`, `docs/features/text.md`): Karaoke on auto-caption cues (cues with word times) lights the
 * spoken word in the preview and in an exported frame, at two moments; an In animation chosen in the Text panel fades a title in, the same
 * in the preview and in the exported file. Desktop and phone. The clip's track is hidden so the text is measured on black.
 */
const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4"); // 160x120, 30 fps, 1 s
const S = 705_600_000;
/** `MOTION_SHOTS=<dir>` saves the pickers and a karaoke frame (the phone at 360 x 640, desktop 1280 x 800) for the PR. */
const SHOTS = process.env.MOTION_SHOTS;

type Px = { width: number; height: number; data: number[] };
type Doc = { media: { id: string; kind: string }[]; sequences: { id: string; tracks: { id: string; kind: string; subtitle_style?: { highlight?: number[]; balance?: boolean }; clips: { id: string; text?: { text: string; highlight?: number[]; words?: unknown[]; motion?: { in?: { preset: string; duration: number; by?: string } } } }[] }[] }[] };

/** Karaoke yellow (#ffd400) pixels with x in `[x0, x1)` (fractions of the width). */
const yellow = (p: Px, x0: number, x1: number): number => {
  let n = 0;
  for (let y = 0; y < p.height; y++) for (let x = Math.floor(x0 * p.width); x < Math.floor(x1 * p.width); x++) {
    const i = (y * p.width + x) * 4;
    if (p.data[i]! > 200 && p.data[i + 1]! > 160 && p.data[i + 2]! < 90) n++;
  }
  return n;
};
/** Brightness summed over the frame (the title's white, on black), per 640 x 360 pixels: the preview canvas takes the panel's size, which
 * differs on a phone and can change while Details opens. */
const light = (p: Px): number => {
  let n = 0;
  for (let i = 0; i < p.data.length; i += 4) n += p.data[i]! + p.data[i + 1]! + p.data[i + 2]!;
  return n / 765 / ((p.width * p.height) / (640 * 360));
};

async function open(page: Page, phone: boolean): Promise<void> {
  await page.setViewportSize(phone ? { width: 360, height: 640 } : { width: 1280, height: 800 });
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  // A 640 x 360 canvas; the clip's track hidden, so only the text is drawn (on black).
  await page.evaluate(async () => {
    const { session } = (window as unknown as { __overcut: { session: { editing: { project(): Promise<{ sequences: { id: string; tracks: { id: string }[] }[] }> } } } }).__overcut;
    const store = (window as unknown as { __overcutStore: { apply(o: unknown[]): Promise<unknown> } }).__overcutStore;
    const seq = (await session.editing.project()).sequences[0]!;
    await store.apply([
      { op: "set_canvas", sequence: seq.id, frame_rate: { num: 30, den: 1 }, resolution: { width: 640, height: 360 }, size_fixed: true, rate_fixed: false },
      ...seq.tracks.map((t) => ({ op: "set_track_props", track: t.id, hidden: true })),
    ]);
  });
}

async function doc(page: Page): Promise<Doc> {
  return page.evaluate(async () => {
    const { session } = (window as unknown as { __overcut: { session: { editing: { project(): Promise<unknown> } } } }).__overcut;
    return (await session.editing.project()) as Doc;
  });
}

async function shotAt(page: Page, f: number): Promise<Px> {
  return page.evaluate(async (f) => {
    const h = (window as unknown as { __overcutPreview: { player: { seek(f: number): void }; stats(): Promise<{ scrubMs: number[] }>; shot(): Promise<{ width: number; height: number; data: Uint8ClampedArray }> } }).__overcutPreview;
    const n = (await h.stats()).scrubMs.length;
    h.player.seek(f);
    const until = performance.now() + 15_000;
    while ((await h.stats()).scrubMs.length <= n && performance.now() < until) await new Promise((r) => setTimeout(r, 25));
    const s = await h.shot();
    return { width: s.width, height: s.height, data: Array.from(s.data) };
  }, f);
}

/** Exports the sequence (WebM, the production pipeline) and decodes frames `fs` of the file. */
async function exported(page: Page, fs: number[]): Promise<Px[]> {
  const bytes = readFileSync(CLIP).toString("base64");
  return page.evaluate(async ({ bytes, fs }) => {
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
    const out: { width: number; height: number; data: number[] }[] = [];
    for (const f of fs) {
      const fr = await h.videoFrame(f);
      out.push({ width: fr.width, height: fr.height, data: Array.from(fr.rgba) });
      fr.release();
    }
    await h.close();
    await res.remove();
    return out;
  }, { bytes, fs });
}

const SRT = "1\n00:00:00,000 --> 00:00:01,000\nHello world\n";

test("karaoke: one tap on auto-caption cues lights the spoken word in the preview and in the export", async ({ page }, info) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const phone = info.project.name === "phone";
  await open(page, phone);
  // A subtitle track whose cue carries word times, as auto captions write it (TextContent.words, #350): "Hello" 0-0.5 s, " world" 0.5-1 s.
  await page.getByTestId("media-input").setInputFiles({ name: "speech.srt", mimeType: "application/x-subrip", buffer: Buffer.from(SRT, "utf8") });
  await expect(page.getByTestId("text-words")).toHaveValue("Hello world");
  await page.evaluate(async (S) => {
    const { session } = (window as unknown as { __overcut: { session: { editing: { project(): Promise<Doc> } } } }).__overcut;
    const store = (window as unknown as { __overcutStore: { apply(o: unknown[]): Promise<unknown> } }).__overcutStore;
    const tr = (await session.editing.project()).sequences[0]!.tracks.find((t) => t.subtitle_style)!;
    const c = tr.clips[0]!;
    await store.apply([{ op: "set_clip_text", clip: c.id, text: { ...c.text, words: [{ text: "Hello", start: 0, end: S / 2 }, { text: " world", start: S / 2, end: S }] } }]);
  }, S);
  // Bigger words to measure (the track's size field: every cue of the track).
  await reveal(page.getByTestId("text-size")); // M5 B0-16: open its part of the phone sheet
  await page.getByTestId("text-size").fill("12");
  await page.getByTestId("text-size").blur();

  // One tap: Karaoke. The track (and its cue) get the yellow highlight and caption line breaks; the cue keeps its word times.
  const karaoke = page.getByTestId("caption-style-karaoke");
  await reveal(karaoke); // M5 B0-17: open its part of the phone sheet
  await karaoke.scrollIntoViewIfNeeded();
  await karaoke.click();
  await expect(karaoke).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => {
    const tr = (await doc(page)).sequences[0]!.tracks.find((t) => t.subtitle_style)!;
    const c = tr.clips[0]!.text!;
    return JSON.stringify([tr.subtitle_style!.highlight, tr.subtitle_style!.balance, c.highlight, c.words?.length]);
  }, { timeout: 10_000 }).toBe(JSON.stringify([[255, 212, 0], true, [255, 212, 0], 2]));
  await reveal(page.getByTestId("caption-highlight")); // M5 B0-17: open its part of the phone sheet
  await expect(page.getByTestId("caption-highlight")).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/caption-styles-${info.project.name}.png` });

  // Preview: at 0.2 s "Hello" (left of centre) is yellow, at 0.7 s " world" (right of centre) is.
  let a: Px = { width: 0, height: 0, data: [] };
  // The preview canvas has the panel's size (smaller on a phone): thresholds per 640 x 360.
  const k = (p: Px) => (p.width * p.height) / (640 * 360);
  await expect.poll(async () => { a = await shotAt(page, 6); return yellow(a, 0, 0.47) / k(a); }, { timeout: 20_000 }).toBeGreaterThan(200);
  expect(yellow(a, 0.53, 1) / k(a)).toBeLessThan(20);
  const b = await shotAt(page, 21);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/karaoke-frame-${info.project.name}.png` });
  console.log(`karaoke preview (${info.project.name}):`, JSON.stringify({ size: [a.width, a.height], early: [yellow(a, 0, 0.47), yellow(a, 0.53, 1)], late: [yellow(b, 0, 0.47), yellow(b, 0.53, 1)] }));
  expect(yellow(b, 0.53, 1) / k(b)).toBeGreaterThan(200);
  expect(yellow(b, 0, 0.47) / k(b)).toBeLessThan(20);

  // The exported file, decoded: the same word lit at each moment.
  const [ea, eb] = await exported(page, [6, 21]);
  const counts = { early: [yellow(ea!, 0, 0.47), yellow(ea!, 0.53, 1)], late: [yellow(eb!, 0, 0.47), yellow(eb!, 0.53, 1)] };
  console.log(`karaoke export (${info.project.name}):`, JSON.stringify(counts));
  expect(counts.early[0]).toBeGreaterThan(200);
  expect(counts.early[1]).toBeLessThan(20);
  expect(counts.late[1]).toBeGreaterThan(200);
  expect(counts.late[0]).toBeLessThan(20);
  expect(errors).toEqual([]);
});

test("text animation: choose Fade in, letter by letter, in the Text panel; preview and export fade the title in alike", async ({ page }, info) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const phone = info.project.name === "phone";
  await open(page, phone);
  if (phone) await page.getByTestId("strip-text").click();
  else await page.getByRole("navigation", { name: /tools/i }).getByRole("button", { name: "Text" }).click();
  await page.getByTestId("text-add").click();
  const words = page.getByTestId("text-words");
  await expect(words).toBeVisible();
  await words.fill("Hello");

  // In: Fade, letter by letter, over 1 s.
  const preset = page.getByTestId("text-motion-in-preset");
  await reveal(preset); // M5 B0-17: open its part of the phone sheet
  await preset.scrollIntoViewIfNeeded();
  await preset.selectOption("fade");
  await page.getByTestId("text-motion-in-by").selectOption("character");
  await page.getByTestId("text-motion-in-seconds").fill("1");
  await page.getByTestId("text-motion-in-seconds").blur();
  await expect.poll(async () => {
    const tr = (await doc(page)).sequences[0]!.tracks.find((t) => t.kind === "text")!;
    return JSON.stringify(tr.clips[0]!.text!.motion);
  }, { timeout: 10_000 }).toBe(JSON.stringify({ in: { preset: "fade", by: "character", duration: S } }));

  // Preview: nothing at the start, part of it halfway, all of it after the second.
  let full: Px = { width: 0, height: 0, data: [] };
  await expect.poll(async () => { full = await shotAt(page, 40); return light(full); }, { timeout: 20_000 }).toBeGreaterThan(300);
  const start = await shotAt(page, 0);
  const mid = await shotAt(page, 12);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/text-motion-${info.project.name}.png` });
  console.log(`motion preview (${info.project.name}):`, JSON.stringify({ start: light(start), mid: light(mid), full: light(full) }));
  expect(light(start)).toBeLessThan(light(full) * 0.02);
  expect(light(mid)).toBeGreaterThan(light(full) * 0.15);
  expect(light(mid)).toBeLessThan(light(full) * 0.85);

  // Export, decode the same frames: the same amount of title at each moment (mid-animation snapshot).
  const [e0, e12, e40] = await exported(page, [0, 12, 40]);
  const r = { start: light(e0!), mid: light(e12!), full: light(e40!) };
  console.log(`motion export (${info.project.name}):`, JSON.stringify(r));
  expect(r.start).toBeLessThan(r.full * 0.02);
  // The phone's preview is about half the export's width and rasterizes the title at that size (thin letters lose more to their soft
  // edges when half faded): a looser bound there; desktop compares at nearly the export's size.
  expect(Math.abs(r.mid / r.full - light(mid) / light(full))).toBeLessThan(phone ? 0.15 : 0.05);
  expect(errors).toEqual([]);
});

/** `MOTION_BENCH=1`: preview frame time (scrub, ms: evaluate + raster + composite) over the first second with a still title and a plain cue, then
 * with the title fading in letter by letter (a new raster per frame), with a whole-title fade (the cached bitmap moved as a layer) and with
 * karaoke on the cue. Logged for the PR, not asserted. */
test("text motion cost (measurement)", async ({ page }, info) => {
  test.skip(!process.env.MOTION_BENCH || info.project.name !== "desktop", "a measurement, run on demand");
  test.setTimeout(300_000);
  await open(page, false);
  const ids = await page.evaluate(async (S) => {
    const { session } = (window as unknown as { __overcut: { session: { editing: { project(): Promise<Doc> } } } }).__overcut;
    const store = (window as unknown as { __overcutStore: { apply(o: unknown[]): Promise<unknown> } }).__overcutStore;
    const seq = (await session.editing.project()).sequences[0]!;
    const id = (n: number) => n.toString(16).padStart(32, "f");
    const NONE = "0".repeat(32);
    const style = { text: "", size: 0.06, stroke: { colour: [0, 0, 0], width: 0.14 }, balance: true };
    await store.apply([
      // Over the picture, as in a real edit (the clip's track shown again), on a 1080p sequence.
      ...seq.tracks.map((t) => ({ op: "set_track_props", track: (t as unknown as { id: string }).id, hidden: false })),
      { op: "set_canvas", sequence: seq.id, frame_rate: { num: 30, den: 1 }, resolution: { width: 1920, height: 1080 }, size_fixed: true, rate_fixed: false },
      { op: "add_track", sequence: seq.id, index: seq.tracks.length, track: { id: id(1), kind: "text", name: "T1", muted: false, locked: false, clips: [
        { id: id(2), media: NONE, start: 0, source_in: 0, duration: 2 * S, speed: { num: 1, den: 1 }, text: { text: "Hello big world שלום", size: 0.1, stroke: { colour: [0, 0, 0], width: 0.08 } } } ] } },
      { op: "add_track", sequence: seq.id, index: seq.tracks.length + 1, track: { id: id(3), kind: "text", name: "S1", muted: false, locked: false, subtitle_style: style, clips: [
        { id: id(4), media: NONE, start: 0, source_in: 0, duration: 2 * S, speed: { num: 1, den: 1 }, transform: { position_y: { value: 0.36 } },
          text: { ...style, text: "one two three four five six", words: ["one", " two", " three", " four", " five", " six"].map((w, i) => ({ text: w, start: (i * S) / 6, end: ((i + 1) * S) / 6 })) } } ] } },
    ]);
    return { title: id(2), cue: id(4), track: id(3) };
  }, S);
  const run = async (label: string, title: unknown, cueStyle: unknown): Promise<string> => {
    await page.evaluate(async ({ ids, title, cueStyle }) => {
      const { session } = (window as unknown as { __overcut: { session: { editing: { project(): Promise<Doc> } } } }).__overcut;
      const store = (window as unknown as { __overcutStore: { apply(o: unknown[]): Promise<unknown> } }).__overcutStore;
      const p = await session.editing.project();
      const t = p.sequences[0]!.tracks.flatMap((x) => x.clips).find((c) => c.id === ids.title)!;
      await store.apply([{ op: "set_clip_text", clip: ids.title, text: { ...t.text, motion: title } }, { op: "set_subtitle_style", track: ids.track, style: cueStyle }]);
    }, { ids, title, cueStyle });
    // Warm up (fonts, first rasters), then time 60 frames of scrubbing.
    for (let f = 1; f < 60; f += 7) await shotAt(page, f);
    const ms = await page.evaluate(async () => {
      const h = (window as unknown as { __overcutPreview: { player: { seek(f: number): void }; stats(): Promise<{ scrubMs: number[] }> } }).__overcutPreview;
      const out: number[] = [];
      for (let rep = 0; rep < 2; rep++) for (let f = rep; f < 60; f += 2) {
        const n = (await h.stats()).scrubMs.length;
        h.player.seek(f);
        const until = performance.now() + 5_000;
        while ((await h.stats()).scrubMs.length <= n && performance.now() < until) await new Promise((r) => setTimeout(r, 5));
        const all = (await h.stats()).scrubMs;
        if (all.length > n) out.push(all.at(-1)!);
      }
      return out;
    });
    ms.sort((a, b) => a - b);
    if (!ms.length) return `${label}: no samples`;
    const mean = ms.reduce((a, b) => a + b, 0) / ms.length;
    return `${label}: n ${ms.length}, mean ${mean.toFixed(2)} ms, median ${ms[ms.length >> 1]!.toFixed(2)}, p90 ${ms[Math.floor(ms.length * 0.9)]!.toFixed(2)}`;
  };
  const style = { text: "", size: 0.06, stroke: { colour: [0, 0, 0], width: 0.14 }, balance: true };
  const lines = [
    await run("still title + plain cue", null, style),
    await run("whole-title fade in + plain cue", { in: { preset: "fade", duration: S } }, style),
    await run("letter-by-letter fade in + plain cue", { in: { preset: "fade", by: "character", duration: S } }, style),
    await run("still title + karaoke cue", null, { ...style, highlight: [255, 212, 0] }),
    await run("letter-by-letter fade in + word pop loop + karaoke cue", { in: { preset: "fade", by: "character", duration: S }, loop: { preset: "pop", by: "word", duration: S } }, { ...style, highlight: [255, 212, 0] }),
  ];
  console.log(`motion bench (${await page.evaluate(() => `${innerWidth}x${innerHeight}`)}):\n${lines.join("\n")}`);
});
