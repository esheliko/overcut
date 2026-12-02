/**
 * The heavy-media check (E3) inside the app (/diagnostics, docs/features/vfr-drift.md "Device run"): the same steps as `tests/perf/e3.mjs`, with
 * nothing installed. 1. Make the 4K long-GOP test clip on this device (`makeTestClip`). 2. Build the 30 min project through the engine's edit ops
 * (`e3Ops`, the ops the UI sends). 3. Drive the real preview (PreviewHost: Worker, decoders, compositor, player, quality ladder) on a hidden canvas:
 * play 20 s from the start, 20 seeks, play 10 s in the middle and 10 s before the end. 4. Time 20 edit ops. 5. Report dropped frames, lateness p95,
 * seek p50/p95, op latency p95 and the page's peak JS heap as an `overcut_device_report` line (`npm run perf:device` reads it).
 * The timed part plays from the LIGHTER COPY (proxy), as E3 asks: before it, the check switches the test clip's copy on and waits until it is made
 * (or reused) and the preview reads from it (`t_proxy_ms`). With `withOriginal` the same timed part runs again from the original file (switched
 * off), so both are in the report: `tests.e3` (proxy, what `npm run perf:device` reads) and `tests.e3_original`.
 */
import { E3_CLIP, PROJECT_SCHEMA_VERSION, createEngine, fingerprintFile, makeTestClip, type Project } from "@app/engine-client";
import { fingerprint } from "../media/cache";
import { getProxyStatus, setProxyMode } from "../media/proxy-state";
import { PreviewHost } from "../preview/host";
import { E3, TICKS, e3Ops, pct, runSources, seekTargets, type E3Source } from "./e3project";

export interface E3Options {
  /** Container smoke: a 1 min project of a small 10 s clip, playback times scaled by 0.1. */
  quick?: boolean;
  /** Also time the original file after the proxy run (both in the report, proxy first). */
  withOriginal?: boolean;
  progress?(phase: E3Phase, frac: number, source?: E3Source): void;
  cancelled?(): boolean;
}
export type E3Phase = "media" | "project" | "proxy" | "play" | "seek" | "edit";

export interface E3Result {
  /** The `tests.e3` numbers (same keys as tests/perf/e3.mjs), played from the proxy. */
  e3: Record<string, number | string>;
  /** The same, played from the original file (only with `withOriginal`). */
  original?: Record<string, number | string>;
  /** The whole line for `npm run perf:device`. */
  report: string;
}

const hex = (n: number): string => n.toString(16).padStart(32, "0");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Stats = { presented: number; dropped: number; stalls: number; late: number[]; scrubMs: number[]; firstUpdateMs: number[]; audioUnderruns?: number; yieldedToAudio?: number; ladder?: { rung: number; name: string; downs: number; ups: number } };

/** The page's JS heap now (MB), where the browser tells it (Chrome); undefined elsewhere. */
function heapMb(): number | undefined {
  const m = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
  return m ? m.usedJSHeapSize / 2 ** 20 : undefined;
}

