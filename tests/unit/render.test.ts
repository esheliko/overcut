import assert from "node:assert/strict";
import { test } from "node:test";
import type { LayerFxData, TransformValues } from "../../packages/engine-client/src/types";
import { attachFx, frameOn, layerOf, placeLayer, setLutLoader, wrapRenderer, type GpuLayer, type RawGpuRenderer } from "../../packages/engine-client/src/render";

/** Records what the wrapper sends to the generated class. */
function fakeRaw() {
  const calls: unknown[][] = [];
  const slots: string[] = [];
  let slot = 0;
  let uploads = 0;
  const raw: RawGpuRenderer = {
    info: () => JSON.stringify({ backend: "webgl2", accum: "float16", adapter: "fake" }),
    alloc_stats: () => JSON.stringify({ textures: 1, buffers: 2, bind_groups: 3, errors: 0 }),
    resize: (w, h) => calls.push(["resize", w, h]),
    begin: () => { calls.push(["begin"]); slot = 0; },
    set_transparent_preview: (on) => calls.push(["checker", on]),
    set_transparent: (on) => calls.push(["transparent", on]),
    set_background: (...a) => calls.push(["bg", ...a]),
    // Slot model of the compositor: a keyed picture stays resident in its slot until anything else is written there (M3 W1-05).
    add_rgba: (rgba, w, h, p, key) => { calls.push(["rgba", rgba.length, w, h, [...p]]); slots[slot++] = key > 0 ? `${key}:${w}x${h}` : ""; uploads++; },
    add_resident: (w, h, _p, key) => { const hit = slots[slot] === `${key}:${w}x${h}`; if (hit) { calls.push(["resident", key]); slot++; } return hit; },
    uploads: () => uploads,
    add_external: (_s, w, h, p) => { calls.push(["external", w, h, [...p]]); slots[slot++] = ""; },
    add_adjustment: (w, h, p) => { calls.push(["adjust", w, h, [...p]]); slots[slot++] = ""; },
    add_group: (w, h, p) => { calls.push(["group", w, h, [...p]]); slots[slot++] = ""; },
    prepare_effect: (id) => calls.push(["prepare", id]),
    add_effect: (id, p, n, time) => calls.push(["effect", id, [...p.subarray(0, n)], time]),
    set_transition: (id, progress, p, n, time) => calls.push(["transition", id, progress, [...p.subarray(0, n)], time]),
    set_lut_cube: (key, text) => { calls.push(["lut-cube", key, text.length]); return JSON.stringify({ dims: 3, size: 2, title: "T" }); },
    set_lut: (key, dims, size, data) => calls.push(["lut", key, dims, size, data.length]),
    remove_lut: (key) => calls.push(["lut-remove", key]),
    effect_lut: (key) => calls.push(["effect-lut", key]),
    render: (...a) => calls.push(["render", ...a]),
    read_rgba8: async (sw, sh, ow, oh, dest) => { calls.push(["read", sw, sh, ow, oh, dest.length]); dest.fill(7); },
    free: () => calls.push(["free"]),
  };
  return { raw, calls };
}

const layer = (over: Partial<GpuLayer> = {}): GpuLayer => ({ source: { rgba: new Uint8Array(16) }, width: 2, height: 2, rotation: 90, center: [10, 20], scale: [1.5, 2], angle: 0.5, opacity: 2, ...over });

test("present: layers are packed in order with clamped opacity and drawn at the canvas size", () => {
  const { raw, calls } = fakeRaw();
  const r = wrapRenderer(raw, { width: 1, height: 1 });
  r.resize(320.4, 180);
  r.present([layer(), layer({ source: {} as unknown as VideoFrame, opacity: -1 })], { width: 1920, height: 1080 });
  assert.deepEqual(calls, [
    ["resize", 320, 180],
    ["begin"],
    ["bg", 0, 0, 0, 0, 50],
    ["rgba", 16, 2, 2, [10, 20, 1.5, 2, 0.5, 1, 90, 0, 0, 0, 0, 0, 0, 0, 0]],
    ["external", 2, 2, [10, 20, 1.5, 2, 0.5, 0, 90, 0, 0, 0, 0, 0, 0, 0, 0]],
    ["render", 1920, 1080, 320, 180, true],
  ]);
  assert.equal(r.info.backend, "webgl2");
  assert.deepEqual(r.allocStats(), { textures: 1, buffers: 2, bind_groups: 3, errors: 0 });
});

