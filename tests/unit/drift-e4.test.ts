import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { Player } from "../../apps/web/src/preview/player";
import { driftReport, samplesToTicks } from "../../apps/web/src/preview/drift";

/**
 * E4, preview side (ADR 0017, the S11 method; docs/features/vfr-drift.md): the real `Player` plays a 2 h, 30 fps project with sound against a
 * virtual audio clock (timers mocked, so 2 h of playback runs in seconds). Each presented picture is compared with the sound heard at that moment,
 * read back from the buffers the player handed to the audio output (every source sample carries its own index, the click-track idea taken to
 * every sample). Bar: drift max < 1 frame over the whole 2 h. The same harness must flag an injected 1-frame drift on either side.
 */
const T = 705_600_000;
const FPS = 30;
const RATE = 48_000;
const FRAME = T / FPS;

/** Sample index encoded in a stereo pair (both values < 0.5, exact in Float32, untouched by the limiter). */
const enc = (i: number): [number, number] => [(i % 2 ** 19) / 2 ** 20, Math.floor(i / 2 ** 19) / 2 ** 20];
const dec = (l: number, r: number) => Math.round(l * 2 ** 20) + Math.round(r * 2 ** 20) * 2 ** 19;

interface Run { drift: number[]; inApp: number[]; presented: number; dropped: number; ms: number }

async function play(seconds: number, inject: { video?: number; audio?: number } = {}): Promise<Run> {
  mock.timers.enable({ apis: ["setTimeout"] });
  let vt = 0;
  const clock = { now: () => vt };
  let rafCb: (() => void) | undefined;
  const heard: { when: number; first: number; n: number; left: Float32Array; right: Float32Array }[] = [];
  let uploaded = 0;
  const drift: number[] = [];
  const frame = (index: number) => ({ index, ptsTicks: Math.floor((index * T) / FPS), width: 16, height: 16, kind: "cpu" as const, rgba: new Uint8Array(4), release: () => undefined });
  const media = {
    info: { video: { width: 16, height: 16, rotation: 0, fps: { num: FPS, den: 1 } }, audio: { channels: 2 } },
    audioRate: RATE,
    frameIndexAt: (t: number) => Math.max(0, Math.floor((t * FPS) / T) - (inject.video ?? 0)),
    videoFrame: async (i: number) => frame(i),
    stream: (start: number) => { let i = start; return { next: async () => frame(i++), buffered: () => 0, close: () => undefined }; },
    audio: async (start: number, count: number) => {
      const out = new Float32Array(count * 2);
      for (let k = 0; k < count; k++) { const [l, r] = enc(Math.max(0, start + k - (inject.audio ?? 0))); out[2 * k] = l; out[2 * k + 1] = r; }
      return out;
    },
  };
  const end = seconds * T;
  const player = new Player({
    rate: { num: FPS, den: 1 }, size: { width: 16, height: 16 }, endTicks: end, sequence: "s",
    evaluate: async (ticks, n) => ({
      time: ticks, frame: 0, video_time: ticks, sample: 0, audio_samples: n,
      layers: [{ track: "v", clip: "c", media: "m", source_time: ticks, opacity: 1, transform: { center: [8, 8], scale: [1, 1], rotation: 0 } }],
      audio: n > 0 ? [{ track: "a", clip: "c", media: "m", out_start: 0, len: n, source_start: ticks, speed: { num: 1, den: 1 }, gain: 1, fade_in: 0, fade_out: 0, clip_len: Number.MAX_SAFE_INTEGER, clip_offset: 0 }] : [],
    }) as never,
    media: () => media as never,
    upload: (f) => { uploaded = f.ptsTicks; return { rgba: f.kind === "cpu" ? f.rgba : new Uint8Array(4) } as never; },
    renderer: {
      // The picture is on screen now: which sound is heard at this clock time?
      render: () => {
        for (let i = heard.length - 1; i >= 0; i--) {
          const h = heard[i]!;
          if (h.when > vt) continue;
          const k = Math.floor((vt - h.when) * RATE + 1e-6);
          if (k >= h.n) break;
          drift.push(samplesToTicks(dec(h.left[k]!, h.right[k]!), RATE) - uploaded);
          break;
        }
      },
      dispose: () => undefined,
    },
    audio: {
      sampleRate: RATE, clock,
      schedule: (left, right, when) => { heard.push({ when, first: dec(left[0]!, right[0]!), n: left.length, left, right }); if (heard.length > 16) heard.shift(); },
      stop: () => undefined, resume: async () => true,
    },
    fallbackClock: clock,
    onFrame: () => undefined,
    raf: (cb) => { rafCb = cb; return () => { if (rafCb === cb) rafCb = undefined; }; },
  });
  const flush = () => new Promise((r) => setImmediate(r));
  const t0 = performance.now();
  try {
    void player.play();
    for (let i = 0; i < 5; i++) { mock.timers.tick(1); await flush(); }
    const step = 1 / 60;
    while (player.isPlaying) {
      vt += step;
      mock.timers.tick(step * 1000);
      const cb = rafCb;
      rafCb = undefined;
      cb?.();
      await flush();
      if (vt > seconds + 5) break;
    }
    return { drift, inApp: [...player.stats.drift], presented: player.stats.presented, dropped: player.stats.dropped, ms: performance.now() - t0 };
  } finally {
    player.dispose();
    mock.timers.reset();
  }
}

