import test from "node:test";
import assert from "node:assert/strict";
import { ClipStretchCache, duckDepth, needsClipProcessing, segmentGain, type AudioSegment, type DuckSpan, type FrameDescription } from "../../packages/engine-client/src/index";
import { AudioMixer } from "../../packages/engine-client/src/export/audio-mix";
import { mixSegment, mixStretched } from "../../apps/web/src/preview/audioMix";
import { DEFAULT_DUCK_ATTACK, DEFAULT_DUCK_DB, DEFAULT_DUCK_RELEASE, duckOp, mixerStrips } from "../../apps/web/src/mixer/mixerModel";

/**
 * M3 T2-02 ducking and T1-08 noise reduction in the hosts' mixers (`docs/features/mixer.md`, `docs/features/clip-audio.md`): the TypeScript twin of
 * the engine's duck envelope, preview and export mixing the same samples, and the processed-clip cache running the denoiser.
 */

const RATE = 48_000;
/** The engine's fixture (`crates/timeline` evaluate.rs `ducked`): voice at 1-2 s and 3-3.5 s, music 0-5 s, -12 dB, attack 0.15 s, release 0.4 s. */
const SPANS: DuckSpan[] = [{ start: 48_000, end: 96_000 }, { start: 144_000, end: 168_000 }];
const FULL = Math.fround(Math.pow(10, DEFAULT_DUCK_DB / 20));
const music: AudioSegment = {
  track: "a2", clip: "m", media: "music", out_start: 0, len: 240_000, source_start: 0, speed: { num: 1, den: 1 },
  gain: 1, fade_in: 0, fade_out: 0, clip_len: 240_000, clip_source_in: 0, clip_source_len: 0, clip_offset: 0,
  duck: FULL, duck_attack: 7_200, duck_release: 19_200,
};
const db = (g: number) => 20 * Math.log10(g);

test("the duck envelope is the engine's: fully down under the voice, linear-in-dB ramps of the set attack and release", () => {
  const at = (n: number) => db(segmentGain(music, n, SPANS));
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 0.01, `${a} vs ${b}`);
  // the same points `music_ducks_by_the_set_amount_under_the_voice_with_linear_db_ramps` checks in Rust
  near(at(0), 0);
  near(at(40_799), 0);
  near(at(44_400), -6);
  near(at(48_000), -12);
  near(at(95_999), -12);
  near(at(96_000 + 9_599), -6);
  near(at(96_000 + 19_199), 0);
  near(at(125_000), 0);
  near(at(144_000 - 3_600), -6);
  near(at(150_000), -12);
  // exact values where the engine's are exact (f32 products)
  assert.equal(segmentGain(music, 72_000, SPANS), FULL);
  assert.equal(segmentGain(music, 0, SPANS), 1);
  assert.equal(duckDepth(SPANS, 7_200, 19_200, 44_400), 0.5);
  // a segment that starts later in the window reads the window position (out_start + i)
  assert.equal(segmentGain({ ...music, out_start: 70_000 }, 2_000, SPANS), FULL);
  // a plain track, no spans, or no duck fields: the plain envelope
  assert.equal(segmentGain({ ...music, duck: 1 }, 72_000, SPANS), 1);
  assert.equal(segmentGain(music, 72_000, []), 1);
  assert.equal(segmentGain(music, 72_000), 1);
  // attack and release of 0: a step
  assert.equal(duckDepth(SPANS, 0, 0, 47_999), 0);
  assert.equal(duckDepth(SPANS, 0, 0, 48_000), 1);
  assert.equal(duckDepth(SPANS, 0, 0, 96_000), 0);
});

/** A media that reads `src` from sample `start` (both channels the same). */
const mediaOf = (src: Float32Array) => ({
  read: async (start: number, count: number, out: Float32Array[]) => {
    for (const ch of out) { ch.fill(0); ch.set(src.subarray(start, Math.min(src.length, start + count))); }
  },
  close: () => undefined,
});

const sine = (n: number, amp: number, period = 50) => {
  const s = new Float32Array(n);
  for (let i = 0; i < n; i++) s[i] = Math.sin(i / period) * amp;
  return s;
};

const desc = (audio: AudioSegment[], frames: number, duck?: DuckSpan[]): FrameDescription => ({ time: 0, frame: 0, video_time: 0, sample: 0, audio_samples: frames, layers: [], audio, ...(duck ? { duck } : {}) });

