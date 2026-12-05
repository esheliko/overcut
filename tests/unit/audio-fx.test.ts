import test from "node:test";
import assert from "node:assert/strict";
import { ClipStretchCache, needsClipProcessing, segmentFx, type AudioFx, type AudioSegment, type FxStep, type FrameDescription, type Project } from "../../packages/engine-client/src/index";
import { AudioMixer } from "../../packages/engine-client/src/export/audio-mix";
import { mixStretched } from "../../apps/web/src/preview/audioMix";
import { AUDIO_PRESETS, audioOf, audioOp, clampAudio, isSame } from "../../apps/web/src/inspector/audioModel";
import { fxOp, mixerStrips } from "../../apps/web/src/mixer/mixerModel";

/**
 * M3 T2-03 sound presets in the hosts (`docs/features/clip-audio.md`, `docs/features/mixer.md`): the clip model keeps a preset across volume and
 * fade edits, the mixer strip sends the track's, and preview and export play the same processed samples through one cache (denoise, then the
 * clip's preset, then the track's, then the stretch). The DSP itself is tested in Rust (`app_audio::fx`).
 */

const RATE = 48_000;
const TICKS = 705_600_000;
const seg0: AudioSegment = {
  track: "a1", clip: "c", media: "voice", out_start: 0, len: 48_000, source_start: 0, speed: { num: 1, den: 1 },
  gain: 1, fade_in: 0, fade_out: 0, clip_len: 48_000, clip_source_in: 0, clip_source_len: TICKS, clip_offset: 0,
};
const sine = (n: number, amp: number) => Float32Array.from({ length: n }, (_, i) => Math.sin(i / 40) * amp);
const mediaOf = (src: Float32Array) => ({
  read: async (start: number, count: number, out: Float32Array[]) => {
    for (const ch of out) { ch.fill(0); ch.set(src.subarray(start, Math.min(src.length, start + count))); }
  },
  close: () => undefined,
});
const desc = (audio: AudioSegment[], frames: number): FrameDescription => ({ time: 0, frame: 0, video_time: 0, sample: 0, audio_samples: frames, layers: [], audio });

test("a segment needs processing for its own or its track's preset; amount 0 is none; the chain is clip first", () => {
  const clip: AudioFx = { preset: "remove_hum", amount: 0.5 };
  const track: AudioFx = { preset: "podcast", amount: 1 };
  assert.equal(needsClipProcessing(seg0), false);
  assert.equal(needsClipProcessing({ ...seg0, fx: clip }), true);
  assert.equal(needsClipProcessing({ ...seg0, track_fx: track }), true);
  assert.equal(needsClipProcessing({ ...seg0, fx: { preset: "gate", amount: 0 } }), false);
  assert.deepEqual(segmentFx({ fx: clip, track_fx: track }), [clip, track]);
  assert.deepEqual(segmentFx({ track_fx: track }), [track]);
});

test("preview and export play the same preset-processed samples; denoise first, then the presets, then the stretch; cached per preset", async () => {
  const frames = 48_000;
  const src = sine(frames, 0.4);
  const calls: string[] = [];
  const denoise = (planar: Float32Array[]) => { calls.push("denoise"); return planar.map((c) => c.map((v) => v * 0.5)); };
  const fx = (planar: Float32Array[], rate: number, chain: FxStep[]) => {
    calls.push(`fx ${rate} ${chain.map((f) => `${"preset" in f ? f.preset : f.effect}@${f.amount}`).join(",")}`);
    return planar.map((c) => c.map((v) => v * 0.25));
  };
  const stretch = (planar: Float32Array[], _r: number, num: number, den: number) => { calls.push(`stretch ${num}/${den}`); return planar.map((c) => c.slice(0, Math.ceil((c.length * den) / num))); };
  const seg: AudioSegment = { ...seg0, fx: { preset: "voice_clarity", amount: 0.8 }, track_fx: { preset: "podcast", amount: 1 } };

  const exported = new Float32Array(frames * 2);
  await new AudioMixer(RATE, async () => mediaOf(src), undefined, undefined, fx).mix(desc([seg], frames), frames, exported);
  assert.deepEqual(calls, ["fx 48000 voice_clarity@0.8,podcast@1"]);
  for (let i = 0; i < frames; i += 13) assert.ok(Math.abs(exported[i]! - src[i]! * 0.25) < 1e-7, `export ${i}`);

  const cache = new ClipStretchCache(RATE, stretch, async (_id, start, count) => [src.slice(start, start + count), src.slice(start, start + count)], 3, denoise, fx);
  const clip = (await cache.get(seg))!;
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  mixStretched(left, right, seg, clip, 0);
  for (let i = 0; i < frames; i += 13) assert.equal(left[i], exported[i], `preview ${i}`);
  await cache.get(seg);
  assert.equal(calls.length, 2, "cached");
  await cache.get({ ...seg, track_fx: { preset: "podcast", amount: 0.5 } });
  assert.equal(calls.length, 3, "another amount is another entry");
  calls.length = 0;
  await cache.get({ ...seg, denoise: 0.6, speed: { num: 2, den: 1 } });
  assert.deepEqual(calls, ["denoise", "fx 48000 voice_clarity@0.8,podcast@1", "stretch 2/1"]);
  // no processor: the mixer reads the source as is
  assert.equal(await new ClipStretchCache(RATE, undefined, async () => [src]).get(seg), null);
});

