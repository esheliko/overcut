import test from "node:test";
import assert from "node:assert/strict";
import { toStereo, stereoWeights } from "../../packages/engine-client/src/index";
import { mixSegment } from "../../apps/web/src/preview/audioMix";
import { thumbPlan } from "../../apps/web/src/media/engine-host";

/** M5 lane AL (real home videos): surround sound and rotated phone clips. */

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);

test("5.1 folds to stereo with the centre (voices) at -3 dB in both sides and the LFE left out", () => {
  // One frame per channel lit: FL FR FC LFE SL SR (WAVE order, what WebCodecs hands out).
  const src = new Float32Array(6 * 6);
  for (let c = 0; c < 6; c++) src[c * 6 + c] = 1;
  const st = toStereo(src, 6);
  const pairs = Array.from({ length: 6 }, (_, i) => [st[i * 2]!, st[i * 2 + 1]!]);
  assert.deepEqual(pairs[0], [1, 0]); // FL
  assert.deepEqual(pairs[1], [0, 1]); // FR
  near(pairs[2]![0]!, Math.SQRT1_2); near(pairs[2]![1]!, Math.SQRT1_2); // centre: speech
  assert.deepEqual(pairs[3], [0, 0]); // LFE
  near(pairs[4]![0]!, Math.SQRT1_2); assert.equal(pairs[4]![1], 0); // left surround stays left
  assert.equal(pairs[5]![0], 0); near(pairs[5]![1]!, Math.SQRT1_2);
});

test("mono and stereo pass through untouched; surround layouts keep every channel but the LFE; unknown layouts keep the first two", () => {
  const s = new Float32Array([0.1, 0.2, 0.3, 0.4]);
  assert.equal(toStereo(s, 2), s);
  assert.equal(toStereo(s, 1), s);
  for (const n of [3, 4, 5, 6, 7, 8]) assert.ok(stereoWeights(n)!.every((w, c) => (n >= 6 && c === 3) || w[0] + w[1] > 0), `layout ${n} drops a channel`);
  const odd = toStereo(new Float32Array([0.5, -0.5, 0.9, 0.9, 0.9, 0.9, 0.9, 0.9, 0.9, 0.9]), 10);
  assert.deepEqual([...odd], [0.5, -0.5]);
});

test("the preview mixer hears a 5.1 clip's centre channel (before: only FL and FR were mixed)", () => {
  const frames = 4;
  const src = new Float32Array(frames * 6);
  for (let i = 0; i < frames; i++) src[i * 6 + 2] = 0.5; // speech only in the centre
  const left = new Float32Array(frames), right = new Float32Array(frames);
  mixSegment(left, right, { out_start: 0, len: frames, speed: { num: 1, den: 1 }, gain: 1, fade_in: 0, fade_out: 0, clip_len: frames, clip_offset: 0 }, src, 6);
  for (let i = 0; i < frames; i++) { near(left[i]!, 0.5 * Math.SQRT1_2); near(right[i]!, 0.5 * Math.SQRT1_2); }
});

test("a phone clip coded 1920x1080 with a 90 degree flag makes a portrait card (poster plan)", () => {
  const p = thumbPlan(1920, 1080, 90, 320, 0);
  assert.deepEqual(p.out, { w: 320, h: 569 });
  assert.equal(p.rot, 90);
  assert.deepEqual(thumbPlan(1920, 1080, -90, 320, 0).out, { w: 320, h: 569 });
  assert.deepEqual(thumbPlan(1080, 1920, 0, 320, 0).out, { w: 320, h: 569 });
});

test("60 phone photos keep at most a few decoded pictures in memory; a let-go picture decodes again when shown", async () => {
  const { decodeStill, stillPoolStats, STILL_POOL } = await import("../../packages/engine-client/src/decode/still");
  const g = globalThis as unknown as Record<string, unknown>;
  const saved = { createImageBitmap: g.createImageBitmap, VideoFrame: g.VideoFrame };
  let decodes = 0, open = 0;
  g.createImageBitmap = async () => { decodes++; open++; const b = { width: 4000, height: 3000, close() { if (b.width) open--; b.width = 0; b.height = 0; } }; return b; };
  g.VideoFrame = class { constructor(src: { width: number }) { if (!src.width) throw new Error("closed bitmap"); } close() {} };
  try {
    const stills = [];
    for (let i = 0; i < 60; i++) stills.push(await decodeStill(new Blob([new Uint8Array(8)])));
    assert.equal(decodes, 60);
    assert.ok(stillPoolStats().pictures <= STILL_POOL.maxPictures, `${stillPoolStats().pictures} pictures held`);
    assert.ok(open <= STILL_POOL.maxPictures);
    assert.equal(stills[0]!.info.video!.width, 4000); // the size is known without the picture
    const f = await stills[0]!.videoFrame(0); // let go long ago: decoded again, and shown
    assert.equal(decodes, 61);
    assert.equal(f.width, 4000);
    f.release();
    await stills[59]!.videoFrame(0).then((x) => x.release()); // the newest is still held: no decode
    assert.equal(decodes, 61);
    for (const s of stills) await s.close();
    assert.equal(stillPoolStats().pictures, 0);
    assert.equal(open, 0);
  } finally {
    g.createImageBitmap = saved.createImageBitmap;
    g.VideoFrame = saved.VideoFrame;
  }
});