test("preview and export duck the music sample for sample the same; the duck section is lower by exactly the set amount", async () => {
  const frames = 240_000;
  const src = sine(frames, 0.4);
  const exported = new Float32Array(frames * 2);
  await new AudioMixer(RATE, async () => mediaOf(src)).mix(desc([music], frames, SPANS), frames, exported);
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  mixSegment(left, right, music, src, 1, 0, undefined, SPANS);
  for (let i = 0; i < frames; i += 7) assert.equal(exported[i], left[i], `sample ${i}`);
  const sLeft = new Float32Array(frames);
  const sRight = new Float32Array(frames);
  mixStretched(sLeft, sRight, music, [src], 0, undefined, SPANS);
  assert.deepEqual(sLeft, left);
  // level of the duck section against the open section (same source, same length): -12 dB +- 0.05
  const rms = (a: Float32Array, from: number, to: number) => { let s = 0; for (let i = from; i < to; i++) s += a[i]! * a[i]!; return Math.sqrt(s / (to - from)); };
  const open = rms(exported, 0, 38_400);
  const ducked = rms(exported, 52_800, 91_200);
  assert.ok(Math.abs(db(ducked / open) - DEFAULT_DUCK_DB) < 0.05, `duck section ${db(ducked / open)} dB`);
});

test("a clip with noise reduction plays its cleaned audio in preview and export alike (denoise before stretch, one cache)", async () => {
  const frames = 48_000;
  const src = sine(frames, 0.3);
  const calls: string[] = [];
  const denoise = (planar: Float32Array[], rate: number, strength: number) => {
    calls.push(`denoise ${rate} ${strength}`);
    return planar.map((c) => c.map((v) => v * 0.5));
  };
  const stretch = (planar: Float32Array[], _rate: number, num: number, den: number) => {
    calls.push(`stretch ${num}/${den}`);
    return planar.map((c) => c.slice(0, Math.ceil((c.length * den) / num)));
  };
  const seg: AudioSegment = { ...music, media: "voice", len: frames, clip_len: frames, clip_source_len: 705_600_000, duck: undefined, duck_attack: undefined, duck_release: undefined, denoise: 0.7 };
  assert.equal(needsClipProcessing(seg), true);
  assert.equal(needsClipProcessing({ ...seg, denoise: 0 }), false);
  assert.equal(needsClipProcessing({ ...seg, denoise: undefined, speed: { num: 2, den: 1 } }), true);

  const exported = new Float32Array(frames * 2);
  await new AudioMixer(RATE, async () => mediaOf(src), undefined, denoise).mix(desc([seg], frames), frames, exported);
  assert.deepEqual(calls, ["denoise 48000 0.7"]);
  for (let i = 0; i < frames; i += 11) assert.ok(Math.abs(exported[i]! - src[i]! * 0.5) < 1e-7, `export ${i}`);

  // the preview reads through the same cache class
  const cache = new ClipStretchCache(RATE, stretch, async (_id, start, count) => [src.slice(start, start + count), src.slice(start, start + count)], 3, denoise);
  const clip = (await cache.get(seg))!;
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  mixStretched(left, right, seg, clip, 0);
  for (let i = 0; i < frames; i += 11) assert.equal(left[i], exported[i], `preview ${i}`);
  // cached: a second read does not clean again; another strength is another entry
  await cache.get(seg);
  assert.equal(calls.length, 2);
  await cache.get({ ...seg, denoise: 0.3 });
  assert.equal(calls.length, 3);
  // with a speed: cleaned first, then stretched
  calls.length = 0;
  await cache.get({ ...seg, speed: { num: 2, den: 1 } });
  assert.deepEqual(calls, ["denoise 48000 0.7", "stretch 2/1"]);
  // nothing to do here: no entry (the mixer reads the source as is)
  assert.equal(await new ClipStretchCache(RATE, undefined, async () => [src], 3, denoise).get({ ...seg, denoise: 0 }), null);
  assert.equal(await new ClipStretchCache(RATE, undefined, async () => [src]).get({ ...seg, speed: { num: 2, den: 1 } }), null);
});

test("mixer strips show the duck and the strip's switch sends the default (-12 dB, 0.15 s, 0.4 s), keeps ramps on a new depth, and clears", () => {
  assert.equal(DEFAULT_DUCK_ATTACK, 705_600_000 * 0.15);
  assert.equal(DEFAULT_DUCK_RELEASE, 705_600_000 * 0.4);
  assert.deepEqual(duckOp("t", -12), { op: "set_track_props", track: "t", duck: { amount_db: -12, attack: DEFAULT_DUCK_ATTACK, release: DEFAULT_DUCK_RELEASE } });
  const was = { amount_db: -12, attack: 1, release: 2 };
  assert.deepEqual(duckOp("t", -18, was), { op: "set_track_props", track: "t", duck: { amount_db: -18, attack: 1, release: 2 } });
  assert.deepEqual(duckOp("t", null, was), { op: "set_track_props", track: "t", duck: null });
  const project = { sequences: [{ tracks: [
    { id: "a1", kind: "audio", name: "A1", muted: false, locked: false, clips: [] },
    { id: "a2", kind: "audio", name: "A2", muted: false, locked: false, clips: [], duck: was },
  ] }] } as unknown as Parameters<typeof mixerStrips>[0];
  const strips = mixerStrips(project);
  assert.equal(strips[0]!.duck, null);
  assert.deepEqual(strips[1]!.duck, was);
});
