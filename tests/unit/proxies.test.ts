import test from "node:test";
import assert from "node:assert/strict";
import { createProxyHandle, MediaDecodeError, type DecodedFrame, type FrameStream, type MediaHandle, type ProxyEvent, type ProxyJob, type ProxyPlanner, type ProxySegments } from "@app/engine-client";
import { MemoryStore } from "../../apps/web/src/media/cache";
import { ProxyManager } from "../../apps/web/src/preview/proxy/manager";
import { manifestKey, segmentKey } from "../../apps/web/src/preview/proxy/builder";
import { activeProgress, percent } from "../../apps/web/src/preview/proxy/status";

// ---- a fake media file: frame i of "who" is { index: i, who } ----

interface Fake extends MediaHandle { calls: number[]; opened: number }
function fakeHandle(who: string, frames: number, delay = 0): Fake {
  let latest = 0;
  let received = 0;
  let closed = 0;
  const frame = (i: number): DecodedFrame => {
    received++;
    return { kind: "cpu", index: i, ptsTicks: i * 1000, width: who === "orig" ? 3840 : 1280, height: who === "orig" ? 2160 : 720, rgba: new Uint8Array([i % 256, who === "orig" ? 1 : 2]), release: () => { closed++; } };
  };
  const h: Fake = {
    calls: [], opened: 1,
    info: { container: "mp4", durationTicks: frames * 1000, video: { codec: "avc1", width: 3840, height: 2160, rotation: 0, sampleRate: 0, channels: 0, durationTicks: frames * 1000, packets: frames, fps: { num: 15, den: 1 }, vfr: false } },
    frameKind: "cpu", audioRate: 48_000,
    async videoFrame(i) {
      h.calls.push(i);
      const my = ++latest;
      if (delay) await new Promise((r) => setTimeout(r, delay));
      if (my !== latest) throw new MediaDecodeError("cancelled", "cancelled");
      if (i < 0 || i >= frames) throw new MediaDecodeError("out_of_range", "out of range");
      return frame(i);
    },
    frameIndexAt: (t) => Math.floor(t / 1000),
    gop: () => ({ frames, maxGop: 60, meanGop: 60 }),
    stream(start): FrameStream {
      let i = start;
      return { next: async () => (i < frames ? frame(i++) : null), buffered: () => 0, close: () => undefined };
    },
    audio: async (_s, n) => new Float32Array(n * 2),
    stats: () => ({ received, closed, open: received - closed }),
    close: async () => undefined,
  };
  return h;
}

const segsOf = (frames: number, segFrames: number, have: number[], log: number[] = []): ProxySegments => ({
  segFrames, frames, has: (s) => have.includes(s),
  open: async (s) => { log.push(s); return fakeHandle(`seg${s}`, Math.min(segFrames, frames - s * segFrames)); },
  lost: () => undefined,
});

const who = (f: DecodedFrame): number => (f.kind === "cpu" ? f.rgba[1] ?? 0 : 0); // 1 = original, 2 = proxy

test("proxy handle: frames come from the segment that holds them, with the original's indices and timing", async () => {
  const orig = fakeHandle("orig", 180);
  const opened: number[] = [];
  const p = createProxyHandle(orig, segsOf(180, 60, [0, 1, 2], opened));
  assert.equal(p.source, "proxy");
  assert.equal(p.info, orig.info); // timing, rotation and size stay the original's
  assert.equal(p.frameIndexAt(42_000), 42);
  const f = await p.videoFrame(130);
  assert.equal(f.index, 130);
  assert.equal(who(f), 2);
  assert.equal(f.width, 1280);
  assert.deepEqual(orig.calls, []); // never touched the original's decoder
  f.release();
  await p.videoFrame(131).then((x) => x.release());
  assert.deepEqual(opened, [2]); // one open per segment, kept for the next seek
  assert.deepEqual(p.served(), { proxy: 2, original: 0 });
  assert.equal(p.stats().open, 0);
});

