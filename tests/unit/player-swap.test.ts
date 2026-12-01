import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { Player, type AudioOut } from "../../apps/web/src/preview/player";

/**
 * PV-06 (M2.1 A-02): an edit while the project plays swaps the scheduled sound at a chunk boundary without stopping the audio clock. The real
 * `Player` runs against a virtual clock; the fake output records every chunk and every cut, and the test rebuilds what is heard: it must be one
 * unbroken run of samples (no hole, no overlap), switch to the edited sound shortly after the edit, crossfade there, and count no underrun.
 */
const T = 705_600_000;
const FPS = 30;
const RATE = 48_000;

interface Chunk { when: number; left: Float32Array; end: number }

async function run(opts: { cut: boolean; edits: number[]; seconds?: number; restartAt?: number }) {
  mock.timers.enable({ apis: ["setTimeout"] });
  let vt = 0;
  const clock = { now: () => vt };
  let rafCb: (() => void) | undefined;
  let version = 1; // the "project": every sample of the sound is version / 10
  const chunks: Chunk[] = [];
  const cuts: number[] = [];
  let stops = 0;
  const frame = (index: number) => ({ index, ptsTicks: Math.floor((index * T) / FPS), width: 16, height: 16, kind: "cpu" as const, rgba: new Uint8Array(4), release: () => undefined });
  const media = {
    info: { video: { width: 16, height: 16, rotation: 0, fps: { num: FPS, den: 1 } }, audio: { channels: 2 } },
    audioRate: RATE,
    frameIndexAt: (t: number) => Math.floor((t * FPS) / T),
    videoFrame: async (i: number) => frame(i),
    stream: (start: number) => { let i = start; return { next: async () => frame(i++), buffered: () => 0, close: () => undefined }; },
    audio: async (_start: number, count: number) => new Float32Array(count * 2).fill(version / 10),
  };
  const audio: AudioOut = {
    sampleRate: RATE, clock,
    schedule: (left, _right, when) => { chunks.push({ when, left: left.slice(), end: when + left.length / RATE }); },
    stop: () => { stops++; },
    resume: async () => true,
    ...(opts.cut ? { cut: (from: number) => { cuts.push(from); for (const c of chunks) if (c.when >= from - 1e-9) c.end = c.when; } } : {}),
  };
  const seconds = opts.seconds ?? 4;
  const player = new Player({
    rate: { num: FPS, den: 1 }, size: { width: 16, height: 16 }, endTicks: seconds * T, sequence: "s",
    evaluate: async (ticks, n) => ({
      time: ticks, frame: 0, video_time: ticks, sample: 0, audio_samples: n,
      layers: [{ track: "v", clip: "c", media: "m", source_time: ticks, opacity: 1, transform: { center: [8, 8], scale: [1, 1], rotation: 0 } }],
      audio: n > 0 ? [{ track: "a", clip: "c", media: "m", out_start: 0, len: n, source_start: ticks, speed: { num: 1, den: 1 }, gain: 1, fade_in: 0, fade_out: 0, clip_len: Number.MAX_SAFE_INTEGER, clip_offset: 0 }] : [],
    }) as never,
    media: () => media as never,
    upload: () => ({ rgba: new Uint8Array(4) }) as never,
    renderer: { render: () => undefined, dispose: () => undefined },
    audio,
    fallbackClock: clock,
    onFrame: () => undefined,
    raf: (cb) => { rafCb = cb; return () => { if (rafCb === cb) rafCb = undefined; }; },
  });
  const flush = () => new Promise((r) => setImmediate(r));
  const editAt: number[] = [];
  let stopsWhilePlaying = 0;
  try {
    void player.play();
    for (let i = 0; i < 5; i++) { mock.timers.tick(1); await flush(); }
    const base = stops; // play() clears the output once before it starts
    const step = 1 / 60;
    const pending = [...opts.edits];
    let restart = opts.restartAt;
    while (player.isPlaying) {
      vt += step;
      if (pending.length && vt >= pending[0]!) { pending.shift(); version++; editAt.push(vt); player.reconfigure({ endTicks: seconds * T }); }
      if (restart !== undefined && vt >= restart) { restart = undefined; void player.play(1); }
      mock.timers.tick(step * 1000);
      const cb = rafCb;
      rafCb = undefined;
      cb?.();
      await flush();
      if (player.isPlaying) stopsWhilePlaying = stops - base;
      if (vt > seconds + 2) break;
    }
    return { chunks, cuts, editAt, stats: player.stats, stopsWhilePlaying, version };
  } finally {
    player.dispose();
    mock.timers.reset();
  }
}

