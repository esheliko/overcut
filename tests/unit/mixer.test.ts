import test from "node:test";
import assert from "node:assert/strict";
import { segmentGain, trackGainLinear, type AudioSegment, type Project } from "../../packages/engine-client/src/index";
import { AudioMixer } from "../../packages/engine-client/src/export/audio-mix";
import { mixSegment, trackPeakSlot, TRACK_PEAK_BLOCK, type TrackPeaks } from "../../apps/web/src/preview/audioMix";
import { BLOCK, TrackMeterTap } from "../../apps/web/src/audio/trackMeters";
import { clampDb, formatDb, gainOp, meterFraction, mixerStrips, parseDb, MIN_TRACK_GAIN_DB, MAX_TRACK_GAIN_DB } from "../../apps/web/src/mixer/mixerModel";

/** `app_model::track_gain_linear` (f32) at the values the Rust tests pin. */
test("trackGainLinear is the engine's 10^(dB/20), 0 at -inf", () => {
  assert.equal(trackGainLinear(0), 1);
  assert.ok(Math.abs(trackGainLinear(-12) - 0.251_188_64) < 1e-7);
  assert.ok(Math.abs(trackGainLinear(12) - 3.981_071_7) < 1e-6);
  assert.equal(trackGainLinear(MIN_TRACK_GAIN_DB), 0);
  assert.equal(trackGainLinear(-200), 0);
});

test("mixer strips: the audio tracks in order, with gain, Mute, Solo and whether each is heard", () => {
  const tr = (id: string, kind: string, extra: object = {}) => ({ id, kind, name: id, muted: false, locked: false, clips: [], ...extra });
  const project = { sequences: [{ tracks: [tr("V1", "video"), tr("A1", "audio", { gain_db: -6 }), tr("A2", "audio", { solo: true }), tr("A3", "audio", { muted: true })] }] } as unknown as Project;
  const s = mixerStrips(project);
  assert.deepEqual(s.map((x) => [x.name, x.gainDb, x.live]), [["A1", -6, false], ["A2", 0, true], ["A3", 0, false]]);
  assert.deepEqual(mixerStrips(null), []);
});

test("M5 lane N (M5A-14): each strip says in plain words what its track holds", () => {
  const tr = (id: string, clips: object[]) => ({ id, kind: "audio", name: id, muted: false, locked: false, clips });
  const project = { media: [{ id: "m1", name: "beach.mp4" }, { id: "m2", name: "song.mp3" }, { id: "m3", name: "Voice-over 1.wav" }],
    sequences: [{ tracks: [tr("A1", [{ media: "m1", link: "l1" }]), tr("A2", [{ media: "m2" }]), tr("A3", [{ media: "m3" }]), tr("A4", []), tr("A5", [{ media: "m1", link: "l2" }, { media: "m2" }])] }] } as unknown as Project;
  assert.deepEqual(mixerStrips(project).map((x) => x.holds), ["video", "music", "voice", null, null]);
});

test("dB field and fader values: clamp, unity snap, readout and typing", () => {
  assert.equal(clampDb(20), MAX_TRACK_GAIN_DB);
  assert.equal(clampDb(-99), MIN_TRACK_GAIN_DB);
  assert.equal(clampDb(Number.NaN), 0);
  assert.equal(clampDb(-12.04), -12);
  assert.equal(clampDb(0.5, true), 0);
  assert.equal(clampDb(0.5), 0.5);
  assert.equal(formatDb(0), "0.0 dB");
  assert.equal(formatDb(-12), "−12.0 dB");
  assert.equal(formatDb(3.5), "+3.5 dB");
  assert.equal(formatDb(MIN_TRACK_GAIN_DB), "-∞ dB");
  assert.equal(parseDb("-12"), -12);
  assert.equal(parseDb("−6,5 dB"), -6.5);
  assert.equal(parseDb("+3"), 3);
  assert.equal(parseDb("-inf"), MIN_TRACK_GAIN_DB);
  assert.equal(parseDb("40"), MAX_TRACK_GAIN_DB);
  assert.equal(parseDb("loud"), null);
  assert.equal(parseDb(""), null);
  assert.deepEqual(gainOp("t", -12.04), { op: "set_track_props", track: "t", gain_db: -12 });
  assert.equal(meterFraction(-60), 0);
  assert.equal(meterFraction(-30), 0.5);
  assert.equal(meterFraction(3), 1);
});

