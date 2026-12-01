/**
 * Desktop native proxies (D-01, docs/features/proxies.md "Desktop: native proxies"): the preview Worker's proxy manager drives the shell's native
 * builder for a file opened by path, through the same UI-thread round trip the app uses (remote store -> answerNativeProxy -> the Tauri store),
 * with `invoke` mocked by a fake disk. The job logic is a TypeScript stand-in for the Rust planner (the real one is tested in crates/media).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { MediaDecodeError, type DecodedFrame, type MediaHandle, type ProxyEvent, type ProxyJob, type ProxyPlanner } from "@app/engine-client";
import { createNativeProxyStore } from "../../packages/engine-client/src/proxy-native";
import type { Invoke } from "../../packages/engine-client/src/native-media";
import { answerNativeProxy, remoteNativeProxyStore, type NativeProxyStore } from "../../apps/web/src/preview/proxy/native";
import { createDesktopApi } from "../../packages/engine-client/src/desktop";
import { MemoryStore } from "../../apps/web/src/media/cache";
import { ProxyManager } from "../../apps/web/src/preview/proxy/manager";

function handle(frames: number, who: number, width = 3840, height = 2160): MediaHandle & { closed: boolean } {
  const h = {
    closed: false,
    info: { container: "mp4", durationTicks: frames * 1000, video: { codec: "avc1", width, height, rotation: 0, sampleRate: 0, channels: 0, durationTicks: frames * 1000, packets: frames, fps: { num: 15, den: 1 }, vfr: false } },
    frameKind: "cpu" as const, audioRate: 48_000,
    async videoFrame(i: number): Promise<DecodedFrame> {
      if (i < 0 || i >= frames) throw new MediaDecodeError("out_of_range", "out of range");
      return { kind: "cpu", index: i, ptsTicks: i * 1000, width, height, rgba: new Uint8Array([i % 256, who]), release: () => undefined };
    },
    frameIndexAt: (t: number) => Math.floor(t / 1000),
    stream: () => { throw new Error("the native build never streams in the Worker"); },
    audio: async () => new Float32Array(0),
    stats: () => ({ received: 0, closed: 0, open: 0 }),
    close: async () => { h.closed = true; },
  };
  return h as unknown as MediaHandle & { closed: boolean };
}

/** The planner's contract (plan, resume rule, steps including `done`), as in tests/unit/proxies.test.ts. */
function planner(): ProxyPlanner {
  const next = (job: ProxyJob) => { for (let s = 0; s < job.segments; s++) if (!job.done.includes(s)) return s; return -1; };
  return {
    plan: async (i) => {
      const segFrames = Math.round(4 * (i.fpsNum / i.fpsDen));
      const build = i.mode === "off" ? false : i.mode === "on" || Math.max(i.width, i.height) > 1920;
      return { build, reason: build ? "resolution" : "fast-enough", key: `proxy/${i.fingerprint}/v1-720p-g30-avc`, shape: { width: 1280, height: 720, fpsNum: i.fpsNum, fpsDen: i.fpsDen, gop: 30, segFrames, segments: Math.ceil(i.frames / segFrames), frames: i.frames, bitrate: 3_500_000 } };
    },
    resume: async (shape, manifest, files) => {
      let listed: number[] = [];
      try { listed = (JSON.parse(manifest) as ProxyJob).done; } catch { /* none */ }
      const done = listed.filter((s) => files.includes(s));
      const job: ProxyJob = { v: 1, segments: shape.segments, segFrames: shape.segFrames, frames: shape.frames, done, state: done.length >= shape.segments ? { kind: "ready" } : { kind: "idle" } };
      return { job, drop: files.filter((s) => !done.includes(s)) };
    },
    step: async (job, e: ProxyEvent) => {
      const j: ProxyJob = { ...job, done: [...job.done] };
      if (e.kind === "queue") j.state = { kind: "queued" };
      else if (e.kind === "begin") j.state = next(j) < 0 ? { kind: "ready" } : { kind: "building", segment: next(j) };
      else if (e.kind === "yield" && "segment" in job.state) j.state = { kind: "waiting", segment: job.state.segment };
      else if (e.kind === "done") { j.done = [...new Set([...j.done, e.segment])].sort((a, b) => a - b); j.state = next(j) < 0 ? { kind: "ready" } : { kind: "building", segment: next(j) }; }
      else if (e.kind === "cancel") j.state = { kind: "cancelled" };
      else if (e.kind === "fail") j.state = { kind: "failed", reason: "x" };
      else if (e.kind === "evicted") { j.done = j.done.filter((s) => s !== e.segment); j.state = { kind: "idle" }; }
      return j;
    },
  };
}