/** What is heard: the chunks cut where `cut` ended them, in start order. Returns the holes/overlaps (s) and the sample value heard at each chunk. */
function heard(chunks: Chunk[]) {
  const live = chunks.filter((c) => c.end > c.when).sort((a, b) => a.when - b.when);
  const gaps: number[] = [];
  for (let i = 1; i < live.length; i++) {
    const d = live[i]!.when - live[i - 1]!.end;
    if (Math.abs(d) * RATE > 0.5) gaps.push(d);
  }
  return { live, gaps };
}

test("an edit while playing: no hole, no overlap, no stop; the new sound starts at the next chunk boundary with a crossfade", async () => {
  const r = await run({ cut: true, edits: [1.0] });
  const h = heard(r.chunks);
  assert.deepEqual(h.gaps, [], "the sound heard is one unbroken run");
  assert.equal(r.stats.audioUnderruns, 0);
  assert.equal(r.stats.audioSwaps, 1);
  assert.equal(r.stats.audioCrossfades, 1);
  assert.equal(r.stopsWhilePlaying, 0, "the output is never stopped while playing");
  assert.equal(r.cuts.length, 1);
  const cut = r.cuts[0]!;
  // The swap point is a chunk boundary between SWAP_LEAD and one chunk later than the edit (not after the ~0.8 s already scheduled).
  assert.ok(cut - r.editAt[0]! >= 0.15 && cut - r.editAt[0]! <= 0.15 + 0.2 + 1 / 60, `swap ${cut - r.editAt[0]!} s after the edit`);
  const at = h.live.find((c) => Math.abs(c.when - cut) < 1e-9)!;
  assert.ok(at, "the new chunk starts exactly at the cut");
  // Crossfade: from the old value (0.1) to the new one (0.2) over the first 240 samples, then the new sound.
  assert.ok(Math.abs(at.left[0]! - 0.1) < 0.002 && Math.abs(at.left[239]! - 0.2) < 0.002 && Math.abs(at.left[120]! - 0.15) < 0.002);
  assert.ok(at.left.subarray(240).every((v) => Math.abs(v - 0.2) < 1e-6));
  // Before the cut: the old sound; after it: the new one.
  for (const c of h.live) {
    if (c.when < cut) assert.ok(Math.abs(c.left[0]! - 0.1) < 1e-6);
    if (c.when > cut) assert.ok(Math.abs(c.left[0]! - 0.2) < 1e-6);
  }
  // Still on the anchor's sample grid: every chunk starts a whole number of samples after the first.
  const t0 = h.live[0]!.when;
  for (const c of h.live) assert.ok(Math.abs((c.when - t0) * RATE - Math.round((c.when - t0) * RATE)) < 1e-3);
});

test("three edits in quick succession (one lands while the previous swap is being mixed) still leave no hole", async () => {
  const r = await run({ cut: true, edits: [0.8, 0.82, 1.6] });
  assert.deepEqual(heard(r.chunks).gaps, []);
  assert.equal(r.stats.audioUnderruns, 0);
  assert.ok(r.stats.audioSwaps >= 2);
  assert.equal(r.stopsWhilePlaying, 0);
  const last = heard(r.chunks).live.at(-1)!;
  assert.ok(Math.abs(last.left.at(-1)! - r.version / 10) < 1e-6, "the latest edit is what plays");
});

test("an output without cut: the new sound starts after what is already scheduled, still without a hole", async () => {
  const r = await run({ cut: false, edits: [1.0] });
  assert.deepEqual(heard(r.chunks).gaps, []);
  assert.equal(r.stats.audioUnderruns, 0);
  assert.equal(r.stats.audioSwaps, 1);
  assert.equal(r.stats.audioCrossfades, 0);
});

test("stopping and restarting the sound while playing on at normal speed counts as an underrun (a hole can never hide)", async () => {
  const r = await run({ cut: true, edits: [], restartAt: 1.0, seconds: 2 });
  assert.equal(r.stats.audioUnderruns, 1);
});