test("a sequence on an output of another shape is fitted and centred: 16:9 exported at 9:16 is letterboxed in the middle (M4 sim8 N1)", async () => {
  // The compositor maps sequence pixels to output pixels by out.width / seq.width from the top-left, so the wrapper hands it a sequence the output's
  // shape and shifts the layers into its middle.
  const at = (seq: { width: number; height: number }, out: { width: number; height: number }, p: [number, number]) => {
    const f = frameOn(seq, out);
    const k = out.width / f.width;
    return [(p[0] + f.dx) * k, (p[1] + f.dy) * k].map((v) => Math.round(v * 1000) / 1000);
  };
  const wide = { width: 1920, height: 1080 };
  const tall = { width: 1080, height: 1920 };
  assert.deepEqual(at(wide, tall, [960, 540]), [540, 960], "centre of a 16:9 frame -> centre of the 9:16 output");
  assert.deepEqual(at(wide, tall, [0, 0]), [0, 656.25], "top-left corner -> the top of the picture band, below the top bar");
  assert.deepEqual(at(wide, tall, [1920, 1080]), [1080, 1263.75], "bottom-right corner -> the bottom of the band, above the bottom bar");
  assert.deepEqual(at(tall, wide, [540, 960]), [960, 540], "a 9:16 project on a 16:9 output is pillarboxed in the middle");
  assert.deepEqual(at(tall, wide, [0, 0]), [656.25, 0]);
  assert.deepEqual(frameOn(wide, { width: 1280, height: 720 }), { width: 1920, height: 1080, dx: 0, dy: 0 }, "same shape: the plain mapping");
  assert.deepEqual(frameOn(wide, { width: 390, height: 219 }), { width: 1920, height: 1080, dx: 0, dy: 0 }, "a canvas rounded to whole pixels: unchanged");
  assert.deepEqual(frameOn({ width: 0, height: 0 }, tall), { width: 0, height: 0, dx: 0, dy: 0 });

  const { raw, calls } = fakeRaw();
  const r = wrapRenderer(raw, { width: 8, height: 8 });
  await r.readback([layer({ center: [960, 540] })], wide, tall);
  const rgba = calls.find((c) => c[0] === "rgba") as [string, number, number, number, number[]];
  const read = calls.find((c) => c[0] === "read") as [string, number, number, number, number, number];
  const k = read[3] / read[1];
  assert.deepEqual([read[3], read[4]], [1080, 1920]);
  assert.ok(Math.abs(read[2] * k - 1920) < 1e-6, "the sequence handed over has the output's shape");
  assert.ok(Math.abs(rgba[4][0]! * k - 540) < 1e-6 && Math.abs(rgba[4][1]! * k - 960) < 1e-6, `layer centre lands in the output's middle, got ${rgba[4][0]! * k}, ${rgba[4][1]! * k}`);
  r.resize(1080, 1920);
  r.present([layer({ center: [960, 540] })], wide);
  const shown = calls.filter((c) => c[0] === "rgba").at(-1) as [string, number, number, number, number[]];
  const drawn = calls.find((c) => c[0] === "render") as [string, number, number, number, number, boolean];
  assert.ok(Math.abs(shown[4][1]! * (drawn[3] / drawn[1]) - 960) < 1e-6, "the preview path centres the same way");
});

