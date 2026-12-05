import test from "node:test";
import assert from "node:assert/strict";
import { fromDb, measure } from "../../packages/engine-client/src/audio-loudness";
import { FLAC_BLOCK, FlacEncoder, flacHeader, toInt16 } from "../../packages/engine-client/src/export/flac";
import { audioOnlyEnv, createLosslessWriter, type ByteSink } from "../../packages/engine-client/src/export/audio-export";
import { probeAudioFormats, sequenceHasPicture } from "../../packages/engine-client/src/export/audio-formats";
import { runExport } from "../../packages/engine-client/src/export/pipeline";
import type { ExportPlan } from "../../packages/engine-client/src/export/plan";
import type { FrameDescription, Project, Sequence } from "../../packages/engine-client/src";
import { audioDefaults, audioEstimateBytes, buildAudioSettings, jobLabel, type Source } from "../../apps/web/src/export/model";

const RATE = 48_000;

/** A reader for the FLAC subset our encoder writes (fixed predictors, constant, verbatim; Rice; stereo modes): an independent check of the bitstream. */
function decodeFlac(bytes: Uint8Array): { rate: number; total: number; left: Int16Array; right: Int16Array } {
  let pos = 0;
  const bit = (): number => (bytes[pos >> 3]! >> (7 - (pos++ & 7))) & 1;
  const bits = (n: number): number => { let v = 0; for (let i = 0; i < n; i++) v = v * 2 + bit(); return v; };
  const signed = (n: number): number => { const v = bits(n); return v >= 2 ** (n - 1) ? v - 2 ** n : v; };
  assert.equal(String.fromCharCode(...bytes.subarray(0, 4)), "fLaC");
  pos = 32;
  assert.equal(bits(1), 1); // last metadata block
  assert.equal(bits(7), 0); // STREAMINFO
  assert.equal(bits(24), 34);
  bits(16); bits(16); bits(24); bits(24);
  const rate = bits(20);
  assert.equal(bits(3), 1);
  assert.equal(bits(5), 15);
  const total = bits(36);
  pos += 128;
  const left = new Int16Array(total);
  const right = new Int16Array(total);
  let at = 0;
  while (at < total) {
    assert.equal(pos % 8, 0);
    assert.equal(bits(16), 0xfff8, "frame sync");
    const sizeCode = bits(4);
    bits(4);
    const assign = bits(4);
    assert.equal(bits(3), 4);
    bits(1);
    let lead = bits(8);
    let extra = 0;
    while (lead & 0x80) { extra++; lead = (lead << 1) & 0xff; }
    for (let i = 1; i < extra; i++) bits(8);
    const n = sizeCode === 12 ? FLAC_BLOCK : bits(16) + 1;
    bits(8); // crc8
    const sub = (bps: number): Int32Array => {
      const x = new Int32Array(n);
      bits(1);
      const type = bits(6);
      bits(1);
      if (type === 0) { x.fill(signed(bps)); return x; }
      if (type === 1) { for (let i = 0; i < n; i++) x[i] = signed(bps); return x; }
      const order = type & 7;
      for (let i = 0; i < order; i++) x[i] = signed(bps);
      assert.equal(bits(2), 0);
      const po = bits(4);
      let i = order;
      for (let p = 0; p < 1 << po; p++) {
        const k = bits(4);
        const count = (n >> po) - (p === 0 ? order : 0);
        for (let j = 0; j < count; j++, i++) {
          let q = 0;
          while (bit() === 0) q++;
          const u = q * 2 ** k + bits(k);
          const r = u % 2 === 0 ? u / 2 : -(u + 1) / 2;
          const c = [0, x[i - 1]!, 2 * x[i - 1]! - x[i - 2]!, 3 * x[i - 1]! - 3 * x[i - 2]! + x[i - 3]!, 4 * x[i - 1]! - 6 * x[i - 2]! + 4 * x[i - 3]! - x[i - 4]!][order]!;
          x[i] = c + r;
        }
      }
      return x;
    };
    const a = sub(assign === 9 ? 17 : 16);
    const b = sub(assign === 8 || assign === 10 ? 17 : 16);
    for (let i = 0; i < n; i++) {
      let l: number, r: number;
      if (assign === 1) { l = a[i]!; r = b[i]!; }
      else if (assign === 8) { l = a[i]!; r = l - b[i]!; }
      else if (assign === 9) { r = b[i]!; l = a[i]! + r; }
      else { const s = b[i]!; const m = a[i]! * 2 + (s & 1); l = (m + s) >> 1; r = (m - s) >> 1; }
      left[at + i] = l;
      right[at + i] = r;
    }
    at += n;
    pos = Math.ceil(pos / 8) * 8 + 16; // align, crc16
  }
  return { rate, total, left, right };
}