export async function runE3(o: E3Options = {}): Promise<E3Result> {
  const quick = !!o.quick;
  const scale = quick ? 0.1 : 1; // e3.mjs `--minutes`: a scale on its 40 s of playback
  const clips = quick ? 6 : E3.clips;
  const size = quick ? { width: 640, height: 360 } : { width: E3_CLIP.width, height: E3_CLIP.height };
  const cancelled = () => !!o.cancelled?.();
  const check = () => { if (cancelled()) throw new Error("cancelled"); };
  // The preview and its audio output are made first, while the click that started the check is still on the stack (browsers start sound only then).
  const canvas = document.createElement("canvas");
  canvas.width = 960; canvas.height = 540;
  canvas.style.cssText = "position:fixed;left:-9999px;top:0;width:960px;height:540px";
  document.body.appendChild(canvas);
  const host = new PreviewHost(canvas, { onFrame: () => undefined, onState: () => undefined, onError: () => undefined });
  host.unlockAudio();
  let peak = heapMb() ?? 0;
  const heapTimer = setInterval(() => { peak = Math.max(peak, heapMb() ?? 0); }, 1000);
  const setup: Record<string, number> = {};
  let lapT = performance.now();
  const mark = (name: string): void => { const n = performance.now(); setup[name] = Math.round(n - lapT); lapT = n; };
  const media = hex(2);
  try {
    // 1. The source clip (E3: 3840x2160, 30 fps, 10 s, a keyframe every 2 s, a tone).
    const file = await makeTestClip({ ...E3_CLIP, ...size, ...(quick ? { bitrate: 1_000_000 } : {}), progress: (f) => o.progress?.("media", f), cancelled });
    mark("t_media_ms");
    check();
    // 2. The project, built by the engine's edit ops.
    o.progress?.("project", 0);
    const engine = await createEngine();
    const ids = { seq: hex(3), media, v1: hex(4), a1: hex(5) };
    const base = {
      id: hex(1), name: E3.name, schema_version: PROJECT_SCHEMA_VERSION,
      media: [{ id: ids.media, kind: "video", name: file.name, uri: `file:${file.name}` }],
      sequences: [{ id: ids.seq, name: "main", frame_rate: { num: 30, den: 1 }, resolution: size, sample_rate: 48000,
        tracks: [{ id: ids.v1, kind: "video", locked: false, muted: false, name: "V1", clips: [] }, { id: ids.a1, kind: "audio", locked: false, muted: false, name: "A1", clips: [] }] }],
    } as unknown as Project;
    await engine.editing.open(base);
    const ops = e3Ops(ids, clips, size);
    for (let i = 0; i < ops.length; i += 200) await engine.editing.apply(ops.slice(i, i + 200));
    const project = await engine.editing.project();
    const endTicks = clips * E3.clipSeconds * TICKS;
    mark("t_project_ms");
    // 3. The preview: the same Worker, decoders and player as the editor.
    await Promise.race([host.ready, sleep(15_000).then(() => { throw new Error("the preview did not start in 15 s"); })]);
    host.resize(960, 540);
    // The preview registers a lighter copy only for media with a fingerprint (the editor sends the same: `useWorkerMedia`).
    const fp = `${fingerprint({ hash: await fingerprintFile(engine, file), uri: `file:${file.name}` })}-${file.size}`;
    setProxyMode(ids.media, "on");
    host.send({ type: "media", id: ids.media, file, fp });
    host.configure({ project: JSON.stringify(project), sequence: ids.seq, rate: { num: 30, den: 1 }, size, endTicks });
    for (let i = 0; i < 150 && (await host.rpc<unknown[]>({ name: "frames" })).length === 0; i++) await sleep(100);
    if ((await host.rpc<unknown[]>({ name: "frames" })).length === 0) throw new Error("the test clip could not be opened by the decoder");
    const stats = () => host.rpc<Stats>({ name: "stats" });
    const seek = async (f: number) => { host.player.seek(f); await sleep(0); };
    const endFrame = Math.floor((endTicks / TICKS) * 30);

    /** Switches the preview to `source` and waits until its status says it reads from there (for the proxy: until the copy is complete). */
    const use = async (source: E3Source): Promise<void> => {
      setProxyMode(ids.media, source === "proxy" ? "on" : "off");
      const t0 = performance.now();
      for (;;) {
        check();
        const item = getProxyStatus()?.items.find((x) => x.id === ids.media);
        if (item?.source === source && (source === "original" || item.state === "ready")) break;
        if (source === "proxy" && item) {
          if (item.state === "unsupported") throw new Error("this device cannot make a lighter copy (no H.264 encoder)");
          if (item.state === "failed" && !item.retrying) throw new Error("the lighter copy could not be made");
          o.progress?.("proxy", item.progress, source);
        }
        if (!item && performance.now() - t0 > 30_000) throw new Error("the preview did not report the lighter copy in 30 s");
        await sleep(200);
      }
      await sleep(500); // the player drops its decode feeds and redraws from the new source
    };

    const measure = async (source: E3Source): Promise<Record<string, number | string>> => {
      const lap = { t: performance.now(), ms: {} as Record<string, number> };
      const mark = (name: string): void => { const n = performance.now(); lap.ms[name] = Math.round(n - lap.t); lap.t = n; };
      const before = await stats();
      let played = 0;
      const total = 40 * scale;
      const play = async (from: number, seconds: number) => {
        await seek(from);
        await sleep(300);
        host.player.toggle();
        const t0 = performance.now();
        while (performance.now() - t0 < seconds * 1000) { check(); await sleep(200); o.progress?.("play", Math.min(1, (played + (performance.now() - t0) / 1000) / total), source); }
        host.player.toggle();
        played += seconds;
      };
      await play(0, 20 * scale);
      const n0 = (await stats()).scrubMs.length;
      const targets = seekTargets(endFrame);
      for (let i = 0; i < targets.length; i++) { check(); await seek(targets[i]!); await sleep(500); o.progress?.("seek", (i + 1) / targets.length, source); }
      const s1 = await stats();
      const scrub = s1.scrubMs.slice(n0);
      const first = s1.firstUpdateMs.slice(-20);
      await play(Math.floor(endFrame / 2), 10 * scale);
      await play(endFrame - 12 * 30 * (quick ? 0.25 : 1), 10 * scale);
      const s = await stats();
      mark("t_play_ms");
      const presented = s.presented - before.presented;
      const dropped = s.dropped - before.dropped;
      // 4. Op latency while editing: 20 moves of a V2 overlay clip and back, each timed from apply to the engine's answer.
      const p = await engine.editing.project();
      const v2 = p.sequences[0]!.tracks.find((t) => t.name === "V2")!;
      const lat: number[] = [];
      for (let i = 0; i < 20; i++) {
        const c = v2.clips[i % v2.clips.length]!;
        const t = performance.now();
        await engine.editing.apply([{ op: "move", clip: c.id, track: v2.id, start: Number(c.start) + (i % 2 ? 0 : TICKS / 30) } as never]);
        lat.push(performance.now() - t);
        o.progress?.("edit", (i + 1) / 20, source);
      }
      mark("t_edit_ms");
      peak = Math.max(peak, heapMb() ?? 0);
      return {
        project: quick ? `${E3.name} (quick: ${clips * E3.clipSeconds} s, ${size.width}x${size.height})` : E3.name, played_s: 40 * scale, presented, dropped,
        dropped_pct: presented + dropped ? (100 * dropped) / (presented + dropped) : 0,
        late_p95_ms: pct(s.late.slice(-presented), 0.95) ?? -1, scrub_first_p50_ms: pct(first, 0.5) ?? -1, scrub_exact_p50_ms: pct(scrub, 0.5) ?? -1, scrub_exact_p95_ms: pct(scrub, 0.95) ?? -1,
        op_latency_p95_ms: pct(lat, 0.95) ?? -1, peak_js_heap_mb: peak > 0 ? peak : -1,
        audio_underruns: (s.audioUnderruns ?? 0) - (before.audioUnderruns ?? 0), ladder: s.ladder ? `${s.ladder.name} (down ${s.ladder.downs}, up ${s.ladder.ups})` : "off",
        runner: "in-app", ...setup, ...lap.ms,
      };
    };

    const runs = await runSources({ use, measure, now: () => performance.now() }, !!o.withOriginal);
    const e3 = runs.proxy!;
    const tests = { e3, ...(runs.original ? { e3_original: runs.original } : {}) };
    const report = JSON.stringify({ overcut_device_report: 1, at: new Date().toISOString(), ua: navigator.userAgent, app: "diagnostics e3 (in-app)", device: { platform: navigator.platform, cores: navigator.hardwareConcurrency }, tests });
    return { e3, ...(runs.original ? { original: runs.original } : {}), report };
  } finally {
    setProxyMode(media, "auto"); // the test clip's switch is not kept
    clearInterval(heapTimer);
    host.dispose();
    canvas.remove();
  }
}