test("effects follow their layer in order and a transition is set on the incoming layer (EF-20); one values array serves them all", () => {
  const { raw, calls } = fakeRaw();
  const r = wrapRenderer(raw, { width: 8, height: 8 });
  r.present([
    layer({ effects: [{ id: "overcut.rgb-split", params: [0.02, 90] }, { id: "overcut.vignette", time: 1.5 }] }),
    layer({ transition: { id: "overcut.wipe", progress: 0.25, params: [20, 0.1, 0.5, 0.25] } }),
  ], { width: 8, height: 8 });
  const fx = calls.filter((c) => c[0] === "effect" || c[0] === "transition" || c[0] === "rgba").map((c) => (c[0] === "rgba" ? "rgba" : c));
  assert.deepEqual(fx, [
    "rgba",
    ["effect", "overcut.rgb-split", [0.02, 90], 0],
    ["effect", "overcut.vignette", [], 1.5],
    "rgba",
    ["transition", "overcut.wipe", 0.25, [20, 0.1, 0.5, 0.25], 0],
  ]);
});

test("LUTs (format 2): uploaded once by key, named by the effect that reads them right after it is added", () => {
  const { raw, calls } = fakeRaw();
  const r = wrapRenderer(raw, { width: 8, height: 8 });
  assert.deepEqual(r.setLut("warm", { cube: "LUT_3D_SIZE 2\n" }), { dims: 3, size: 2, title: "T" });
  assert.deepEqual(r.setLut("curves", { dims: 1, size: 3, data: new Float32Array(12) }), { dims: 1, size: 3, title: "" });
  r.present([layer({ effects: [{ id: "overcut.lut", params: [0.5], lut: "warm" }, { id: "overcut.vignette" }] })], { width: 8, height: 8 });
  r.removeLut("warm");
  const lut = calls.filter((c) => String(c[0]).startsWith("lut") || c[0] === "effect" || c[0] === "effect-lut");
  assert.deepEqual(lut, [
    ["lut-cube", "warm", 14],
    ["lut", "curves", 1, 3, 12],
    ["effect", "overcut.lut", [0.5], 0],
    ["effect-lut", "warm"],
    ["effect", "overcut.vignette", [], 0],
    ["lut-remove", "warm"],
  ]);
});

test("a LUT the compositor lacks is fetched from the library: drawn without it at first, with it after, and awaited by an export frame (T1-08)", async () => {
  const { raw, calls } = fakeRaw();
  const r = wrapRenderer(raw, { width: 8, height: 8 });
  let ready = 0;
  const asked: string[] = [];
  setLutLoader((key) => { asked.push(key); return key === "have" ? "LUT_3D_SIZE 2\n" : null; }, () => { ready++; });
  try {
    const fx = (lut: string) => [layer({ effects: [{ id: "overcut.lut", params: [1], lut }] })];
    r.present(fx("have"), { width: 8, height: 8 });
    assert.equal(calls.some((c) => c[0] === "effect-lut"), false, "not there yet: no LUT on the first frame");
    await new Promise((res) => setTimeout(res, 5));
    assert.equal(ready, 1);
    r.present(fx("have"), { width: 8, height: 8 });
    assert.equal(calls.filter((c) => c[0] === "effect-lut").length, 1, "the next frame reads it");
    assert.deepEqual(asked, ["have"]);
    // an unknown key is asked once per 2 s, and never makes a frame fail
    r.present(fx("gone"), { width: 8, height: 8 });
    r.present(fx("gone"), { width: 8, height: 8 });
    await r.readback(fx("gone"), { width: 8, height: 8 }, { width: 2, height: 2 });
    assert.deepEqual(asked, ["have", "gone"]);
    // a readback waits for a slow library
    let release = (): void => undefined;
    setLutLoader(() => new Promise((res) => { release = () => res("LUT_3D_SIZE 2\n"); }));
    const done = r.readback(fx("slow"), { width: 8, height: 8 }, { width: 2, height: 2 });
    release();
    await done;
    assert.equal(calls.filter((c) => c[0] === "effect-lut").some((c) => c[1] === "slow"), true);
  } finally {
    setLutLoader(undefined);
  }
});

