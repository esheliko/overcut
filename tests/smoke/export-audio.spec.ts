import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { measure } from "../../packages/engine-client/src/audio-loudness";

/**
 * M3 T2-07 (AU-12): sound-only projects and "Sound only" exports. Every format this browser offers (WAV and FLAC always; Opus and AAC where the
 * encoder exists; never MP3, ADR 0004) is exported from a sound-only project and from a video project, decoded back by ffmpeg (an independent
 * decoder): length within one frame of the project, loudness within 1 LU of the target. The dialog: no video or picture choices for a sound-only
 * project, the sound-only preview, a download per format at desktop and phone sizes.
 */
const VIDEO = resolve("crates/media/tests/fixtures/h264_aac.mp4"); // 1 s, 30 fps, sine
const RATE = 48_000;
const SECONDS = 3;

/** A 3 s stereo WAV: a sine with a slow swell (-20 dBFS-ish), so loudness normalization has real work to do. */
function voiceMemo(): Buffer {
  const n = RATE * SECONDS;
  const b = Buffer.alloc(44 + n * 4);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 4, 4); b.write("WAVE", 8); b.write("fmt ", 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22); b.writeUInt32LE(RATE, 24); b.writeUInt32LE(RATE * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34);
  b.write("data", 36); b.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const v = 0.1 * (0.6 + 0.4 * Math.sin(2 * Math.PI * 0.5 * t)) * Math.sin(2 * Math.PI * 330 * t);
    b.writeInt16LE(Math.round(v * 32767), 44 + i * 4);
    b.writeInt16LE(Math.round(v * 0.8 * 32767), 46 + i * 4);
  }
  return b;
}
const MEMO = { name: "memo.wav", mimeType: "audio/wav", buffer: voiceMemo() };
const dir = mkdtempSync(join(tmpdir(), "overcut-audio-"));

/** ffprobe/ffmpeg are a second, independent decoder where installed (the CI runner has none, as in export-formats.spec.ts); the browser always decodes. */
const HAS_FFPROBE = (() => { try { execFileSync("ffprobe", ["-version"], { stdio: "ignore" }); return true; } catch { return false; } })();

/**
 * Decodes `path` with the browser (`decodeAudioData` at 48 kHz: WAV, FLAC, Ogg Opus, AAC) -> length and EBU R128 loudness; with ffmpeg too where
 * it exists (stream kinds, its own duration and loudness). `streams` is ["audio"] when only the browser could look (it decodes sound only).
 */
async function inspect(page: Page, path: string): Promise<{ duration: number; streams: string[]; lufs: number; ff?: { duration: number; lufs: number } }> {
  const got = await page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const buf = await new OfflineAudioContext(2, 1, 48_000).decodeAudioData(bytes.buffer);
    const l = buf.getChannelData(0);
    const r = buf.numberOfChannels > 1 ? buf.getChannelData(1) : l;
    return { frames: buf.length, rate: buf.sampleRate, l: Array.from(l), r: Array.from(r) };
  }, readFileSync(path).toString("base64"));
  const lufs = measure(Float32Array.from(got.l), Float32Array.from(got.r), got.rate).integrated;
  const out: { duration: number; streams: string[]; lufs: number; ff?: { duration: number; lufs: number } } = { duration: got.frames / got.rate, streams: ["audio"], lufs };
  if (HAS_FFPROBE) {
    const probe = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration:stream=codec_type", "-of", "json", path]).toString()) as { format: { duration: string }; streams: { codec_type: string }[] };
    const pcm = execFileSync("ffmpeg", ["-v", "error", "-i", path, "-f", "f32le", "-ac", "2", "-ar", String(RATE), "-"], { maxBuffer: 1 << 28 });
    const f = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.length / 4);
    const n = f.length / 2;
    const l = new Float32Array(n);
    const r = new Float32Array(n);
    for (let i = 0; i < n; i++) { l[i] = f[i * 2]!; r[i] = f[i * 2 + 1]!; }
    out.streams = probe.streams.map((s) => s.codec_type);
    out.ff = { duration: Number(probe.format.duration), lufs: measure(l, r, RATE).integrated };
  }
  return out;
}

async function openWith(page: Page, file: string | typeof MEMO): Promise<void> {
  await page.addInitScript(() => { delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker; }); // Save = a download, as in export-dialog.spec
  await page.goto("/?e2e=bare");
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await expect(page.getByTestId("preview-import")).toBeEnabled({ timeout: 20_000 });
  await page.getByTestId("preview-input").setInputFiles(file);
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
}

/** The formats this browser offers (what the dialog's probe asks). */
const offered = (page: Page): Promise<string[]> =>
  page.evaluate(async () => {
    const ok = async (codec: string) => { try { return (await AudioEncoder.isConfigSupported({ codec, sampleRate: 48_000, numberOfChannels: 2, bitrate: 128_000 })).supported === true; } catch { return false; } };
    return [...((await ok("mp4a.40.2")) ? ["aac"] : []), ...((await ok("opus")) ? ["opus"] : []), "wav", "flac"];
  });

