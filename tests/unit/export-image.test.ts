import assert from "node:assert/strict";
import test from "node:test";
import { createImageEnv, imageOutput, type ImageCodec } from "../../packages/engine-client/src/export/image-env";
import { estimateImageBytes, imageWarnings, IMAGE_LIMITS, probeImageFormats } from "../../packages/engine-client/src/export/image-formats";
import { runExport } from "../../packages/engine-client/src/export/pipeline";
import type { ExportStorage } from "../../packages/engine-client/src/export/storage";
import { ExportError, type ExportSettings, type ImageExportSettings } from "../../packages/engine-client/src/export/types";
import type { Project } from "../../packages/engine-client/src/model.generated";
import type { GpuRenderer } from "../../packages/engine-client/src/render";
import { buildImageSettings, imageDefaults, imageEstimate, imageFpsSteps, imageSpans, imageWidthSteps } from "../../apps/web/src/export/model";

// Node has no OffscreenCanvas: the env only constructs one for the renderer, which is faked here.
(globalThis as unknown as { OffscreenCanvas: unknown }).OffscreenCanvas ??= class { constructor(readonly width: number, readonly height: number) {} };

const hex = (n: number) => n.toString(16).padStart(32, "0");
const project: Project = {
  id: hex(1), name: "p", schema_version: 1, media: [],
  sequences: [{ id: hex(3), name: "main", frame_rate: { num: 30, den: 1 }, resolution: { width: 64, height: 36 }, sample_rate: 48000, tracks: [] }],
} as unknown as Project;

function fakeStorage() {
  const files = new Map<string, { writes: { at: number; data: Uint8Array }[]; closed: boolean; aborted: boolean }>();
  const storage: ExportStorage = {
    async create(name) {
      const f = { writes: [] as { at: number; data: Uint8Array }[], closed: false, aborted: false };
      files.set(name, f);
      return {
        path: `x/${name}`,
        writable: new WritableStream({ write: (c) => { f.writes.push({ at: c.position, data: c.data }); } }),
        close: async () => { f.closed = true; return f.writes.reduce((m, w) => Math.max(m, w.at + w.data.byteLength), 0); },
        abort: async () => { f.aborted = true; },
      };
    },
    open: async () => { throw new Error("unused"); },
    remove: async () => undefined,
  };
  return { storage, files };
}

const renderer = (): GpuRenderer => ({
  resize: () => undefined,
  dispose: () => undefined,
  readback: async (_l: unknown, _s: unknown, out: { width: number; height: number }) => new Uint8Array(out.width * out.height * 4).fill(7),
}) as unknown as GpuRenderer;

function fakeCodec(opts: { webp?: boolean } = {}) {
  const log = { created: [] as unknown[][], pushed: [] as number[], stills: [] as string[], pngs: 0, freed: 0 };
  const codec: ImageCodec = {
    create: (...a) => {
      log.created.push(a);
      let n = 0;
      return {
        push: (f) => { log.pushed.push(f.byteLength); n += 1; return new Uint8Array(n === 1 ? 10 : 3).fill(n); },
        finish: () => new Uint8Array([0xee]),
        patch_count: () => (a[0] === "webp" ? 1 : 0),
        patch_offset: () => 4,
        patch_bytes: () => new Uint8Array([1, 2, 3, 4]),
        free: () => { log.freed += 1; },
      };
    },
    encodePng: () => { log.pngs += 1; return new Uint8Array([0x89, 0x50]); },
    encodeStill: async (_r, _w, _h, type) => {
      if (type === "image/webp" && opts.webp === false) throw new ExportError("unsupported", "no WebP");
      log.stills.push(type);
      return new Uint8Array([1, 1, 1]);
    },
  };
  return { codec, log };
}

async function exportImage(image: ImageExportSettings, extra: Partial<ExportSettings> = {}, codecOpts: { webp?: boolean } = {}) {
  const { storage, files } = fakeStorage();
  const { codec, log } = fakeCodec(codecOpts);
  const settings = { sequence: hex(3), range: { startFrame: 15, endFrame: 45 }, frameRate: { num: 15, den: 1 }, ...extra, image };
  const env = await createImageEnv({ jobId: "j", project, settings, storage, evaluate: () => ({ layers: [], audio: [] }) as never, openRenderer: async () => renderer(), codec });
  const r = await runExport(env.env, new AbortController().signal, () => undefined);
  return { env, r, files, log };
}