test("a keyed layer (a cached title bitmap) is uploaded once over 60 frames, and again when it changes or moves to another slot (W1-05)", async () => {
  const { raw, calls } = fakeRaw();
  const r = wrapRenderer(raw, { width: 8, height: 8 });
  const seq = { width: 1920, height: 1080 };
  const video = layer({ source: {} as unknown as VideoFrame });
  const title = layer({ source: { rgba: new Uint8Array(16), key: 41 } });
  for (let i = 0; i < 60; i++) await r.readback([video, title], seq, seq);
  assert.equal(r.uploads(), 1, "60 frames of an unchanged title = 1 upload");
  assert.equal(calls.filter((c) => c[0] === "resident").length, 59);
  // A new bitmap (new key) is uploaded once, then resident again.
  for (let i = 0; i < 5; i++) await r.readback([video, layer({ source: { rgba: new Uint8Array(16), key: 42 } })], seq, seq);
  assert.equal(r.uploads(), 2);
  // The same bitmap in another slot (the clip under it ended): uploaded there once.
  for (let i = 0; i < 5; i++) await r.readback([layer({ source: { rgba: new Uint8Array(16), key: 42 } })], seq, seq);
  assert.equal(r.uploads(), 3);
  // RGBA without a key is uploaded every frame, as before.
  for (let i = 0; i < 3; i++) await r.readback([layer()], seq, seq);
  assert.equal(r.uploads(), 6);
});

test("the background (TL-19) is set before the layers of every frame: black by default, colour and blur with their values", async () => {
  const { raw, calls } = fakeRaw();
  const r = wrapRenderer(raw, { width: 8, height: 8 });
  const bgCalls = () => calls.filter((c) => c[0] === "bg").map((c) => c.slice(1));
  r.present([layer()], { width: 90, height: 160 });
  r.present([layer()], { width: 90, height: 160 }, { mode: "colour", colour: [200, 40, 90], blur: 10 });
  r.present([layer()], { width: 90, height: 160 }, { mode: "blur", blur: 80 });
  await r.readback([layer()], { width: 90, height: 160 }, { width: 8, height: 8 }, { mode: "blur" });
  assert.deepEqual(bgCalls(), [[0, 0, 0, 0, 50], [1, 200, 40, 90, 10], [2, 0, 0, 0, 80], [2, 0, 0, 0, 50]]);
  const at = calls.findIndex((c) => c[0] === "bg");
  assert.equal(calls[at - 1]![0], "begin");
  assert.equal(calls[at + 1]![0], "rgba", "the background is set before the first layer is added");
});

test("an image background (T3-02): fill and fit are a plain bottom layer over black; blurred is code 3 only when its picture is the bottom layer", () => {
  const { raw, calls } = fakeRaw();
  const r = wrapRenderer(raw, { width: 8, height: 8 });
  const bgCalls = () => calls.filter((c) => c[0] === "bg").map((c) => c[1]);
  const seq = { width: 90, height: 160 };
  const img = { mode: "image" as const, image: "00000000000000000000000000000011", blur: 40 };
  r.present([layer({ backdrop: true }), layer()], seq, img);
  r.present([layer({ backdrop: true }), layer()], seq, { ...img, image_fit: "fit" });
  r.present([layer({ backdrop: true }), layer()], seq, { ...img, image_fit: "blur" });
  // the picture is missing (offline, not decoded yet): black, never a blur of the clip that is now the bottom layer
  r.present([layer()], seq, { ...img, image_fit: "blur" });
  r.present([], seq, { ...img, image_fit: "blur" });
  assert.deepEqual(bgCalls(), [0, 0, 3, 0, 0]);
  // the backdrop is still handed over as a layer (the compositor blurs it instead of drawing it)
  assert.equal(calls.filter((c) => c[0] === "rgba").length, 2 + 2 + 2 + 1);
});