test("a 48 MP photo or an 8K clip sets a 4K-class canvas of its shape, not a 6000x8000 one (smaller pictures set their own size)", async () => {
  const { sequenceFrom } = await import("../../apps/web/src/media/plan");
  const photo = (width: number, height: number, rotation?: number) => sequenceFrom({ kind: "image", durationTicks: null, width, height, rotation, hasAudio: false, hasVideo: true })!.resolution;
  assert.deepEqual(photo(6000, 8000), { width: 2160, height: 2880 }); // 48 MP portrait, EXIF already applied
  assert.deepEqual(photo(4000, 3000), { width: 2880, height: 2160 }); // 12 MP: the everyday phone photo
  assert.deepEqual(photo(12000, 3000), { width: 3840, height: 960 }); // a panorama keeps its shape
  assert.deepEqual(photo(4320, 7680, 0), { width: 2160, height: 3840 });
  assert.deepEqual(sequenceFrom({ kind: "video", durationTicks: 1, width: 7680, height: 4320, rotation: 90, fps: { num: 30, den: 1 }, hasAudio: true, hasVideo: true })!.resolution, { width: 2160, height: 3840 }); // 8K portrait phone clip
  assert.deepEqual(photo(3840, 2160), { width: 3840, height: 2160 }); // 4K stays
  assert.deepEqual(photo(1081, 1921), { width: 1081, height: 1921 }); // untouched below the cap, as before
});

test("an HDV clip with non-square pixels is shown at its real shape (1440x1080 at 4:3 pixels = 1920x1080), and placed so", async () => {
  const { uprightSize, widened, layerOf } = await import("../../packages/engine-client/src/render");
  assert.equal(widened(1440, [4, 3]), 1920);
  assert.equal(widened(720, [32, 27]), 853); // a DVD/NTSC-style wide frame
  assert.equal(widened(1920), 1920);
  assert.equal(widened(1920, [1, 1]), 1920);
  assert.deepEqual(uprightSize({ width: 1440, height: 1080, pixelAspect: [4, 3] }), { width: 1920, height: 1080 });
  assert.deepEqual(uprightSize({ width: 1440, height: 1080, rotation: 90, pixelAspect: [4, 3] }), { width: 1080, height: 1920 });
  assert.deepEqual(uprightSize({ width: 1280, height: 720, rotation: 270 }), { width: 720, height: 1280 });
  // On a 1920x1080 canvas the 1440-pixel frame is stretched across the whole width: x scale 4/3, y scale 1 (before: 1440 wide, pillarboxed).
  const props = { position: [0, 0] as [number, number], scale: [1, 1] as [number, number], rotation: 0, anchor: [0, 0] as [number, number], crop: [0, 0, 0, 0] as [number, number, number, number], opacity: 1, flip: [false, false] as [boolean, boolean], fit: "contain" as const };
  const g = layerOf({ transform: { center: [960, 540], scale: [1, 1], rotation: 0 }, props, opacity: 1 }, { source: { rgba: new Uint8Array(4) }, width: 1440, height: 1080, rotation: 0, display: uprightSize({ width: 1440, height: 1080, pixelAspect: [4, 3] }) }, { width: 1920, height: 1080 });
  assert.ok(Math.abs(g.scale[0] * 1440 - 1920) < 1e-6, `drawn ${g.scale[0] * 1440} wide`);
  assert.ok(Math.abs(g.scale[1] * 1080 - 1080) < 1e-6);
});

test("an Ogg packet split across pages is joined again by dropping the page header between its halves", async () => {
  const { withoutGap } = await import("../../packages/engine-client/src/decode/blob-source");
  assert.deepEqual([...withoutGap(new Uint8Array([1, 2, 9, 9, 9, 3, 4]), 2, 3)], [1, 2, 3, 4]);
  assert.deepEqual([...withoutGap(new Uint8Array([1, 2]), 5, 3)], [1, 2]); // out of range: nothing dropped
  const { withoutGaps } = await import("../../packages/engine-client/src/decode/blob-source");
  assert.deepEqual([...withoutGaps(new Uint8Array([1, 9, 9, 2, 9, 3]), [[1, 2], [4, 1]])], [1, 2, 3]); // three pages: two headers, original positions
});