test("E4 preview: over a 2 h project the sound heard and the picture shown stay within one frame (max and p99), all the way to the end", { timeout: 240_000 }, async () => {
  const r = await play(Number(process.env.E4_SECONDS ?? 7200));
  const rep = driftReport(r.drift, { num: FPS, den: 1 });
  console.log("E4 preview drift over 2 h (virtual clock):", JSON.stringify({ ...rep, presented: r.presented, dropped: r.dropped, wallMs: Math.round(r.ms) }));
  assert.ok(r.presented > 7200 * FPS * 0.99, `almost every frame presented (${r.presented})`);
  assert.ok(rep.samples > 7200 * FPS * 0.99);
  assert.ok(rep.maxFrames < 1, `max drift ${rep.maxFrames} frames`);
  assert.ok(rep.p99Frames < 0.5, `p99 drift ${rep.p99Frames} frames`);
  // The last 10 minutes are as tight as the first: nothing accumulates.
  const tail = driftReport(r.drift.slice(-FPS * 600), { num: FPS, den: 1 });
  assert.ok(tail.maxFrames < 1, `tail max ${tail.maxFrames}`);
  // The player's own drift samples (what the diagnostics read) agree.
  const inApp = driftReport(r.inApp, { num: FPS, den: 1 });
  assert.ok(inApp.samples > 1000 && inApp.maxFrames < 1, JSON.stringify(inApp));
});

test("E4 method: an injected 1-frame drift is detected and measured to the millisecond, picture late or sound late", async () => {
  // A clean run's drift is the presentation lateness (the picture goes up on the next display tick, 6.7 ms here). An injected drift moves the
  // whole distribution by exactly one frame: the method reports it, and a late picture breaks the < 1 frame bar.
  const fr = { num: FPS, den: 1 };
  const clean = driftReport((await play(20)).drift, fr);
  assert.ok(clean.maxFrames < 0.5, `clean run: ${JSON.stringify(clean)}`);
  const video = driftReport((await play(20, { video: 1 })).drift, fr);
  assert.ok(Math.abs(video.meanMs - clean.meanMs - 1000 / FPS) < 1, `picture one frame behind: ${JSON.stringify(video)}`);
  assert.ok(video.maxFrames >= 1 && video.p99Frames >= 1, "and the E4 bar fails");
  const audio = driftReport((await play(20, { audio: RATE / FPS })).drift, fr);
  assert.ok(Math.abs(clean.meanMs - audio.meanMs - 1000 / FPS) < 1, `sound one frame behind: ${JSON.stringify(audio)}`);
  const audio2 = driftReport((await play(20, { audio: (2 * RATE) / FPS })).drift, fr);
  assert.ok(audio2.maxFrames >= 1, `sound two frames behind breaks the bar: ${JSON.stringify(audio2)}`);
});

test("samplesToTicks is exact over hours (no float accumulation) and the report is in frames", () => {
  assert.equal(samplesToTicks(RATE * 7200, RATE), 7200 * T);
  assert.equal(samplesToTicks(RATE * 7200 + 1, RATE), 7200 * T + 14_700);
  assert.equal(samplesToTicks(44_100 * 3600 + 441, 44_100), 3600 * T + T / 100);
  const r = driftReport([0, FRAME / 2, -FRAME, FRAME / 10], { num: FPS, den: 1 });
  assert.equal(r.maxFrames, 1);
  assert.equal(r.samples, 4);
});
