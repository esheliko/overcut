import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { FX_BAR, decodePng, fxReport, isNoAdapter, judgeGold, judgePerf, maxDiff, perfStats } from "../../apps/web/src/diagnostics/fxCheck";
import { readPng } from "../smoke/png-read";

const PNG = "crates/render/tests/golden/fx_in_photo.png";

test("the in-app PNG decoder gives the same pixels as the test reader (no premultiplication)", async () => {
  const want = readPng(PNG);
  const got = await decodePng(new Uint8Array(readFileSync(PNG)));
  assert.deepEqual([got.width, got.height], [want.width, want.height]);
  assert.equal(maxDiff(got.rgba, want.rgba), 0);
});

test("perf stats: fps, p95 and dropped frames from display timestamps", () => {
  const times = [0];
  for (let i = 1; i <= 100; i++) times.push(times[i - 1]! + (i % 20 === 0 ? 50 : 16.67)); // five slow frames
  const s = perfStats(times, times.map(() => 2));
  assert.equal(s.frames, 101);
  assert.equal(s.dropped, 5);
  assert.ok(Math.abs(s.p50 - 16.7) < 0.5);
  assert.equal(s.submitP95, 2);
  assert.equal(judgePerf({ fps: 60, targetFps: 60, errors: 0 }), "pass");
  assert.equal(judgePerf({ fps: 40, targetFps: 60, errors: 0 }), "fail");
  assert.equal(judgePerf({ fps: 60, targetFps: 60, errors: 1 }), "fail");
});

test("gold verdict is 2/255 and the report names the worst scene and over-tolerance ones", () => {
  const g = { backend: "webgl2", adapter: "GPU X", accum: "float16", errors: 0, firstMs: 10, steadyMs: 1, scenes: [{ name: "a", max: 1 }, { name: "b", max: FX_BAR.tolerance + 1 }] };
  assert.equal(judgeGold(g), "fail");
  assert.equal(judgeGold({ ...g, scenes: [{ name: "a", max: 2 }] }), "pass");
  const text = fxReport(null, [g, { ...g, backend: "webgpu", scenes: [], error: "no adapter" }], { ua: "UA", cores: 8, webgpu: true }, { name: "OverCut", version: "1" });
  assert.ok(text.includes("GOLD webgl2 fail: 2 scenes, worst b 3/255, 1 over 2/255"));
  assert.ok(text.includes("over: b 3"));
  assert.ok(text.includes("GOLD webgpu fail: no adapter"));
});

test("the report carries the masked run on its own line with what the masks cost", () => {
  const run = { backend: "webgl2", adapter: "GPU X", accum: "float16", width: 1920, height: 1080, seconds: 10, frames: 600, fps: 60, p50: 16.7, p95: 17, max: 20, dropped: 0, submitP95: 1, errors: 0, targetFps: 60, coarse: false, masked: false };
  const text = fxReport(run, [], { ua: "UA", cores: 8, webgpu: true }, { name: "OverCut", version: "1" }, { ...run, masked: true, fps: 45, p95: 25 });
  assert.ok(text.includes("PERF-MASKS fail: 45 fps"));
  assert.ok(text.includes("masks cost: 25 % of the fps, p95 17 -> 25 ms"));
});

test("a backend with no adapter on the device is skipped, not failed; a backend that started and failed still fails", () => {
  const skipped = { backend: "webgpu", adapter: "", accum: "", errors: 0, firstMs: 0, steadyMs: 0, scenes: [], skipped: "No WebGPU on this device" };
  assert.equal(judgeGold(skipped), "skip");
  assert.equal(judgeGold({ ...skipped, skipped: undefined, error: "device lost" }), "fail");
  const text = fxReport(null, [skipped], { ua: "UA", cores: 8, webgpu: true }, { name: "OverCut", version: "1" });
  assert.ok(text.includes("GOLD webgpu skip: No WebGPU on this device"));
  // the error a phone pasted (Chrome 158, Samsung Xclipse 940): wgpu found no WebGPU adapter
  assert.ok(isNoAdapter("No suitable graphics adapter found; noop not requested, vulkan not requested, metal not requested, dx12 not requested, gl not requested, webgpu found no adapters"));
  assert.ok(!isNoAdapter("Validation error: shader failed to compile"));
});