/** Exports the open project as `format` through the engine API (loudness -14) and returns the file's bytes and the project's length in seconds. */
async function apiExport(page: Page, format: string, source: { bytes: string; type: string }): Promise<{ bytes: Buffer; name: string; seconds: number; fps: number }> {
  const out = await page.evaluate(async ({ format, source }) => {
    type Engine = { editing: { project(): Promise<unknown> }; export: { start(s: unknown): Promise<{ result: Promise<{ fileName: string; file(): Promise<File>; remove(): Promise<void> }> }> } };
    const { engine } = (window as unknown as { __overcut: { engine: Engine } }).__overcut;
    type P = { media: { id: string }[]; sequences: { id: string; frame_rate: { num: number; den: number }; tracks: { clips: { start: number; duration: number }[] }[] }[] };
    const p = (await engine.editing.project()) as P;
    const seq = p.sequences[0]!;
    const end = Math.max(...seq.tracks.flatMap((t) => t.clips.map((c) => c.start + c.duration)));
    const blob = new Blob([Uint8Array.from(atob(source.bytes), (c) => c.charCodeAt(0))], { type: source.type });
    const job = await engine.export.start({ sequence: seq.id, sources: { [p.media[0]!.id]: blob }, audioOnly: { format }, loudness: { target: -14 }, creationTime: 1_700_000_000_000 });
    const res = await job.result;
    const file = await res.file();
    const buf = new Uint8Array(await file.arrayBuffer());
    await res.remove();
    let s = "";
    for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return { b64: btoa(s), name: res.fileName, seconds: end / 705_600_000, fps: seq.frame_rate.num / seq.frame_rate.den };
  }, { format, source });
  return { bytes: Buffer.from(out.b64, "base64"), name: out.name, seconds: out.seconds, fps: out.fps };
}

for (const kind of ["sound-only", "video"] as const) {
  test(`engine: every offered audio format from a ${kind} project decodes back at the project's length and -14 LUFS +-1`, async ({ page }, info) => {
    test.skip(info.project.name !== "desktop", "the encode does not depend on the viewport");
    test.setTimeout(240_000);
    await openWith(page, kind === "video" ? VIDEO : MEMO);
    const source = kind === "video" ? { bytes: readFileSync(VIDEO).toString("base64"), type: "video/mp4" } : { bytes: MEMO.buffer.toString("base64"), type: "audio/wav" };
    const formats = await offered(page);
    expect(formats).not.toContain("mp3");
    for (const format of formats) {
      const t0 = Date.now();
      const r = await apiExport(page, format, source);
      const path = join(dir, `${kind}-${r.name}`);
      writeFileSync(path, r.bytes);
      const got = await inspect(page, path);
      console.log(`audio-only ${kind} ${format}: ${JSON.stringify({ ...got, expected: r.seconds, bytes: r.bytes.length, ms: Date.now() - t0 })}`);
      expect(r.name).toMatch({ wav: /\.wav$/, flac: /\.flac$/, opus: /\.opus$/, aac: /\.m4a$/ }[format]!);
      expect(got.streams).toEqual(["audio"]);
      expect(Math.abs(got.duration - r.seconds)).toBeLessThanOrEqual(1 / r.fps + 1e-3);
      expect(Math.abs(got.lufs - -14)).toBeLessThanOrEqual(1);
      if (got.ff) {
        expect(Math.abs(got.ff.duration - r.seconds)).toBeLessThanOrEqual(1 / r.fps + 1e-3);
        expect(Math.abs(got.ff.lufs - -14)).toBeLessThanOrEqual(1);
      }
    }
  });
}

test("dialog: a sound-only project shows the sound preview and only sound options; each format downloads", async ({ page }, info) => {
  test.setTimeout(240_000);
  await openWith(page, MEMO);
  await expect(page.getByTestId("preview-sound-only")).toBeVisible();
  await page.getByTestId("export-open").click();
  const dialog = page.getByTestId("export-dialog");
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId("export-audio")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("export-kind")).toHaveCount(0); // no video / picture choice
  await expect(page.getByTestId("export-adv")).toHaveCount(0);
  await expect(page.getByTestId("export-show-gap")).toHaveCount(0); // no "black gaps" warning for a podcast
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const chips = page.getByTestId("export-audio-format").getByRole("radio");
  const n = await chips.count();
  expect(n).toBeGreaterThanOrEqual(2);
  for (const r of await chips.all()) expect(Math.round((await r.boundingBox())!.height)).toBeGreaterThanOrEqual(44); // sub-pixel layout: 43.99998
  for (let i = 0; i < n; i++) {
    await chips.nth(i).click();
    const format = await page.getByTestId("export-audio-format").getAttribute("data-value");
    await page.getByTestId("export-go").click();
    await expect(page.getByTestId("export-done")).toBeVisible({ timeout: 60_000 });
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-save").click()]);
    const path = join(dir, `${info.project.name}-ui-${format}-${dl.suggestedFilename()}`);
    await dl.saveAs(path);
    expect(dl.suggestedFilename()).toMatch(/\.(wav|flac|opus|m4a)$/);
    const got = await inspect(page, path);
    expect(got.streams).toEqual(["audio"]);
    expect(Math.abs(got.duration - SECONDS)).toBeLessThanOrEqual(1 / 30 + 1e-3);
    await page.getByTestId("export-again").click();
    await expect(page.getByTestId("export-audio")).toBeVisible();
  }
});

test("dialog: a video project offers Sound only next to Video and pictures, and exports just the sound", async ({ page }, info) => {
  test.setTimeout(120_000);
  await openWith(page, VIDEO);
  await expect(page.getByTestId("preview-sound-only")).toHaveCount(0);
  await page.getByTestId("export-open").click();
  await expect(page.getByTestId("export-dialog")).toBeVisible();
  await page.getByTestId("export-kind-audio").click();
  await expect(page.getByTestId("export-audio")).toBeVisible({ timeout: 20_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByTestId("export-go").click();
  await expect(page.getByTestId("export-done")).toBeVisible({ timeout: 60_000 });
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-save").click()]);
  const path = join(dir, `${info.project.name}-video-${dl.suggestedFilename()}`);
  await dl.saveAs(path);
  const got = await inspect(page, path);
  expect(got.streams).toEqual(["audio"]);
  expect(Math.abs(got.duration - 1)).toBeLessThanOrEqual(1 / 30 + 1e-3);
});