test("image outputs: extension, MIME and which encoder makes them", () => {
  assert.deepEqual(imageOutput({ kind: "gif" }), { ext: "gif", mime: "image/gif", encoder: "gif", frameType: null });
  assert.deepEqual(imageOutput({ kind: "apng" }), { ext: "png", mime: "image/apng", encoder: "apng", frameType: null });
  assert.deepEqual(imageOutput({ kind: "webp" }), { ext: "webp", mime: "image/webp", encoder: "webp", frameType: "webp" });
  assert.deepEqual(imageOutput({ kind: "still" }), { ext: "png", mime: "image/png", encoder: "png", frameType: null });
  assert.deepEqual(imageOutput({ kind: "still", format: "jpeg" }), { ext: "jpg", mime: "image/jpeg", encoder: null, frameType: "jpeg" });
  assert.deepEqual(imageOutput({ kind: "sequence", format: "jpeg" }), { ext: "zip", mime: "application/zip", encoder: "zip", frameType: "jpeg" });
});

test("a GIF of a 2 s range: 30 RGBA frames in order, one contiguous file, no sound", async () => {
  const { env, r, files, log } = await exportImage({ kind: "gif" });
  assert.equal(r.frames, 30);
  assert.equal(env.mime(), "image/gif");
  assert.deepEqual(log.created[0], ["gif", 64, 36, 15, 1, 30, 0, true, "frame", "png"]);
  assert.equal(log.pushed.length, 30);
  assert.ok(log.pushed.every((n) => n === 64 * 36 * 4));
  const f = files.get("j.gif")!;
  assert.ok(f.closed);
  let at = 0;
  for (const w of f.writes) { assert.equal(w.at, at); at += w.data.byteLength; } // in order, no gaps
  assert.equal(r.fileBytes, 10 + 29 * 3 + 1);
  assert.equal(log.freed, 1);
});

test("animated WebP: frames from the browser encoder, the header patch lands at its offset", async () => {
  const { files, log } = await exportImage({ kind: "webp", loops: 2 });
  assert.equal(log.stills.length, 31); // the up-front encoder check + 30 frames
  assert.ok(log.stills.every((t) => t === "image/webp"));
  assert.equal(log.created[0]![6], 2);
  const last = files.get("j.webp")!.writes.at(-1)!;
  assert.deepEqual([last.at, ...last.data], [4, 1, 2, 3, 4]);
});

test("without a WebP encoder the export fails at 0% with `unsupported` and creates no file", async () => {
  await assert.rejects(exportImage({ kind: "webp" }, {}, { webp: false }), (e: unknown) => e instanceof ExportError && e.code === "unsupported");
  await assert.rejects(exportImage({ kind: "still", format: "webp" }, {}, { webp: false }), (e: unknown) => e instanceof ExportError && e.code === "unsupported");
});

test("a still is exactly one frame; JPEG and WebP stills skip the Rust encoder", async () => {
  const png = await exportImage({ kind: "still" }, { range: { startFrame: 31, endFrame: 99 }, frameRate: undefined });
  assert.equal(png.r.frames, 1);
  assert.equal(png.log.pushed.length, 1);
  assert.equal(png.log.created[0]![0], "png");
  const jpg = await exportImage({ kind: "still", format: "jpeg", quality: 0.5 }, { range: { startFrame: 3, endFrame: 4 } });
  assert.equal(jpg.log.created.length, 0);
  assert.deepEqual(jpg.files.get("j.jpg")!.writes.map((w) => [...w.data]), [[1, 1, 1]]);
});

test("an image sequence ZIPs one encoded picture per frame", async () => {
  const { log, r } = await exportImage({ kind: "sequence" }, { range: { startFrame: 0, endFrame: 5 } });
  assert.equal(r.frames, 5);
  assert.equal(log.pngs, 5);
  assert.deepEqual(log.pushed, [2, 2, 2, 2, 2]);
  assert.equal(log.created[0]![0], "zip");
});

test("GIF above 50 fps and over-long sequences are refused before anything starts", async () => {
  await assert.rejects(exportImage({ kind: "gif" }, { frameRate: { num: 60, den: 1 } }), (e: unknown) => e instanceof ExportError && e.code === "invalid_settings");
  await assert.rejects(exportImage({ kind: "sequence" }, { range: { startFrame: 0, endFrame: 70_000 } }), (e: unknown) => e instanceof ExportError && e.code === "invalid_settings");
});