test("the clip model keeps the preset across volume, fade and mute edits, clamps the amount and clears with null", () => {
  const clip = { id: "c", media: "m", start: 0, source_in: 0, duration: 10 * TICKS, speed: { num: 1, den: 1 }, audio: { volume: 0.8, fx: { preset: "warm_voice" as const, amount: 0.6 } } };
  const v = audioOf(clip);
  assert.deepEqual(v.fx, { preset: "warm_voice", amount: 0.6 });
  // a volume edit from the timeline's line (which does not know about presets) keeps it
  const op = audioOp(clip, { volume: 0.5, fadeIn: 0, fadeOut: 0 }) as unknown as { audio: { volume: number; fx?: AudioFx } };
  assert.deepEqual(op.audio, { volume: 0.5, fade_in: 0, fade_out: 0, fx: { preset: "warm_voice", amount: 0.6 } });
  // the Details picker sets, clamps and clears
  assert.deepEqual(clampAudio({ ...v, fx: { preset: "gate", amount: 1.7 } }, clip.duration).fx, { preset: "gate", amount: 1 });
  assert.deepEqual(clampAudio({ ...v, fx: { preset: "gate", amount: Number.NaN } }, clip.duration).fx, { preset: "gate", amount: 1 });
  const cleared = audioOp(clip, { ...v, fx: null }) as unknown as { audio: Record<string, unknown> };
  assert.equal("fx" in cleared.audio, false, "a cleared preset is not written");
  assert.equal(isSame(v, { ...v, fx: { preset: "warm_voice", amount: 0.5 } }), false);
  assert.equal(isSame(v, audioOf(clip)), true);
  assert.deepEqual([...AUDIO_PRESETS], ["voice_clarity", "warm_voice", "podcast", "music_bed", "remove_hum", "gate"]);
});

test("a mixer strip shows its track's preset; the strip sends set and clear", () => {
  const project = { sequences: [{ tracks: [{ id: "a1", kind: "audio", name: "A1", muted: false, locked: false, clips: [], fx: { preset: "music_bed", amount: 0.75 } }, { id: "a2", kind: "audio", name: "A2", muted: false, locked: false, clips: [] }] }] } as unknown as Project;
  const strips = mixerStrips(project);
  assert.deepEqual(strips.map((s) => s.fx), [{ preset: "music_bed", amount: 0.75 }, null]);
  assert.deepEqual(fxOp("a2", "podcast"), { op: "set_track_props", track: "a2", fx: { preset: "podcast", amount: 1 } });
  assert.deepEqual(fxOp("a2", "podcast", 0.333), { op: "set_track_props", track: "a2", fx: { preset: "podcast", amount: 0.33 } });
  assert.deepEqual(fxOp("a1", null), { op: "set_track_props", track: "a1", fx: null });
});

test("voice effect (M3 T3-04): picked, clamped, kept across a volume edit, cleared with null", () => {
  const c = { id: "c", media: "m", start: 0, source_in: 0, duration: 10 * 705_600_000, audio: { voice: { effect: "hall", amount: 0.4 } } } as unknown as Parameters<typeof audioOp>[0];
  assert.deepEqual(audioOf(c).voice, { effect: "hall", amount: 0.4 });
  const keep = audioOp(c, { ...audioOf(c), voice: undefined, volume: 0.5 }) as { audio: { volume: number; voice?: unknown } };
  assert.deepEqual(keep.audio.voice, { effect: "hall", amount: 0.4 });
  assert.equal(keep.audio.volume, 0.5);
  assert.deepEqual(clampAudio({ volume: 1, fadeIn: 0, fadeOut: 0, voice: { effect: "robot", amount: 1.7 } }, 705_600_000).voice, { effect: "robot", amount: 1 });
  assert.equal((audioOp(c, { ...audioOf(c), voice: null }) as { audio: { voice?: unknown } }).audio.voice, undefined);
  assert.ok(!isSame(audioOf(c), { ...audioOf(c), voice: { effect: "hall", amount: 0.5 } }));
});