test("layerOf keeps the backdrop mark of the engine's layer, with or without the canvas", () => {
  const l = { transform: { center: [45, 80] as [number, number], scale: [1, 1] as [number, number], rotation: 0 }, opacity: 1, backdrop: true };
  const pic = { source: { rgba: new Uint8Array(16) }, width: 2, height: 2 };
  assert.equal(layerOf(l, pic).backdrop, true);
  const props: TransformValues = { position: [0, 0], scale: [1, 1], rotation: 0, anchor: [0, 0], opacity: 1, crop: [0, 0, 0, 0], flip: [false, false], fit: "cover" };
  assert.equal(layerOf({ ...l, props }, pic, { width: 90, height: 160 }).backdrop, true);
  assert.equal("backdrop" in layerOf({ ...l, backdrop: false }, pic), false, "a clip's layer carries no mark");
});

test("readback reuses one buffer per output size and does not touch the canvas", async () => {
  const { raw, calls } = fakeRaw();
  const r = wrapRenderer(raw, { width: 64, height: 64 });
  const a = await r.readback([layer()], { width: 100, height: 50 }, { width: 8, height: 4 });
  const b = await r.readback([layer()], { width: 100, height: 50 }, { width: 8, height: 4 });
  assert.equal(a.length, 8 * 4 * 4);
  assert.equal(a, b, "same buffer");
  assert.equal(a[0], 7);
  assert.deepEqual(calls.filter((c) => c[0] === "read")[0], ["read", 100, 50, 8, 4, 128]);
  assert.ok(!calls.some((c) => c[0] === "resize"));
  const c = await r.readback([], { width: 100, height: 50 }, { width: 2, height: 2 });
  assert.equal(c.length, 16);
});

test("layerOf maps an evaluated layer and a decoded picture to one compositor layer", () => {
  const l = layerOf({ transform: { center: [960, 540], scale: [0.5, 0.5], rotation: 0.25 }, opacity: 0.8 }, { source: { rgba: new Uint8Array(4) }, width: 1, height: 1, rotation: 270 });
  assert.deepEqual({ ...l, source: undefined }, { source: undefined, width: 1, height: 1, rotation: 270, center: [960, 540], scale: [0.5, 0.5], angle: 0.25, opacity: 0.8 });
  assert.equal(layerOf({ transform: { center: [0, 0], scale: [1, 1], rotation: 0 }, opacity: 1 }, { source: { rgba: new Uint8Array(4) }, width: 1, height: 1 }).rotation, 0);
});

test("containScale fits a picture inside the canvas without cropping; layerOf applies it only when given a canvas", async () => {
  const { containScale } = await import("../../packages/engine-client/src/render");
  assert.equal(containScale({ width: 1920, height: 1080 }, { width: 1920, height: 1080 }), 1, "same size: untouched");
  assert.equal(containScale({ width: 1920, height: 1080 }, { width: 1080, height: 1920 }), 1080 / 1920, "landscape clip on a vertical canvas: pillar width fits");
  assert.equal(containScale({ width: 1080, height: 1920 }, { width: 1920, height: 1080 }), 1080 / 1920, "vertical clip on a landscape canvas: height fits");
  assert.equal(containScale({ width: 1080, height: 1920, rotation: 90 }, { width: 1920, height: 1080 }), 1, "a sideways-stored phone clip is judged by its upright size");
  assert.equal(containScale({ width: 960, height: 540 }, { width: 1920, height: 1080 }), 2, "a smaller clip is enlarged to fit");
  const t = { transform: { center: [540, 960] as [number, number], scale: [1, 1] as [number, number], rotation: 0 }, opacity: 1 };
  const pic = { source: { rgba: new Uint8Array(4) }, width: 1920, height: 1080 };
  assert.deepEqual(layerOf(t, pic).scale, [1, 1]);
  assert.deepEqual(layerOf(t, pic, { width: 1080, height: 1920 }).scale, [1080 / 1920, 1080 / 1920]);
});

const ident = { opacity: 1, position: [0, 0], scale: [1, 1], rotation: 0, anchor: [0, 0], crop: [0, 0, 0, 0], flip: [false, false], fit: "contain" } as const;
const props = (over: object) => ({ ...ident, ...over }) as unknown as TransformValues;
const near = (a: number[], b: number[]) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]!) < 1e-9, `${a} vs ${b}`));