test("cancel mid-way deletes the partial file", async () => {
  const { storage, files } = fakeStorage();
  const { codec } = fakeCodec();
  const env = await createImageEnv({ jobId: "c", project, settings: { sequence: hex(3), range: { startFrame: 0, endFrame: 60 }, image: { kind: "apng" } }, storage, evaluate: () => ({ layers: [], audio: [] }) as never, openRenderer: async () => renderer(), codec });
  const ctl = new AbortController();
  await assert.rejects(runExport(env.env, ctl.signal, (p) => { if (p.framesDone >= 1) ctl.abort(); }), (e: unknown) => e instanceof ExportError && e.code === "cancelled");
  assert.ok(files.get("c.png")!.aborted);
});

test("probe: WebP options only where the browser encodes WebP", async () => {
  const all = await probeImageFormats(async () => true);
  assert.deepEqual(all.map((o) => o.id), ["gif", "webp", "apng", "still-png", "still-jpeg", "still-webp", "seq-png", "seq-jpeg"]);
  const safari = await probeImageFormats(async (t) => t !== "image/webp");
  assert.deepEqual(safari.map((o) => o.id), ["gif", "apng", "still-png", "still-jpeg", "seq-png", "seq-jpeg"]);
});

test("estimate and warnings: stills never warn; big over 50 MB, long over 30 s", () => {
  assert.equal(estimateImageBytes("still-png", 1920, 1080, 500), estimateImageBytes("still-png", 1920, 1080, 1));
  const gif = estimateImageBytes("gif", 480, 270, 30);
  assert.ok(gif > 30_000 && gif < 3_000_000, String(gif));
  assert.deepEqual(imageWarnings("gif", gif, 2), []);
  assert.deepEqual(imageWarnings("gif", IMAGE_LIMITS.warnBytes + 1, 31), ["big", "long"]);
  assert.deepEqual(imageWarnings("still-png", 1e12, 999), []);
});

test("dialog choices: sizes and rates never exceed the project, GIF stops at 30 fps", () => {
  const src = { width: 1920, height: 1080, fps: 60, seconds: 40 };
  assert.deepEqual(imageWidthSteps(src), [320, 480, 720, 1080, 1280, 1920]);
  assert.deepEqual(imageWidthSteps({ width: 640 }), [320, 480, 640]);
  assert.equal(Math.max(...imageFpsSteps(src, "gif")), 30);
  assert.equal(Math.max(...imageFpsSteps(src, "apng")), 60);
  assert.deepEqual(imageFpsSteps({ fps: 8 }, "gif"), [8]);
  assert.deepEqual(imageSpans(src), [2, 5, 10, 30, "all"]);
  assert.deepEqual(imageDefaults("gif", src), { format: "gif", width: 480, fps: 15, span: 5 });
  assert.deepEqual(imageDefaults("still-png", src).width, 1920);
});

test("range from the playhead: whole frames at the output rate, the last seconds when the playhead is near the end", () => {
  const src = { width: 1920, height: 1080, fps: 30, seconds: 10 };
  const opt = { id: "gif", image: { kind: "gif" }, group: "animated" } as const;
  const c = { format: "gif" as const, width: 480, fps: 15, span: 2 };
  const mid = imageEstimate(c, opt, src, 90); // playhead at 3 s
  assert.deepEqual([mid.start, mid.end, mid.frames, mid.startSeconds, mid.seconds], [45, 75, 30, 3, 2]);
  const end = imageEstimate(c, opt, src, 299);
  assert.deepEqual([end.start, end.end], [120, 150]);
  const s = buildImageSettings(c, opt, src, 90);
  assert.deepEqual(s, { image: { kind: "gif" }, width: 480, height: 270, frameRate: { num: 15, den: 1 }, range: { startFrame: 45, endFrame: 75 } });
  const still = buildImageSettings({ ...c, format: "still-png" }, { id: "still-png", image: { kind: "still", format: "png" }, group: "still" }, src, 400);
  assert.deepEqual(still.range, { startFrame: 299, endFrame: 300 }); // clamped to the last frame, at the project's rate
  assert.equal(still.frameRate, undefined);
});

// M5 lane AK sweep: an animation's size is a range (a detailed GIF made 4.4 MB against "About 3.4 MB"); a still keeps one figure.
import { imageSizeLabel, IMAGE_ANIM_OVERSHOOT } from "../../apps/web/src/export/model";
test("image size label: a range for an animation that holds a detailed clip's real size, one figure for a still", () => {
  const MB = 1_000_000;
  const range = imageSizeLabel(3.4 * MB, true, "en-US");
  assert.match(range, /3.*6\sMB/, range);
  assert.ok(4.4 * MB <= 3.4 * MB * IMAGE_ANIM_OVERSHOOT);
  assert.doesNotMatch(imageSizeLabel(3.4 * MB, false, "en-US"), /–|-/);
});