function signal(n: number): [Float32Array, Float32Array] {
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  let seed = 7;
  for (let i = 0; i < n; i++) {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    const noise = ((seed >>> 8) / (1 << 24) - 0.5) * 0.2;
    l[i] = i < 1000 ? 0 : 0.5 * Math.sin(i * 0.031) + (i > n / 2 ? noise : 0);
    r[i] = i > n * 0.8 ? 0.97 * Math.sign(Math.sin(i * 0.2)) : 0.3 * Math.sin(i * 0.029);
  }
  return [l, r];
}

test("FLAC: lossless at 16 bits, every stereo mode and a short last block decode back exactly", () => {
  const n = FLAC_BLOCK * 5 + 777;
  const [l, r] = signal(n);
  const enc = new FlacEncoder(RATE);
  const parts: Uint8Array[] = [];
  for (let at = 0; at < n; at += FLAC_BLOCK) parts.push(enc.block(l.subarray(at), r.subarray(at), Math.min(FLAC_BLOCK, n - at)).slice());
  const file = new Uint8Array([...flacHeader(RATE, enc.info()), ...parts.flatMap((p) => [...p])]);
  const d = decodeFlac(file);
  assert.equal(d.rate, RATE);
  assert.equal(d.total, n);
  for (let i = 0; i < n; i++) {
    assert.equal(d.left[i], toInt16(l[i]!), `left ${i}`);
    assert.equal(d.right[i], toInt16(r[i]!), `right ${i}`);
  }
  assert.ok(file.length < n * 4 * 0.8, `compressed (${file.length} of ${n * 4})`);
  assert.equal(enc.info().minFrameBytes > 0 && enc.info().maxFrameBytes >= enc.info().minFrameBytes, true);
});

/** Plan + fake mix for the real export loop; the writer goes to memory. */
function plan(seconds: number): ExportPlan {
  return { width: 2, height: 2, fpsNum: 30, fpsDen: 1, sampleRate: RATE, startFrame: 0, totalFrames: seconds * 30, totalSamples: seconds * RATE, keyframeEvery: 60 } as ExportPlan;
}
function memorySink(): ByteSink & { bytes(): Uint8Array } {
  let buf = new Uint8Array(1 << 16);
  let size = 0;
  return {
    write: async (data, at) => {
      if (at + data.length > buf.length) { const b = new Uint8Array(Math.max(buf.length * 2, at + data.length)); b.set(buf); buf = b; }
      buf.set(data, at);
      size = Math.max(size, at + data.length);
    },
    bytes: () => buf.slice(0, size),
  };
}
async function exportTo(format: "wav" | "flac", seconds: number, loudness?: { target: number }) {
  const p = plan(seconds);
  const [ml, mr] = signal(p.totalSamples).map((ch) => ch.map((v) => v * fromDb(-12))) as [Float32Array, Float32Array];
  const sink = memorySink();
  const writer = await createLosslessWriter(format, p, sink);
  let evaluated = 0;
  let t = 0;
  const env = audioOnlyEnv(p, writer, (ticks, n) => {
    evaluated++;
    return { time: ticks, frame: 0, video_time: ticks, sample: Math.round((ticks * RATE) / 705_600_000), audio_samples: n, layers: [], audio: [] } as FrameDescription;
  }, { mix: async (desc, frames, out) => { for (let i = 0; i < frames; i++) { out[i] = ml[desc.sample + i] ?? 0; out[frames + i] = mr[desc.sample + i] ?? 0; } } }, { sequence: "s", ...(loudness ? { loudness } : null) }, async () => undefined);
  env.now = () => (t += 1);
  const r = await runExport(env, new AbortController().signal, () => undefined);
  return { r, bytes: sink.bytes(), evaluated, src: [ml, mr] as const };
}

test("audio only, WAV: a valid 16-bit stereo file of exactly the plan's samples, the picture never evaluated", async () => {
  const { r, bytes, evaluated, src } = await exportTo("wav", 2);
  const v = new DataView(bytes.buffer);
  assert.equal(String.fromCharCode(...bytes.subarray(0, 4)), "RIFF");
  assert.equal(v.getUint32(4, true), bytes.length - 8);
  assert.equal(v.getUint16(22, true), 2);
  assert.equal(v.getUint32(24, true), RATE);
  assert.equal(v.getUint16(34, true), 16);
  assert.equal(v.getUint32(40, true), 2 * RATE * 4);
  assert.equal(r.fileBytes, bytes.length);
  // Samples 1000.. are the mix (the limiter's look-ahead is compensated: sample i out is sample i in).
  for (const i of [1500, 40_000, 95_000]) assert.ok(Math.abs(v.getInt16(44 + i * 4, true) - toInt16(src[0][i]!)) <= 1, `sample ${i}`);
  // Only the audio windows were evaluated (one per frame for the mix), never a picture.
  assert.ok(evaluated <= 61 + 2, `evaluated ${evaluated}`);
});