test("placeLayer: identity centres the picture at the fit size; cover and stretch fill the canvas", () => {
  const canvas = { width: 1920, height: 1080 };
  const sq = { width: 1000, height: 1000 };
  const c = placeLayer(props({}), sq, canvas);
  near(c.center, [960, 540]);
  near(c.scale, [1.08, 1.08]);
  near(placeLayer(props({ fit: "cover" }), sq, canvas).scale, [1.92, 1.92]);
  near(placeLayer(props({ fit: "stretch" }), sq, canvas).scale, [1.92, 1.08]);
});

test("placeLayer: position is canvas fractions, scale multiplies the fit size, rotation pivots on the anchor", () => {
  const canvas = { width: 1000, height: 500 };
  const pic = { width: 1000, height: 500 };
  near(placeLayer(props({ position: [0.25, -0.5], scale: [0.5, 0.5] }), pic, canvas).center, [750, 0]);
  near(placeLayer(props({ scale: [0.5, 0.5] }), pic, canvas).scale, [0.5, 0.5]);
  // Anchor at the picture's right edge, rotated a quarter turn clockwise: the centre swings from the left of the pivot to above it.
  const p = placeLayer(props({ anchor: [0.5, 0], rotation: 90 }), pic, canvas);
  near(p.center, [500, -250]);
  near([p.angle], [Math.PI / 2]);
});

test("placeLayer: flip swaps which on-screen edge a source crop edge is", () => {
  const p = placeLayer(props({ crop: [0.1, 0.2, 0.3, 0.4], flip: [true, false] }), { width: 10, height: 10 }, { width: 10, height: 10 });
  assert.deepEqual(p.crop, [0.3, 0.2, 0.1, 0.4]);
  assert.deepEqual(p.flip, [true, false]);
});

test("layerOf with props: a thumbnail stand-in is drawn at the real display size", () => {
  const props0 = props({});
  const t = { center: [0, 0] as [number, number], scale: [1, 1] as [number, number], rotation: 0 };
  const full = layerOf({ transform: t, props: props0, opacity: 1 }, { source: { rgba: new Uint8Array(4) }, width: 1920, height: 1080 }, { width: 1920, height: 1080 });
  const thumb = layerOf({ transform: t, props: props0, opacity: 1 }, { source: { rgba: new Uint8Array(4) }, width: 192, height: 108, rotation: 0, display: { width: 1920, height: 1080 } }, { width: 1920, height: 1080 });
  near(full.scale, [1, 1]);
  near(thumb.scale, [10, 10]);
});

test("attachFx moves the evaluated effects onto their layers and layerOf hands them to the renderer", () => {
  const l = (): { transform: { center: [number, number]; scale: [number, number]; rotation: number }; opacity: number; fx?: LayerFxData } => ({ transform: { center: [0, 0], scale: [1, 1], rotation: 0 }, opacity: 1 });
  const d = attachFx({
    layers: [l(), l()],
    fx: [{ layer: 1, time: 0.5, effects: [{ effect: "overcut.vignette", values: [0.5, 2] }], transition: { effect: "overcut.wipe", progress: 0.25, values: [45] } }],
  });
  assert.equal(d.layers[0]!.fx, undefined);
  const plain = layerOf(d.layers[0]!, { source: { rgba: new Uint8Array(4) }, width: 1, height: 1 });
  assert.equal(plain.effects, undefined);
  assert.equal(plain.transition, undefined);
  const g = layerOf(d.layers[1]!, { source: { rgba: new Uint8Array(4) }, width: 1, height: 1 });
  assert.deepEqual(g.effects, [{ id: "overcut.vignette", params: [0.5, 2], time: 0.5 }]);
  assert.deepEqual(g.transition, { id: "overcut.wipe", progress: 0.25, params: [45], time: 0.5 });
  const { raw, calls } = fakeRaw();
  const r = wrapRenderer(raw, { width: 1, height: 1 });
  r.prepareEffect("overcut.vignette");
  assert.deepEqual(calls, [["prepare", "overcut.vignette"]]);
});
