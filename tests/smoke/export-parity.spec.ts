import { expect, test, type Page } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { copyKeys, pasteKeyOps } from "../../apps/web/src/keyframes/clipboard";

/**
 * M2-030: what the export writes is what the preview shows. A two-track project (V1 at 2x speed, V2 a smaller overlay of the same clip whose position is
 * keyframed and whose opacity is below 1) on a vertical canvas with the blurred background is shown in the preview and exported through the production
 * pipeline (decode -> evaluate -> compositor -> VP9 -> WebM). The file is then decoded again, and its frames at three timestamps are compared with the
 * preview's frames at the same timestamps; the length must be exact. Headless Chromium (software GL, software VP9): deterministic, no ffprobe.
 *
 * "Same" means within a tolerance on a 36 x 64 area-averaged copy of both pictures (the preview canvas and the export have their own sizes, and VP9 is
 * lossy). The tolerance is far below the difference between two different frames of this project, which the test also checks, so it cannot pass by
 * comparing black with black or the wrong frame with the right one. It found a real export bug: two layers reading one media at different times
 * (here V1 and V2 are the same file) released the first picture before it was drawn (`export/blob-media.ts`).
 *
 * To look at a failure: `PARITY_DUMP=<existing dir> npm run smoke -- tests/smoke/export-parity.spec.ts --project=desktop` writes the pictures and the file.
 */
const CLIP = resolve("crates/media/tests/fixtures/h264_aac.mp4"); // 160x120, 30 fps, 1 s, testsrc (moves every frame) + sine
const TICKS = 705_600_000;
/** Case "speed": V1 at 2x + keyframed overlay, 15 frames; frames tested: the overlay at 2/15, 7/15, 12/15 of its way across.
 *  Case "reverse" (T2-04): V1 and its sound reversed, a 5-frame freeze inserted at frame 10, 35 frames; tested: reversed (4), inside the hold (12),
 *  reversed after the hold (28); a forward overlay of the same file slides across over the first 30 frames. */
/*  Case "paste" (M2-048 rest): on V2, clip A (frames 0-14) has keyed position and clip B (frames 15-29, the same media from its start) got A's keys through
 *  the graph's copy / paste (`keyframes/clipboard.ts`); V1 is hidden. Frames 3 and 18 (and 10 and 25) are "twins": the same picture at the same place, so
 *  the export at the twin must match the preview too, while every other pair must differ. */
/*  Case "image" (T3-02): the "speed" project with a blurred image background (a picture of the project's media, `tests/fixtures/backdrop.png`) in place of
 *  the clip's blur: the backdrop is a layer of its own, read by the exporter like any media. */
const CASES: Record<string, { frames: readonly number[]; total: number; twins?: readonly (readonly [number, number])[]; blur?: false }> = {
  speed: { frames: [2, 7, 12], total: 15 },
  image: { frames: [2, 7, 12], total: 15 },
  reverse: { frames: [2, 12, 28], total: 35 },
  paste: { frames: [3, 10, 18, 25], total: 30, twins: [[0, 2], [1, 3]], blur: false },
};
type Kind = "speed" | "reverse" | "paste" | "image";
const IMAGE = resolve("tests/fixtures/backdrop.png"); // 96 x 96: red, white and blue stripes, a dark disc in the middle
const DUMP = process.env.PARITY_DUMP;

type Px = { width: number; height: number; data: number[] };
type Result = {
  stats: { frames: number; durationSeconds: number };
  videoPackets: number;
  lastPtsTicks: number;
  frameTicks: number;
  size: [number, number];
  /** per tested frame: mean absolute difference (0..255, RGB) between the preview and the export at the same frame */
  same: number[];
  /** the same, preview frame i against the export's frame j (-1 on the diagonal) */
  other: number[][];
  /** brightest value in the top band (blurred background) of the export and of the preview */
  topBand: number;
  previewTopBand: number;
  dump?: { preview: string; export: string }[];
};