test("audio only, FLAC + loudness: decodes to the plan's length at the target loudness (+-1 LU)", async () => {
  const { bytes } = await exportTo("flac", 6, { target: -16 });
  const d = decodeFlac(bytes);
  assert.equal(d.total, 6 * RATE);
  const l = Float32Array.from(d.left, (s) => s / 32768);
  const r = Float32Array.from(d.right, (s) => s / 32768);
  const m = measure(l, r, RATE);
  assert.ok(Math.abs(m.integrated - -16) <= 1, `integrated ${m.integrated}`);
  assert.ok(m.truePeakDb <= -0.9, `true peak ${m.truePeakDb}`);
});

test("probeAudioFormats: AAC and Opus only when the encoder says yes, WAV and FLAC always; the desktop writes WAV and FLAC; never MP3", async () => {
  const fake = (yes: string[]) => ({ video: async () => false, audio: async (c: AudioEncoderConfig) => yes.includes(c.codec) });
  assert.deepEqual(await probeAudioFormats(RATE, fake(["mp4a.40.2", "opus"])), ["aac", "opus", "wav", "flac"]);
  assert.deepEqual(await probeAudioFormats(RATE, fake(["opus"])), ["opus", "wav", "flac"]);
  assert.deepEqual(await probeAudioFormats(RATE, fake([])), ["wav", "flac"]);
  assert.deepEqual(await probeAudioFormats(RATE, { video: async () => false, audio: async () => { throw new Error("no"); } }), ["wav", "flac"]);
  assert.deepEqual(await probeAudioFormats(RATE, fake(["mp4a.40.2", "opus"]), true), ["wav", "flac"]);
});

test("sequenceHasPicture: sound on audio tracks is sound only; a video clip, a title or an image background is a picture", () => {
  const clip = (media: string, extra = {}) => ({ id: `c${media}`, media, start: 0, duration: 100, source_in: 0, ...extra });
  const project = { media: [{ id: "a", kind: "audio" }, { id: "v", kind: "video" }, { id: "i", kind: "image" }] } as unknown as Project;
  const seq = (tracks: unknown[], background?: unknown) => ({ tracks, background }) as unknown as Sequence;
  assert.equal(sequenceHasPicture(project, seq([{ kind: "audio", clips: [clip("a"), clip("v")] }])), false);
  assert.equal(sequenceHasPicture(project, seq([{ kind: "video", clips: [] }, { kind: "audio", clips: [clip("a")] }])), false);
  assert.equal(sequenceHasPicture(project, seq([{ kind: "video", clips: [clip("v")] }])), true);
  assert.equal(sequenceHasPicture(project, seq([{ kind: "video", clips: [clip("i")] }])), true);
  assert.equal(sequenceHasPicture(project, seq([{ kind: "text", clips: [clip("", { text: { text: "Hi" } })] }])), true);
  assert.equal(sequenceHasPicture(project, seq([{ kind: "audio", clips: [clip("a")] }], { mode: "image", image: "i" })), true);
});

test("dialog model: audio defaults, estimate, settings and the queue label", () => {
  const src: Source = { width: 1920, height: 1080, fps: 30, seconds: 60, name: "Pod" };
  const c = audioDefaults(["opus", "wav", "flac"], src, null)!;
  assert.deepEqual(c, { format: "opus", quality: "medium", span: "all" });
  assert.equal(audioDefaults(["wav", "flac"], src, { format: "aac", quality: "high", span: "all" })!.format, "wav"); // a format this device lacks falls back
  assert.equal(audioDefaults([], src, null), null);
  assert.equal(audioEstimateBytes({ format: "wav", quality: "medium", span: "all" }, src), 44 + 60 * RATE * 4);
  assert.equal(audioEstimateBytes({ format: "opus", quality: "medium", span: "all" }, src), Math.round(((60 * 128_000) / 8) * 1.01));
  assert.deepEqual(buildAudioSettings({ format: "aac", quality: "high", span: "all" }, src), { audioOnly: { format: "aac" }, audioBitrate: 256_000 });
  assert.deepEqual(buildAudioSettings({ format: "flac", quality: "high", span: "range" }, { ...src, range: { start: 2, end: 4.5 } }), { audioOnly: { format: "flac" }, range: { startFrame: 60, endFrame: 135 } });
  assert.equal(audioDefaults(["wav"], { range: { start: 1, end: 2 } }, null)!.span, "range");
  assert.equal(jobLabel({ audioOnly: { format: "flac" }, width: 1920, height: 1080 }, "Pod"), "Pod · FLAC");
});