/** A fake shell: `<app data>/proxies/<safe key>/{<n>.mp4, <n>.tmp.mp4, m.json}` in memory, plus the native decoder's open / close. */
function fakeShell(opts: { failSegment?: number; h264?: string } = {}) {
  const dirs = new Map<string, { files: Map<number, number>; tmp: Set<number>; manifest: string }>();
  const calls: string[] = [];
  const open = new Set<number>();
  let nextId = 1;
  const safe = (key: string) => `/data/proxies/${key.replace(/[^A-Za-z0-9._-]/g, "_")}`;
  const dir = (key: string) => {
    let d = dirs.get(safe(key));
    if (!d) dirs.set(safe(key), (d = { files: new Map(), tmp: new Set(), manifest: "" }));
    return d;
  };
  const invoke = (async (cmd: string, a: Record<string, unknown> = {}) => {
    const key = a.key as string;
    switch (cmd) {
      case "native_media_open": { calls.push(`open ${String(a.path)}`); const id = nextId++; open.add(id); return JSON.stringify({ id }); }
      case "native_media_close": calls.push(`close ${String(a.id)}`); open.delete(a.id as number); return null;
      case "desktop_codecs": return JSON.stringify({ h264: opts.h264 ?? "hardware", webm: true, canEnableH264: false });
      case "native_proxy_files": { const d = dir(key); d.tmp.clear(); const files = [...d.files.keys()].sort((x, y) => x - y); return JSON.stringify({ dir: safe(key), files, bytes: [...d.files.values()].reduce((x, y) => x + y, 0) }); }
      case "native_proxy_manifest": return dir(key).manifest;
      case "native_proxy_save_manifest": calls.push(`manifest ${(JSON.parse(a.manifest as string) as ProxyJob).done.join(",")}`); dir(key).manifest = a.manifest as string; return null;
      case "native_proxy_drop": calls.push(`drop ${(a.segments as number[]).join(",")}`); for (const s of a.segments as number[]) dir(key).files.delete(s); return null;
      case "native_proxy_segment": {
        const args = a.args as { media: number; key: string; segment: number };
        assert.ok(open.has(args.media), "segment built from an open native decoder");
        calls.push(`segment ${args.segment}`);
        await new Promise((r) => setTimeout(r, 2));
        if (args.segment === opts.failSegment) throw new Error("encoder failed");
        dir(args.key).files.set(args.segment, 1000);
        return `${safe(args.key)}/${args.segment}.mp4`;
      }
      case "native_proxy_evict": return [...dirs.values()].reduce((n, d) => n + [...d.files.values()].reduce((x, y) => x + y, 0), 0);
      case "native_proxy_clear": calls.push("clear"); dirs.clear(); return null;
      default: throw new Error(`unexpected command ${cmd}`);
    }
  }) as Invoke;
  return { invoke, calls, dirs, open, dir };
}

/** The Worker's manager wired the way the app wires it: the Worker's store is a remote one, answered on the "UI thread" by the shell's store. */
function setup(shell: ReturnType<typeof fakeShell>, native: NativeProxyStore | null = createNativeProxyStore(shell.invoke)) {
  const opened: string[] = [];
  const statuses: string[] = [];
  const remote = remoteNativeProxyStore((q) => answerNativeProxy(native ?? undefined, structuredClone(q)));
  const m = new ProxyManager({
    idle: () => true, media: () => undefined, status: (s) => statuses.push(s.items[0]?.state ?? "-"), swapped: () => undefined,
    native: () => (native ? remote : undefined), openPath: async (p) => { opened.push(p); return handle(60, 2, 1280, 720); },
    store: () => new MemoryStore(), planner: async () => planner(), canEncode: async () => { throw new Error("the web encoder check is not used for native items"); },
    tier: "high", retryDelays: [],
  });
  return { m, opened, statuses };
}

const until = async (cond: () => boolean, ms = 2000) => {
  const t0 = Date.now();
  while (!cond()) { if (Date.now() - t0 > ms) throw new Error("timed out"); await new Promise((r) => setTimeout(r, 5)); }
};