/** Preview/export parity (like `clip-audio.md`): a segment of a track at -12 dB comes out the same, sample for sample, and 12 dB down. */
test("preview and export apply the same track gain: identical samples, 12 dB under the same clip at 0 dB", async () => {
  const frames = 48_000;
  const src = new Float32Array(frames);
  for (let i = 0; i < frames; i++) src[i] = Math.sin(i / 40) * 0.5;
  const media = { read: async (_s: number, count: number, out: Float32Array[]) => { for (const ch of out) ch.set(src.subarray(0, count)); }, close: () => undefined };
  // What `evaluate` puts on a segment of a 1 s clip at volume 0.8 on a track at -12 dB (evaluate.rs `the_track_gain_scales_every_segment`).
  const seg = (db: number): AudioSegment => ({
    track: "a2", clip: "c", media: "m", out_start: 0, len: frames, source_start: 0, speed: { num: 1, den: 1 },
    gain: Math.fround(0.8 * trackGainLinear(db)), fade_in: 2400, fade_out: 4800, clip_len: frames, clip_source_in: 0, clip_source_len: 0, clip_offset: 0,
  });
  const exportOf = async (s: AudioSegment) => {
    const out = new Float32Array(frames * 2);
    await new AudioMixer(48_000, async () => media).mix({ time: 0, frame: 0, video_time: 0, sample: 0, audio_samples: frames, layers: [], audio: [s] }, frames, out);
    return out;
  };
  const exported = await exportOf(seg(-12));
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  const peaks: TrackPeaks = {};
  mixSegment(left, right, seg(-12), src, 1, 0, trackPeakSlot(peaks, "a2", frames));
  for (let i = 0; i < frames; i++) {
    assert.equal(left[i], exported[i], `left ${i}`);
    assert.equal(right[i], exported[frames + i], `right ${i}`);
  }
  const unity = await exportOf(seg(0));
  const rms = (b: Float32Array) => Math.sqrt(b.reduce((s, v) => s + v * v, 0) / b.length);
  const drop = 20 * Math.log10(rms(exported) / rms(unity));
  assert.ok(Math.abs(drop + 12) < 0.01, `drop ${drop}`);
  // The per-track peaks are the post-fader level of that track, block by block.
  const p = peaks["a2"]!;
  assert.equal(p.length, frames / TRACK_PEAK_BLOCK);
  let max = 0;
  for (let i = 24_000; i < 24_000 + TRACK_PEAK_BLOCK; i++) max = Math.max(max, Math.abs(left[i]!));
  assert.equal(p[24_000 / TRACK_PEAK_BLOCK], max);
  assert.equal(segmentGain(seg(MIN_TRACK_GAIN_DB), 30_000), 0);
});

test("track meters follow what is heard: blocks up to now, hold and fall, cut drops unheard sound, the limiter's reduction", () => {
  const rate = 48_000;
  const tap = new TrackMeterTap(rate);
  assert.equal(BLOCK, TRACK_PEAK_BLOCK);
  const n = rate / 5; // one 0.2 s chunk
  const blocks = n / BLOCK;
  const a = new Float32Array(blocks).fill(0.5); // -6 dBFS
  const b = new Float32Array(blocks).fill(0.05); // -26 dBFS
  b[blocks - 1] = 1; // a spike in the last block, not heard yet at 0.1 s
  tap.add({ a, b }, 10, 3, n);
  let r = tap.read(10.1);
  assert.ok(Math.abs(r.levels.get("a")!.peak - -6.02) < 0.01);
  assert.ok(Math.abs(r.levels.get("b")!.peak - -26.02) < 0.01, "the spike is not heard yet");
  assert.equal(r.reductionDb, 3);
  assert.ok(r.active);
  r = tap.read(10.25);
  assert.equal(r.levels.get("b")!.peak, 0, "now it is");
  // nothing more: the bars fall at 24 dB/s and the hold stays 1.5 s
  r = tap.read(10.75);
  assert.ok(Math.abs(r.levels.get("b")!.peak - -12) < 0.01);
  assert.equal(r.levels.get("b")!.hold, 0);
  r = tap.read(15);
  assert.equal(r.levels.get("b")!.peak, -Infinity);
  assert.equal(r.reductionDb, 0);
  assert.ok(!r.active);
  // sound scheduled from 20 s is replaced by an edit at 20.2 s: the second chunk is never read
  tap.add({ a: new Float32Array(blocks).fill(0.1) }, 20, 0, n);
  tap.add({ a: new Float32Array(blocks).fill(0.9) }, 20.2, 0, n);
  tap.cut(20.2);
  r = tap.read(20.5);
  assert.ok(r.levels.get("a")!.peak < -19);
});
