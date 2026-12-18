import test from "node:test";
import assert from "node:assert/strict";
import { fromDb, measure } from "../../packages/engine-client/src/audio-loudness";
import { runExport, type ExportEnv } from "../../packages/engine-client/src/export/pipeline";
import type { ExportPlan } from "../../packages/engine-client/src/export/plan";
import type { ExportProgress } from "../../packages/engine-client/src/export/types";
import { LOSSY_CEILING_DB } from "../../packages/engine-client/src/export/loudness";

const RATE = 48_000;

/** The fixture mix of `crates/audio/src/limiter.rs` (`fixture_mix`): a -30 dBFS bed, -6 dBFS clicks every 0.5 s, a noise swell. ~-27.6 LUFS. */
function fixtureMix(seconds: number): [Float32Array, Float32Array] {
  const n = RATE * seconds;
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  let seed = 1;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const bed = fromDb(-30) * Math.sin(2 * Math.PI * 220 * t);
    const k = i % (RATE / 2);
    const click = k < 480 ? fromDb(-6) * (1 - k / 480) * Math.sin(2 * Math.PI * 80 * t) : 0;
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    const noise = ((seed >>> 8) / (1 << 24) - 0.5) * 2;
    const swell = t >= 2 && t < 5 ? fromDb(-26) * noise * Math.sin(((t - 2) * Math.PI) / 3) : 0;
    l[i] = bed + click + swell;
    r[i] = bed * 0.8 + click + swell * 0.5;
  }
  return [l, r];
}

/** Runs the real export loop over the fixture mix (a fake encoder that keeps the PCM it is handed) with the given master settings. */
async function exportMix(master: ExportEnv<{ close(): void }>["master"], src = fixtureMix(8)) {
  const [ml, mr] = src;
  const plan = { width: 2, height: 2, fpsNum: 30, fpsDen: 1, sampleRate: RATE, startFrame: 0, totalFrames: (ml.length / RATE) * 30, totalSamples: ml.length, keyframeEvery: 60 } as ExportPlan;
  const outL = new Float32Array(plan.totalSamples);
  const outR = new Float32Array(plan.totalSamples);
  const phases: ExportProgress["phase"][] = [];
  let t = 0;
  const env: ExportEnv<{ close(): void }> = {
    plan,
    evaluate: (ticks, n) => ({ time: ticks, frame: 0, video_time: ticks, sample: Math.round((ticks * RATE) / 705_600_000), audio_samples: n, layers: [], audio: [] }),
    render: async () => ({ close: () => undefined }),
    mix: async (desc, frames, out) => {
      for (let i = 0; i < frames; i++) {
        out[i] = ml[desc.sample + i] ?? 0;
        out[frames + i] = mr[desc.sample + i] ?? 0;
      }
    },
    video: { encode: () => undefined, ready: async () => undefined, flush: async () => undefined },
    audio: {
      encode: (planar, frames, start) => {
        outL.set(planar.subarray(0, frames), start);
        outR.set(planar.subarray(frames, frames * 2), start);
      },
      ready: async () => undefined,
      flush: async () => undefined,
    },
    finish: async () => ({ fileBytes: 1 }),
    abort: async () => undefined,
    now: () => (t += 1),
    peakQueue: () => 0,
    master,
  };
  const r = await runExport(env, new AbortController().signal, (p) => { if (phases.at(-1) !== p.phase) phases.push(p.phase); });
  return { r, out: measure(outL, outR, RATE), outL, src: ml, phases };
}

test("T1-09 acceptance: the fixture mix exported with Normalize loudness lands at -14 LUFS +-1 with true peak <= -1 dBTP", async () => {
  const { r, out, phases } = await exportMix({ loudness: { target: -14 } });
  assert.ok(Math.abs(out.integrated - -14) <= 1, `${out.integrated} LUFS`);
  assert.ok(out.truePeakDb <= -1, `${out.truePeakDb} dBTP`);
  assert.ok(r.loudness, "the report says what was done");
  assert.ok(Math.abs(r.loudness.measured! - -27.593334979273184) < 0.01, String(r.loudness.measured)); // the Rust measure of the same mix
  assert.equal(r.loudness.passes, 2, "the clicks go over the ceiling at +13.6 dB: the limiter's loss is measured and made up");
  assert.deepEqual(phases.slice(0, 2), ["measuring", "encoding"]);
});

test("each target lands within 1 LU; a quiet target turns a loud mix down", async () => {
  const loud = fixtureMix(8).map((c) => c.map((v) => v * 4)) as [Float32Array, Float32Array];
  for (const target of [-16, -23]) {
    const { out } = await exportMix({ loudness: { target } }, loud);
    assert.ok(Math.abs(out.integrated - target) <= 1, `${target}: ${out.integrated}`);
    assert.ok(out.truePeakDb <= -1);
  }
});

test("without normalization the limiter is still on: overs stop at -1 dBTP and the quiet bed comes back to the mix", async () => {
  const src = fixtureMix(8).map((c) => c.map((v) => v * 3)) as [Float32Array, Float32Array]; // clicks at +3.5 dBFS
  const { out, outL, r } = await exportMix(undefined, src);
  assert.equal(r.loudness, undefined);
  assert.ok(out.truePeakDb <= -1, String(out.truePeakDb));
  // between two clicks, 6 release time constants on, the bed is the mix again to within 0.5 % (aligned: no look-ahead delay in the file)
  for (let i = 18_000; i < 23_000; i++) assert.ok(Math.abs(outL[i]! - src[0][i]!) <= 5e-3 * Math.abs(src[0][i]!) + 1e-6, `sample ${i}: ${outL[i]} vs ${src[0][i]}`);
  // limiter off: the old hard clip at full scale
  const off = await exportMix({ limiter: false }, src);
  assert.ok(off.out.samplePeakDb <= 0 && off.out.samplePeakDb > -0.01);
});

test("silence: normalization measures nothing and adds no gain", async () => {
  const z = new Float32Array(RATE * 2);
  const { r, out } = await exportMix({ loudness: { target: -14 } }, [z, z]);
  assert.equal(r.loudness?.gainDb, 0);
  assert.equal(r.loudness?.measured, null);
  assert.equal(out.integrated, -Infinity);
});

test("lane AP: sound headed for AAC or Opus keeps 0.5 dB more headroom (the encoder overshoots), with or without normalization", async () => {
  assert.equal(LOSSY_CEILING_DB, -1.5);
  const loud = fixtureMix(8).map((c) => c.map((v) => v * 3)) as [Float32Array, Float32Array];
  const plain = await exportMix({ ceilingDb: LOSSY_CEILING_DB }, loud);
  assert.ok(plain.out.truePeakDb <= LOSSY_CEILING_DB + 0.05, `limiter only: ${plain.out.truePeakDb} dBTP`);
  const norm = await exportMix({ loudness: { target: -14 }, ceilingDb: LOSSY_CEILING_DB });
  assert.ok(norm.out.truePeakDb <= LOSSY_CEILING_DB + 0.05, `normalized: ${norm.out.truePeakDb} dBTP`);
  assert.ok(Math.abs(norm.out.integrated - -14) <= 1, `${norm.out.integrated} LUFS`);
  const lossless = await exportMix({ loudness: { target: -14 } });
  assert.ok(lossless.out.truePeakDb > LOSSY_CEILING_DB + 0.2, `a lossless file still fills up to -1 dBTP: ${lossless.out.truePeakDb}`);
});