test("export parity: the decoded export matches the preview at three timestamps and has the exact length (multi-track, keyframes, opacity, speed, blur)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "export does not depend on the viewport");
  test.setTimeout(180_000);
  await parity(page, "speed");
});

test("export parity: a blurred image background is in the export as in the preview (T3-02)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "export does not depend on the viewport");
  test.setTimeout(180_000);
  await parity(page, "image");
});

test("export parity: a reversed clip and a freeze frame export the pictures the preview shows (T2-04)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "export does not depend on the viewport");
  test.setTimeout(180_000);
  await parity(page, "reverse");
});

test("export parity: keys pasted from clip A onto clip B animate B exactly like A, in the preview and in the export (M2-048 copy / paste)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "export does not depend on the viewport");
  test.setTimeout(180_000);
  await parity(page, "paste");
});

const hexId = (n: number): string => n.toString(16).padStart(32, "0");

/** The paste case's keys: A's position keys, copied and pasted onto B at its first frame with the graph's own helpers. */
function pastedOps(a: string, b: string, f: number): { a: unknown; b: unknown[] } {
  const ease = { kind: "bezier" as const, x1: 0.42, y1: 0, x2: 0.58, y2: 1 };
  const lin = { kind: "linear" as const };
  const tr = {
    scale_x: { value: 0.4 },
    scale_y: { value: 0.4 },
    position_x: { value: 0, keys: [{ t: 0, v: -0.3, easing: ease }, { t: 7 * f, v: 0.1, easing: lin }, { t: 14 * f, v: 0.3, easing: lin }] },
    position_y: { value: 0, keys: [{ t: 0, v: 0.35, easing: lin }, { t: 14 * f, v: -0.2, easing: lin }] },
  };
  const ops = (["position_x", "position_y"] as const).map((field) => pasteKeyOps(b, field, copyKeys(tr, field)!, 0, 15 * f)!);
  return { a: { op: "set_clip_transform", clip: a, transform: tr }, b: [{ op: "set_clip_transform", clip: b, transform: { scale_x: { value: 0.4 }, scale_y: { value: 0.4 } } }, ...ops] };
}

