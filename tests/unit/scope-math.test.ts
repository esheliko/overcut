import assert from "node:assert/strict";
import { test } from "node:test";
import { CLIP_HIGH, LEVELS, VEC, chroma709, computeScopes, paradeTint, renderDensity, summarise } from "../../apps/web/src/scopes/scopeMath";

const solid = (w: number, h: number, rgb: [number, number, number]): Uint8ClampedArray => {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { d[i * 4] = rgb[0]; d[i * 4 + 1] = rgb[1]; d[i * 4 + 2] = rgb[2]; d[i * 4 + 3] = 255; }
  return d;
};

test("pure red: one luma row (54), chroma at the red target, only the red histogram at 255", () => {
    const s = computeScopes(solid(8, 4, [255, 0, 0]), 8, 4);
    const row = 255 - 54; // 0.2126 * 255 = 54.2
    for (let x = 0; x < 8; x++) assert.equal(s.waveform[row * 8 + x], 4);
    assert.equal(s.hist.r[255], 32);
    assert.equal(s.hist.g[0], 32);
    assert.equal(s.hist.b[0], 32);
    const { cb, cr } = chroma709(255, 0, 0);
    assert.ok(cb < 0);
    assert.ok(Math.abs((cr) - (0.5)) < 5e-06);
    const vx = Math.floor((cb + 0.5) * VEC + 1e-6), vy = Math.floor((0.5 - cr) * VEC + 1e-6);
    assert.equal(s.vector[Math.min(VEC - 1, vy) * VEC + vx], 32);
    assert.ok(Math.abs((s.stats.meanSaturation) - (1)) < 5e-06);
    assert.equal(s.stats.highlightsClipped, 0);
  });

test("a grey ramp: a straight diagonal waveform, a flat histogram, no colour", () => {
    const w = 256, h = 2;
    const d = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) { const v = i % w; d.set([v, v, v, 255], i * 4); }
    const s = computeScopes(d, w, h);
    for (let x = 0; x < w; x++) assert.equal(s.waveform[(255 - x) * w + x], 2);
    for (let v = 0; v < 256; v++) { assert.equal(s.hist.luma[v], 2); assert.equal(s.hist.r[v], 2); }
    // every grey sits at the centre of the vectorscope
    const centre = (VEC / 2) * VEC + VEC / 2;
    assert.equal(s.vector[centre], w * h);
    assert.equal(s.stats.meanSaturation, 0);
    assert.ok(Math.abs((s.stats.meanLuma) - (0.5)) < 0.005);
    assert.equal(s.stats.minLuma, 0);
    assert.equal(s.stats.maxLuma, 255);
    // 3 codes of 256 at the top (253..255) and at the bottom (0..2)
    assert.ok(Math.abs((s.stats.highlightsClipped) - (3 / 256)) < 5e-06);
    assert.ok(Math.abs((s.stats.shadowsCrushed) - (3 / 256)) < 5e-06);
  });

test("full-range white: every pixel clipped, top row of the waveform, centre of the vectorscope", () => {
    const s = computeScopes(solid(16, 9, [255, 255, 255]), 16, 9);
    assert.equal(s.stats.highlightsClipped, 1);
    assert.equal(s.stats.shadowsCrushed, 0);
    assert.ok(Math.abs((s.stats.meanLuma) - (1)) < 0.0005);
    for (let x = 0; x < 16; x++) assert.equal(s.waveform[x], 9);
    assert.equal(s.hist.luma[255], 144);
    assert.equal(s.vector[(VEC / 2) * VEC + VEC / 2], 144);
    assert.deepEqual(summarise(s.stats), { highlights: 100, shadows: 0, brightness: 100, saturation: 0 });
    assert.ok(CLIP_HIGH <= 255);
  });

test("black and transparent frames are all shadows; a few clipped pixels still show as at least 1%", () => {
    const t = computeScopes(new Uint8ClampedArray(4 * 4 * 4), 4, 4); // alpha 0
    assert.equal(t.stats.shadowsCrushed, 1);
    assert.equal(t.stats.maxLuma, 0);
    const d = solid(100, 100, [10, 10, 10]);
    d.set([255, 255, 255, 255], 0);
    const s = computeScopes(d, 100, 100);
    assert.ok(Math.abs((s.stats.highlightsClipped) - (0.0001)) < 5e-07);
    assert.equal(summarise(s.stats).highlights, 1);
  });

test("renders density into a reused buffer: empty cells clear, busy cells are brighter", () => {
    const counts = new Uint16Array([0, 1, 64, 0]);
    const out = new Uint8ClampedArray(16).fill(9);
    renderDensity(counts, 2, 2, out);
    assert.equal(out[3], 0);
    assert.ok(out[7]! > 0);
    assert.ok(out[11]! > out[7]!);
    assert.equal(out[15], 0);
    assert.equal(LEVELS, 256);
  });

test("CI-01 RGB parade: each channel is its own waveform, side by side", () => {
  const w = 4, h = 2;
  const s = computeScopes(solid(w, h, [255, 128, 0]), w, h);
  assert.equal(s.parade.length, 3 * w * LEVELS);
  for (let x = 0; x < w; x++) {
    assert.equal(s.parade[x], h, "red 255 on the top row of the red third");
    assert.equal(s.parade[(255 - 128) * 3 * w + w + x], h, "green 128");
    assert.equal(s.parade[255 * 3 * w + 2 * w + x], h, "blue 0 on the bottom row of the blue third");
  }
  let total = 0;
  for (const c of s.parade) total += c;
  assert.equal(total, 3 * w * h, "every pixel counted once per channel");
  assert.deepEqual([paradeTint(12)(0), paradeTint(12)(5), paradeTint(12)(11)].map((c) => c.indexOf(Math.max(...c))), [0, 1, 2]);
});