test("proxy handle: a segment that is not finished (or cannot be read) falls back to the original", async () => {
  const orig = fakeHandle("orig", 180);
  const lost: number[] = [];
  const segs: ProxySegments = { ...segsOf(180, 60, [0, 2]), lost: (s) => lost.push(s) };
  const p = createProxyHandle(orig, segs);
  const f = await p.videoFrame(70);
  assert.equal(who(f), 1);
  assert.equal(f.index, 70);
  f.release();
  const broken = createProxyHandle(orig, { ...segs, open: async () => { throw new Error("evicted"); } });
  const g = await broken.videoFrame(5);
  assert.equal(who(g), 1);
  assert.deepEqual(lost, [0]);
});

test("proxy handle: latest seek wins across segments", async () => {
  const orig = fakeHandle("orig", 180);
  const p = createProxyHandle(orig, { ...segsOf(180, 60, [0, 1, 2]), open: async (s) => fakeHandle(`seg${s}`, 60, 15) });
  const a = p.videoFrame(10);
  const b = p.videoFrame(100);
  await assert.rejects(a, (e: unknown) => e instanceof MediaDecodeError && e.kind === "cancelled");
  assert.equal((await b).index, 100);
});

test("proxy handle: a stream runs across segment boundaries in order, and through a missing segment from the original", async () => {
  const orig = fakeHandle("orig", 150);
  const p = createProxyHandle(orig, segsOf(150, 60, [0, 2]));
  const s = p.stream(55, 3);
  const got: [number, number][] = [];
  for (let f = await s.next(); f; f = await s.next()) { got.push([f.index, who(f)]); f.release(); }
  s.close();
  assert.deepEqual(got.map((g) => g[0]), Array.from({ length: 95 }, (_, i) => 55 + i));
  assert.ok(got.filter((g) => g[0] < 60).every((g) => g[1] === 2));
  assert.ok(got.filter((g) => g[0] >= 60 && g[0] < 120).every((g) => g[1] === 1)); // segment 1 missing: the original
  assert.ok(got.filter((g) => g[0] >= 120).every((g) => g[1] === 2));
  assert.equal(p.stats().open, 0);
});

// ---- the manager, with the planner's contract implemented in TypeScript (the real one is Rust, tested in crates/media) ----

function fakePlanner(): ProxyPlanner {
  return {
    plan: async (i) => {
      const segFrames = Math.round(4 * (i.fpsNum / i.fpsDen));
      const big = Math.max(i.width, i.height) > 1920;
      const costly = (i.seekP95Ms ?? 0) > 120;
      const build = i.mode === "off" ? false : i.mode === "on" || big || costly;
      return { build, reason: i.mode === "off" ? "off" : i.mode === "on" ? "forced" : big ? "resolution" : costly ? "decode-cost" : "fast-enough", key: `proxy/${i.fingerprint}/v1-720p-g30-avc`, shape: { width: 1280, height: 720, fpsNum: i.fpsNum, fpsDen: i.fpsDen, gop: 30, segFrames, segments: Math.ceil(i.frames / segFrames), frames: i.frames, bitrate: 3_500_000 } };
    },
    resume: async (shape, manifest, files) => {
      let listed: number[] = [];
      try { listed = (JSON.parse(manifest) as ProxyJob).done; } catch { /* none */ }
      const done = listed.filter((s) => files.includes(s));
      const job: ProxyJob = { v: 1, segments: shape.segments, segFrames: shape.segFrames, frames: shape.frames, done, state: done.length >= shape.segments ? { kind: "ready" } : { kind: "idle" } };
      return { job, drop: files.filter((s) => !done.includes(s)) };
    },
    step: async (job, e: ProxyEvent) => {
      const next = () => { for (let s = 0; s < job.segments; s++) if (!job.done.includes(s)) return s; return -1; };
      const j = { ...job, done: [...job.done] };
      if (e.kind === "queue") j.state = { kind: "queued" };
      else if (e.kind === "begin") j.state = next() < 0 ? { kind: "ready" } : { kind: "building", segment: next() };
      else if (e.kind === "yield" && "segment" in job.state) j.state = { kind: "waiting", segment: job.state.segment };
      else if (e.kind === "cancel") j.state = { kind: "cancelled" };
      else if (e.kind === "evicted") { j.done = j.done.filter((s) => s !== e.segment); j.state = { kind: "idle" }; }
      return j;
    },
  };
}