async function parity(page: Page, kind: Kind): Promise<void> {
  const FRAMES = CASES[kind]!.frames;
  const TOTAL = CASES[kind]!.total;
  const TWINS = CASES[kind]!.twins ?? [];
  const twin = (i: number, j: number) => TWINS.some(([x, y]) => (x === i && y === j) || (x === j && y === i));
  const pasted = kind === "paste" ? pastedOps(hexId(0x7002), hexId(0x7003), TICKS / 30) : null;
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/?e2e=bare"); // the test hooks, without the seeded offline media item of `?e2e`
  await page.waitForFunction(() => !!(window as unknown as { __overcut?: unknown }).__overcut, undefined, { timeout: 30_000 });
  await expect(page.getByTestId("engine")).toHaveAttribute("data-backend", "wasm", { timeout: 30_000 });
  await page.getByTestId("media-input").setInputFiles(CLIP);
  await expect(page.locator("#tl-summary")).toContainText("1 clip");
  await expect(page.locator(".canvas")).toHaveAttribute("data-loaded", "true", { timeout: 20_000 });
  if (kind === "image") {
    await page.getByTestId("media-input").setInputFiles(IMAGE); // into the bin (the timeline keeps one clip)
  }
  await expect.poll(() => page.evaluate(async () => (await (window as unknown as { __overcutPreview: { media(): Promise<unknown[]> } }).__overcutPreview.media()).length), { timeout: 20_000 }).toBeGreaterThan(kind === "image" ? 1 : 0);

  // 1. The project, through the store the panels use (so the preview follows), as one batch of the ops the UI sends.
  await page.evaluate(async ({ TICKS, kind, pasted }) => {
    const { session } = (window as unknown as { __overcut: { session: { editing: { project(): Promise<unknown> } } } }).__overcut;
    const store = (window as unknown as { __overcutStore: { apply(o: unknown[]): Promise<unknown> } }).__overcutStore;
    const id = (n: number) => n.toString(16).padStart(32, "0");
    type P = { media: { id: string; kind: string }[]; sequences: { id: string; tracks: { id: string; kind: string; clips: { id: string; media: string }[] }[] }[] };
    const p = (await session.editing.project()) as P;
    const seq = p.sequences[0]!;
    const media = p.media.find((m) => m.kind === "video")!.id;
    const image = p.media.find((m) => m.kind === "image")?.id;
    const v1 = seq.tracks.find((t) => t.kind === "video")!;
    const a1 = seq.tracks.find((t) => t.kind === "audio")!;
    const canvas = [
      { op: "set_canvas", sequence: seq.id, frame_rate: { num: 30, den: 1 }, resolution: { width: 360, height: 640 }, size_fixed: true, rate_fixed: false },
      kind === "image"
        ? { op: "set_background", sequence: seq.id, background: { mode: "image", colour: [0, 0, 0], blur: 50, image, image_fit: "blur" } }
        : { op: "set_background", sequence: seq.id, background: { mode: "blur", colour: [0, 0, 0], blur: 50 } },
    ];
    // case "image": the picture is only the background; should an import ever put it on the timeline too, its clip leaves
    if (image) for (const t of seq.tracks) for (const c of t.clips) if (c.media === image) canvas.unshift({ op: "delete", clip: c.id } as never);
    if (kind === "paste" && pasted) {
      // V1 hidden (opacity 0); V2: clip A then clip B, both the media from its first frame; A keyed, B given A's keys by the paste batches.
      const half = TICKS / 2;
      await store.apply([
        canvas[0]!,
        { op: "set_clip_transform", clip: v1.clips[0]!.id, transform: { opacity: { value: 0 } } },
        { op: "add_track", sequence: seq.id, index: 1, track: { id: id(0x7001), kind: "video", name: "V2", muted: false, locked: false, clips: [] } },
        { op: "insert_clip", track: id(0x7001), clip: { id: id(0x7002), media, start: 0, source_in: 0, duration: half } },
        { op: "insert_clip", track: id(0x7001), clip: { id: id(0x7003), media, start: half, source_in: 0, duration: half } },
        pasted.a,
      ]);
      await store.apply(pasted.b); // what the graph's Paste sends (one batch per property here)
      return;
    }
    if (kind === "reverse") {
      // What the Speed tab sends: "Play backwards" (one linked op), then "Freeze frame" at frame 10 for 5 frames (split picture and sound, insert the hold).
      type C = { id: string; start: number; duration: number; source_in: number; speed?: { num: number; den: number } };
      const pic = v1.clips[0]! as unknown as C;
      const snd = a1.clips[0]! as unknown as C;
      const f = TICKS / 30;
      const at = 10 * f;
      // After the reverse the window [s, s + d) is stored mirrored: source_in = -(s + d); the picture `at` into it is -(source_in + at) - 1.
      const mirrored = -(pic.source_in + pic.duration);
      const shown = -(mirrored + at) - 1;
      await store.apply([...canvas, { op: "set_clip_reverse", clip: pic.id, reverse: true, links: true }]);
      await store.apply([{ op: "batch", ops: [
        { op: "split", clip: pic.id, at, new_id: id(0x7101), new_link: id(0x7102) },
        { op: "split", clip: snd.id, at, new_id: id(0x7103), new_link: id(0x7102) },
        { op: "insert_edit", at, clips: [{ track: v1.id, clip: { id: id(0x7104), media, start: at, source_in: shown, duration: 5 * f, speed: { num: 0, den: 1 } } }] },
      ] }]);
      // A forward overlay of the same file sliding across over 30 frames, so the tested frames differ clearly (testsrc alone changes slowly).
      const slide = (a: number, b: number) => [{ t: 0, v: a, easing: { kind: "linear" } }, { t: 30 * f, v: b, easing: { kind: "linear" } }];
      await store.apply([
        { op: "add_track", sequence: seq.id, index: 1, track: { id: id(0x7001), kind: "video", name: "V2", muted: false, locked: false, clips: [] } },
        { op: "insert_clip", track: id(0x7001), clip: { id: id(0x7002), media, start: 0, source_in: 0, duration: 30 * f } },
        { op: "set_clip_transform", clip: id(0x7002), transform: { scale_x: { value: 0.25 }, scale_y: { value: 0.25 }, position_x: { value: 0, keys: slide(-0.35, 0.35) }, position_y: { value: 0.3, keys: slide(0.05, 0.4) } } },
      ]);
      return;
    }
    const double = { num: 2, den: 1 };
    const line = (a: number, b: number) => [{ t: 0, v: a, easing: { kind: "linear" } }, { t: TICKS / 2, v: b, easing: { kind: "linear" } }];
    await store.apply([
      ...canvas,
      // V1 and its sound at 2x: the 1 s clip becomes 0.5 s (15 frames), and so is the whole timeline
      { op: "set_clip_speed", clip: v1.clips[0]!.id, speed: double, ripple: true },
      { op: "set_clip_speed", clip: a1.clips[0]!.id, speed: double, ripple: true },
      // V2: the same file at 1x (another part of it at every frame), 40% size, sliding across and down, 70% opaque
      { op: "add_track", sequence: seq.id, index: 1, track: { id: id(0x7001), kind: "video", name: "V2", muted: false, locked: false, clips: [] } },
      { op: "insert_clip", track: id(0x7001), clip: { id: id(0x7002), media, start: 0, source_in: 0, duration: TICKS / 2 } },
      {
        op: "set_clip_transform",
        clip: id(0x7002),
        transform: { scale_x: { value: 0.4 }, scale_y: { value: 0.4 }, position_x: { value: 0, keys: line(-0.25, 0.25) }, position_y: { value: 0.3, keys: line(0.1, 0.35) }, opacity: { value: 0.7 } },
      },
    ]);
  }, { TICKS, kind, pasted });
  await expect.poll(async () => { const b = (await page.locator(".canvas").boundingBox())!; return b.height > b.width; }).toBe(true); // the canvas took its new shape
  // ... and its backing store has followed the (animated, debounced) layout: the same size twice in a row, 9:16
  let last = "";
  await expect.poll(async () => {
    const { canvas } = await page.evaluate(() => (window as unknown as { __overcutPreview: { gpu(): Promise<{ canvas: { width: number; height: number } }> } }).__overcutPreview.gpu());
    const now = `${canvas.width}x${canvas.height}`;
    const stable = now === last && Math.abs(canvas.width / canvas.height - 9 / 16) < 0.01;
    last = now;
    return stable;
  }, { timeout: 15_000, intervals: [400] }).toBe(true);

  // 2. The preview's frames at the three timestamps: seek, wait until the exact frame has been drawn, then read what the preview settles on.
  const shots = await page.evaluate(async (frames) => {
    type Hook = { player: { seek(f: number): void }; stats(): Promise<{ scrubMs: number[] }>; shot(): Promise<{ width: number; height: number; data: Uint8ClampedArray }> };
    const h = (window as unknown as { __overcutPreview: Hook }).__overcutPreview;
    const out: Px[] = [];
    for (const f of frames) {
      const n = (await h.stats()).scrubMs.length;
      h.player.seek(f);
      const until = performance.now() + 15_000;
      while ((await h.stats()).scrubMs.length <= n && performance.now() < until) await new Promise((r) => setTimeout(r, 25));
      let s = await h.shot();
      // A picture the compositor has not drawn yet (a canvas that was just resized is empty): ask again, a few times.
      for (let k = 0; k < 6 && !s.data.some((v, i) => i % 4 !== 3 && v > 24); k++) s = await h.shot();
      out.push({ width: s.width, height: s.height, data: Array.from(s.data) });
    }
    return out;
  }, FRAMES);

  // 3. Export through the production pipeline, decode the file again, compare.
  const bytes = readFileSync(CLIP).toString("base64");
  const imageBytes = kind === "image" ? readFileSync(IMAGE).toString("base64") : "";
  const r = await page.evaluate(async ({ shots, bytes, imageBytes, frames, TICKS, dump }): Promise<Result> => {
    type Engine = {
      editing: { project(): Promise<unknown> };
      export: { start(s: unknown): Promise<{ result: Promise<{ file(): Promise<File>; remove(): Promise<void>; stats: { frames: number; durationSeconds: number } }> }> };
      media: { open(b: Blob, o: unknown): Promise<{ info: { video?: { packets: number } }; videoFrame(i: number): Promise<{ kind: string; rgba: Uint8Array; width: number; height: number; ptsTicks: number; release(): void }>; close(): Promise<void> }> };
    };
    const { engine } = (window as unknown as { __overcut: { engine: Engine } }).__overcut;
    const p = (await engine.editing.project()) as { media: { id: string; kind: string }[]; sequences: { id: string }[] };
    const blob = new Blob([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], { type: "video/mp4" });
    const sources: Record<string, Blob> = { [p.media.find((m) => m.kind === "video")!.id]: blob };
    const img = p.media.find((m) => m.kind === "image");
    if (img && imageBytes) sources[img.id] = new Blob([Uint8Array.from(atob(imageBytes), (c) => c.charCodeAt(0))], { type: "image/png" });
    const job = await engine.export.start({ sequence: p.sequences[0]!.id, sources, container: "webm", videoCodec: "vp9", videoBitrate: 20_000_000, hardware: "prefer-software", creationTime: 1_700_000_000_000 });
    const res = await job.result;
    const file = await res.file();
    const b64 = async (b: Uint8Array): Promise<string> => { let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };
    if (dump) (window as unknown as { __file: string }).__file = await b64(new Uint8Array(await file.arrayBuffer()));
    const h = await engine.media.open(file, { gpu: false, audioRate: 48_000 });
    const n = h.info.video!.packets;
    const decoded: { rgba: Uint8Array; width: number; height: number }[] = [];
    let lastPts = 0;
    for (let i = 0; i < n; i++) {
      const f = await h.videoFrame(i);
      if (f.kind !== "cpu") throw new Error("expected a CPU frame");
      lastPts = f.ptsTicks;
      decoded.push({ rgba: f.rgba.slice(), width: f.width, height: f.height });
      f.release();
    }
    await h.close();

    // Area-average to 36 x 64 (both pictures through the same function), RGB only.
    const W = 36, H = 64;
    const small = (rgba: ArrayLike<number>, w: number, hgt: number): Float64Array => {
      const out = new Float64Array(W * H * 3), cnt = new Float64Array(W * H);
      for (let y = 0; y < hgt; y++) {
        const oy = Math.min(H - 1, Math.floor((y * H) / hgt));
        for (let x = 0; x < w; x++) {
          const o = oy * W + Math.min(W - 1, Math.floor((x * W) / w));
          const i = (y * w + x) * 4;
          for (let c = 0; c < 3; c++) out[o * 3 + c] = out[o * 3 + c]! + rgba[i + c]!;
          cnt[o] = cnt[o]! + 1;
        }
      }
      for (let o = 0; o < W * H; o++) for (let c = 0; c < 3; c++) out[o * 3 + c] = out[o * 3 + c]! / cnt[o]!;
      return out;
    };
    const mad = (a: Float64Array, b: Float64Array): number => { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i]! - b[i]!); return s / a.length; };
    const prev = shots.map((s: Px) => small(s.data, s.width, s.height));
    const exp = decoded.map((d) => small(d.rgba, d.width, d.height));
    const at = frames.map((f: number) => exp[f]!);
    const band = (a: Float64Array): number => { let m = 0; for (let x = 0; x < W; x++) for (let y = 1; y < 6; y++) m = Math.max(m, a[(y * W + x) * 3]!, a[(y * W + x) * 3 + 1]!, a[(y * W + x) * 3 + 2]!); return m; };
    const out: Result = {
      stats: { frames: res.stats.frames, durationSeconds: res.stats.durationSeconds },
      videoPackets: n,
      lastPtsTicks: lastPts,
      frameTicks: TICKS / 30,
      size: [decoded[0]!.width, decoded[0]!.height],
      same: prev.map((p, i) => mad(p, at[i]!)),
      other: prev.map((p, i) => frames.map((_: number, j: number) => (i === j ? -1 : mad(p, at[j]!)))),
      topBand: Math.min(...at.map(band)),
      previewTopBand: Math.min(...prev.map(band)),
    };
    if (dump) {
      const png = async (rgba: ArrayLike<number>, w: number, hgt: number): Promise<string> => {
        const c = new OffscreenCanvas(w, hgt);
        c.getContext("2d")!.putImageData(new ImageData(Uint8ClampedArray.from(rgba), w, hgt), 0, 0);
        return b64(new Uint8Array(await (await c.convertToBlob({ type: "image/png" })).arrayBuffer()));
      };
      out.dump = [];
      for (const [i, f] of frames.entries()) out.dump.push({ preview: await png(shots[i]!.data, shots[i]!.width, shots[i]!.height), export: await png(decoded[f]!.rgba, decoded[f]!.width, decoded[f]!.height) });
    }
    await res.remove();
    return out;
  }, { shots, bytes, imageBytes, frames: FRAMES, TICKS, dump: !!DUMP });
  if (DUMP) {
    for (const [i, d] of (r.dump ?? []).entries()) {
      writeFileSync(`${DUMP}/preview-${FRAMES[i]}.png`, Buffer.from(d.preview, "base64"));
      writeFileSync(`${DUMP}/export-${FRAMES[i]}.png`, Buffer.from(d.export, "base64"));
    }
    writeFileSync(`${DUMP}/export.webm`, Buffer.from(await page.evaluate(() => (window as unknown as { __file: string }).__file), "base64"));
  }
  delete r.dump;
  console.log(`export parity (${kind}):`, JSON.stringify(r));

  // The length is exact (15 frames at 30 fps = 0.5 s; reversed + 5-frame hold: 35 frames), in the plan, in the file's packets and in the last frame's time.
  expect(r.stats.frames).toBe(TOTAL);
  expect(Math.abs(r.stats.durationSeconds - TOTAL / 30)).toBeLessThan(1e-9);
  expect(r.videoPackets).toBe(TOTAL);
  expect(Math.abs(r.lastPtsTicks - (TOTAL - 1) * r.frameTicks)).toBeLessThanOrEqual(TICKS / 1000); // WebM stamps whole milliseconds
  expect(r.size).toEqual([360, 640]);
  // Same picture: the export at each timestamp is the preview at that timestamp ...
  for (const [i, d] of r.same.entries()) expect(d, `frame ${FRAMES[i]}: mean difference preview vs export`).toBeLessThan(4);
  // ... and clearly not the preview at another one (the overlay moved, the picture changed), so the check can tell frames apart.
  // Twins (case "paste": B at the frame where it shows what A showed) are the same picture, in the export as in the preview.
  for (const [i, row] of r.other.entries()) {
    for (const [j, d] of row.entries()) {
      if (i === j) continue;
      if (twin(i, j)) expect(d, `twin: preview ${FRAMES[i]} vs export ${FRAMES[j]}`).toBeLessThan(4);
      else expect(d, `preview ${FRAMES[i]} vs export ${FRAMES[j]}`).toBeGreaterThan(2 * r.same[i]! + 2);
    }
  }
  // The blurred background (the clip's, or the image's) is in the file, not just on screen.
  if (CASES[kind]!.blur !== false) {
    expect(r.topBand).toBeGreaterThan(20);
    expect(r.previewTopBand).toBeGreaterThan(20);
  }
  expect(errors).toEqual([]);
}