test("desktop proxies: a 4K file opened by path is built natively segment by segment, listed after each, and the preview reads the native files", async () => {
  const shell = fakeShell();
  const { m, opened } = setup(shell);
  assert.equal(await m.register("a", handle(150, 1), "fp-1", 9_000_000, "/videos/a.mp4"), true);
  await until(() => m.status().items[0]!.state === "ready");
  assert.deepEqual(shell.calls, ["open /videos/a.mp4", "segment 0", "manifest 0", "segment 1", "manifest 0,1", "segment 2", "manifest 0,1,2", "close 1"]);
  assert.equal(shell.open.size, 0, "the build's native decoder is closed");
  const it = m.status().items[0]!;
  assert.equal(it.source, "proxy");
  assert.equal(it.progress, 1);
  assert.equal(m.status().bytes, 3000);
  const p = m.handle("a")!;
  const f = await p.videoFrame(70);
  assert.equal(f.index, 70);
  assert.equal(f.width, 1280);
  f.release();
  assert.deepEqual(opened, ["/data/proxies/proxy_fp-1_v1-720p-g30-avc/1.mp4"]);
  m.dispose();
});

test("desktop proxies: after an interrupt the listed segments are kept, an unlisted one and a partial file are dropped, and only the rest is built", async () => {
  const shell = fakeShell();
  const d = shell.dir("proxy/fp-2/v1-720p-g30-avc");
  d.files.set(0, 1000);
  d.files.set(1, 400); // finished when the app quit, never listed
  d.tmp.add(2); // cut short
  d.manifest = JSON.stringify({ v: 1, segments: 3, segFrames: 60, frames: 150, done: [0], state: { kind: "building", segment: 1 } });
  const { m, statuses } = setup(shell);
  await m.register("a", handle(150, 1), "fp-2", 9_000_000, "/videos/b.mp4");
  await until(() => m.status().items[0]!.state === "ready");
  assert.deepEqual(shell.calls, ["drop 1", "open /videos/b.mp4", "segment 1", "manifest 0,1", "segment 2", "manifest 0,1,2", "close 1"]);
  assert.equal(d.tmp.size, 0);
  assert.ok(!statuses.includes("failed"));
  m.dispose();
});

test("desktop proxies: a finished native proxy from an earlier session is used at once; 'Clear lighter copies' deletes the native files and does not rebuild", async () => {
  const shell = fakeShell();
  const d = shell.dir("proxy/fp-3/v1-720p-g30-avc");
  for (const s of [0, 1, 2]) d.files.set(s, 1000);
  d.manifest = JSON.stringify({ v: 1, segments: 3, segFrames: 60, frames: 150, done: [0, 1, 2], state: { kind: "ready" } });
  const { m } = setup(shell);
  await m.register("a", handle(150, 1), "fp-3", 9_000_000, "/videos/c.mp4");
  assert.equal(m.status().items[0]!.state, "ready");
  assert.ok(!shell.calls.some((c) => c.startsWith("segment")));
  await m.clear();
  assert.ok(shell.calls.includes("clear"));
  assert.equal(shell.dirs.size, 0);
  assert.equal(m.handle("a"), undefined);
  assert.equal(m.status().items[0]!.reason, "cleared");
  assert.equal(m.status().bytes, 0);
  m.dispose();
});

test("desktop proxies: no native builder (a shell without the decoder) or no H.264 encoder means no proxy, and a failing segment fails the build without listing it", async () => {
  const none = setup(fakeShell(), null);
  assert.equal(await none.m.register("a", handle(150, 1), "fp-4", 9_000_000, "/videos/d.mp4"), false);
  none.m.dispose();

  const noEnc = fakeShell({ h264: "none" });
  const n = setup(noEnc);
  assert.equal(await n.m.register("a", handle(150, 1), "fp-5", 9_000_000, "/videos/e.mp4"), false);
  assert.equal(n.m.status().items[0]!.state, "unsupported");
  n.m.dispose();

  const bad = fakeShell({ failSegment: 1 });
  const b = setup(bad);
  await b.m.register("a", handle(150, 1), "fp-6", 9_000_000, "/videos/f.mp4");
  await until(() => b.m.status().items[0]!.state === "failed");
  assert.deepEqual(bad.calls.filter((c) => c.startsWith("manifest")), ["manifest 0"]);
  assert.equal(bad.calls.filter((c) => c === "segment 1").length, 3, "a failing segment is tried 3 times");
  assert.equal(bad.open.size, 0);
  b.m.dispose();
});

test("desktop proxies: the desktop API carries the native store, and the round trip reports errors as values", async () => {
  const shell = fakeShell();
  const api = createDesktopApi(shell.invoke, async () => () => undefined);
  assert.ok(api.proxies);
  assert.equal(await api.proxies.canEncode(), true);
  assert.deepEqual(await answerNativeProxy(undefined, { op: "clear" }), { error: "no native proxy builder in this build" });
  const r = await answerNativeProxy(createNativeProxyStore((async () => { throw new Error("boom"); }) as never), { op: "manifest", key: "k" });
  assert.deepEqual(r, { error: "boom" });
});