const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const enc = (o: unknown) => new TextEncoder().encode(JSON.stringify(o));

function manager(store: MemoryStore, swapped: string[] = [], idle = false) {
  return new ProxyManager({ idle: () => idle, media: () => ({ open: async () => fakeHandle("seg", 60) }), status: () => undefined, swapped: (id) => swapped.push(id), store: () => store, planner: async () => fakePlanner(), canEncode: async () => true, tier: "high" });
}

test("manager: a finished proxy on disk (an earlier session, another project) is used at once, no rebuild", async () => {
  const store = new MemoryStore();
  const key = "proxy/fp-1/v1-720p-g30-avc";
  for (const s of [0, 1, 2]) await store.put(segmentKey(key, s), new Uint8Array(10));
  await store.put(manifestKey(key), enc({ v: 1, segments: 3, segFrames: 60, frames: 180, done: [0, 1, 2], state: { kind: "ready" } }));
  const swapped: string[] = [];
  const m = manager(store, swapped);
  assert.equal(await m.register("a", fakeHandle("orig", 180), "fp-1", 3_000_000), true);
  assert.equal(m.status().items[0]!.state, "ready");
  assert.equal(m.status().items[0]!.source, "proxy");
  assert.equal(m.handle("a")?.source, "proxy");
  assert.deepEqual(swapped, ["a"]);
  // Switched off: the original again (the files stay).
  m.configure({ a: "off" }, 2 ** 31);
  assert.equal(m.handle("a"), undefined);
  assert.equal(m.status().items[0]!.source, "original");
  m.dispose();
});

test("manager: after an interrupted build the listed segments are kept, an unlisted one is dropped, and the job resumes (never from 0)", async () => {
  const store = new MemoryStore();
  const key = "proxy/fp-2/v1-720p-g30-avc";
  await store.put(segmentKey(key, 0), new Uint8Array(10));
  await store.put(segmentKey(key, 1), new Uint8Array(5)); // written when the page went away, never listed
  await store.put(manifestKey(key), enc({ v: 1, segments: 3, segFrames: 60, frames: 180, done: [0], state: { kind: "building", segment: 1 } }));
  const m = manager(store); // the foreground is busy: the build waits, so the test sees the resumed state
  assert.equal(await m.register("a", fakeHandle("orig", 180), "fp-2", 3_000_000), true);
  await tick();
  const it = m.status().items[0]!;
  assert.ok(["queued", "building", "waiting"].includes(it.state), it.state);
  assert.ok(Math.abs(it.progress - 1 / 3) < 1e-9);
  assert.equal(await store.get(segmentKey(key, 1)), null);
  assert.equal(m.handle("a"), undefined); // not complete: the original still plays
  assert.equal(activeProgress(m.status()), it.progress);
  m.dispose();
});

test("manager: HD media gets no proxy unless the user asks; 'Clear lighter copies' deletes everything and does not rebuild", async () => {
  const store = new MemoryStore();
  const hd = fakeHandle("orig", 180);
  hd.info.video!.width = 1920;
  hd.info.video!.height = 1080;
  const m = manager(store);
  assert.equal(await m.register("hd", hd, "fp-hd", 1_000_000), false);
  assert.equal(m.status().items[0]!.state, "none");
  m.configure({ hd: "on" }, 2 ** 31);
  await tick();
  assert.ok(["queued", "building", "waiting"].includes(m.status().items[0]!.state));
  await store.put("proxy/x/v1-720p-g30-avc/0", new Uint8Array(3));
  await m.clear();
  assert.equal((await store.list()).length, 0);
  assert.equal(m.status().items[0]!.state, "none");
  assert.equal(m.status().items[0]!.reason, "cleared");
  m.dispose();
});

test("manager (PH-01): a clip the rules skip gets a lighter copy once playback measured its decoder too slow on this device; Off and Clear win", async () => {
  const store = new MemoryStore();
  const phone = () => { const h = fakeHandle("orig", 180); h.info.video!.width = 1080; h.info.video!.height = 1920; return h; };
  const m = manager(store);
  assert.equal(await m.register("p", phone(), "fp-p", 1_000_000), false, "1080x1920: no copy by resolution or estimate");
  assert.equal(m.status().items[0]!.reason, "fast-enough");
  m.slowDecode("p");
  await tick();
  assert.equal(m.status().items[0]!.reason, "decode-cost");
  assert.ok(["queued", "building", "waiting"].includes(m.status().items[0]!.state));
  m.slowDecode("p"); // reported again: nothing changes, nothing is queued twice
  await tick();
  assert.ok(["queued", "building", "waiting"].includes(m.status().items[0]!.state));
  // Switched off by the user: a slow decode does not override it. Cleared: not rebuilt in this session.
  const off = manager(new MemoryStore());
  off.configure({ q: "off" }, 2 ** 31);
  await off.register("q", phone(), "fp-q", 1_000_000);
  off.slowDecode("q");
  await tick();
  assert.equal(off.status().items[0]!.state, "none");
  const c = manager(new MemoryStore());
  await c.register("r", phone(), "fp-r", 1_000_000);
  await c.clear();
  c.slowDecode("r");
  await tick();
  assert.equal(c.status().items[0]!.state, "none", "cleared: no rebuild");
  c.dispose();
  m.dispose();
  off.dispose();
});

test("manager (W3-1): a build that fails is not done: it says so, retries by itself a few times, then the card's Retry queues it again", async () => {
  // No encoder in Node: every segment run fails, so the build fails (after its per-segment retries).
  const store = new MemoryStore();
  const states: string[] = [];
  const m = new ProxyManager({ idle: () => true, media: () => undefined, status: (s) => states.push(`${s.items[0]?.state}${s.items[0]?.retrying ? "+retry" : ""}`), swapped: () => undefined, store: () => store, planner: async () => fakePlanner(), canEncode: async () => true, tier: "high", retryDelays: [5, 5] });
  assert.equal(await m.register("a", fakeHandle("orig", 180), "fp-f", 3_000_000), true);
  const until = async (ok: () => boolean) => { for (let i = 0; i < 300 && !ok(); i++) await tick(10); assert.ok(ok(), states.join(" ")); };
  await until(() => m.status().items[0]!.state === "failed" && !m.status().items[0]!.retrying);
  assert.ok(states.includes("failed+retry"), "the first failure schedules a retry");
  const runs = () => states.filter((s, i) => s === "building" && states[i - 1] !== "building").length;
  assert.equal(runs(), 3, "built once, then retried twice by itself");
  assert.equal(m.handle("a"), undefined, "nothing is used: the original plays");
  assert.equal(m.partial("a"), undefined);
  // The card's Retry: queued again at once.
  m.retry("a");
  await until(() => runs() >= 4);
  m.dispose();
});

test("status: the hint reads 0..99 % and only while work runs", () => {
  assert.equal(percent(0.341), "34%");
  assert.equal(percent(1), "99%");
  assert.equal(activeProgress(null), null);
  assert.equal(activeProgress({ bytes: 0, capBytes: 1, items: [{ id: "a", state: "ready", progress: 1, reason: "resolution", mode: "auto", source: "proxy" }] }), null);
});
