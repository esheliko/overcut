/**
 * Builds a proxy in the preview Worker (docs/features/proxies.md): one sequential decode of the original (`MediaHandle.stream`), each frame drawn
 * scaled onto a reused OffscreenCanvas and encoded as H.264 into an independent 4 s MP4 per segment, stored in the cache, then listed in the
 * manifest. The job's states and the resume rule are Rust (`ProxyPlanner`): this file only does the I/O the job asks for. It waits whenever the user
 * plays or scrubs (`idle`), so it only takes what the foreground leaves. Export never reads the result.
 */
import { createProxyFrameWriter, createProxySegmentWriter, encoderScalesFrames, type ProxyFrameWriter, type MediaHandle, type ProxyJob, type ProxyPlan, type ProxyPlanner, type ProxySegmentWriter } from "@app/engine-client";
import type { MediaCache } from "../../media/cache";

export type ProxyBuildResult = "done" | "cancelled" | "failed";

export const manifestKey = (key: string): string => `${key}/m`;
export const segmentKey = (key: string, s: number): string => `${key}/${s}`;

export interface ProxyBuild {
  handle: MediaHandle;
  plan: ProxyPlan;
  planner: ProxyPlanner;
  cache: MediaCache;
  /** The job as resumed from storage (queued by the caller). Updated in place via `onJob`. */
  job: ProxyJob;
  cancelled(): boolean;
  idle(): boolean;
  /** After every state change (the caller shows progress and keeps the latest job). */
  onJob(job: ProxyJob): void;
  /** Test hook: whether the encoder scales decoded frames itself (default: detected once per browser). */
  fast?(): Promise<boolean>;
  /** Segments built at once (default: 2 on the fast path, 1 on the canvas path). */
  lanes?: number;
  /** The segment the playhead is in: the next segment is the first missing one from there (then wrapping to the start). */
  focus?(): number | undefined;
  /** Frames encoded into the segment being built (finer progress than whole segments). */
  partial?(frames: number): void;
  /**
   * Desktop, a file opened by path (D-01): the shell builds and stores each segment natively (`native_proxy_segment`) and keeps the manifest next
   * to the segments. Same job, same order, same waiting and retries; one segment at a time (the native call is one segment), nothing in `cache`.
   */
  native?: NativeSegments;
}

/** The native side of a desktop build: one call builds and stores a whole segment (rejects on failure); the manifest is stored beside it. */
export interface NativeSegments {
  segment(s: number): Promise<void>;
  saveManifest(job: ProxyJob): Promise<void>;
}

const NATIVE_DONE = new Uint8Array(0);

/** Runs of one segment before the build counts as failed (the manager then retries the whole build later, and the card offers Retry). */
export const SEGMENT_TRIES = 3;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const enc = new TextEncoder();

export async function buildProxy(b: ProxyBuild): Promise<ProxyBuildResult> {
  const { handle, plan, planner, cache } = b;
  const shape = plan.shape;
  let job = b.job;
  const step = async (e: Parameters<ProxyPlanner["step"]>[1]) => {
    const focus = b.focus?.();
    job = await planner.step(focus === undefined ? job : { ...job, focus }, e);
    b.onJob(job);
  };
  /** Waits until the foreground is quiet; reports the pause once. False = cancelled. */
  const quiet = async (): Promise<boolean> => {
    if (b.idle()) return !b.cancelled();
    if (job.state.kind === "building") await step({ kind: "yield" });
    while (!b.idle()) { if (b.cancelled()) return false; await sleep(120); }
    if (b.cancelled()) return false;
    await step({ kind: "begin" });
    return true;
  };

  const native = b.native;
  const direct = native ? false : await (b.fast ?? encoderScalesFrames)().catch(() => false);
  /** Segments built at once: two when the encoder scales frames itself (each its own decoder and encoder), else one (the canvas path). */
  const lanes = native ? 1 : Math.max(1, Math.min(b.lanes ?? (direct ? 2 : 1), 4));
  const flight = new Map<number, Segment>();
  /** Failed runs per segment (each retried with a fresh decoder and encoder up to `SEGMENT_TRIES` runs). */
  const tries = new Map<number, number>();
  let failed = false;

  /** Encodes segment `s` from its own decoder run (from the keyframe before it). Resolves to the MP4 bytes, or null when cancelled or failed. */
  const encodeSegment = (s: number, onFrames?: (n: number) => void): Segment => {
    const seg: Segment = { stop: false, frames: 0, bytes: Promise.resolve(null) };
    if (native) {
      // The shell decodes, scales, encodes and stores the segment in one call (it cannot stop halfway: a cancelled build waits for it, and the
      // unlisted file is dropped by the next resume).
      seg.bytes = native.segment(s).then(() => NATIVE_DONE, () => null);
      return seg;
    }
    seg.bytes = (async () => {
      const first = s * shape.segFrames;
      const end = Math.min(shape.frames, first + shape.segFrames);
      let stream: ReturnType<MediaHandle["stream"]> | undefined;
      let writer: ProxySegmentWriter | undefined;
      let fast: ProxyFrameWriter | undefined;
      try {
        stream = handle.stream(first, 3);
        let g: OffscreenCanvasRenderingContext2D | null = null;
        if (direct) fast = await createProxyFrameWriter(shape);
        else {
          const canvas = new OffscreenCanvas(shape.width, shape.height);
          g = canvas.getContext("2d", { alpha: false });
          if (!g) return null;
          writer = await createProxySegmentWriter(canvas, shape);
        }
        for (let next = first; next < end;) {
          // Waits whenever the user plays or scrubs: only what the foreground leaves.
          while (!b.idle() && !seg.stop && !b.cancelled()) await sleep(120);
          if (seg.stop || b.cancelled()) return null;
          const f = await stream.next();
          if (!f) return null; // the original ended early
          try {
            if (f.kind !== "gpu") return null; // CPU frames come from the desktop bridge, whose proxies are built natively (`native_proxy_segment`)
            if (fast) await fast.add(f.frame, f.index - first);
            else g!.drawImage(f.frame, 0, 0, shape.width, shape.height);
          } finally {
            f.release();
          }
          if (writer) await writer.add(f.index - first);
          next = f.index + 1;
          seg.frames = next - first;
          onFrames?.(seg.frames);
        }
        const bytes = fast ? await fast.finish() : await writer!.finish();
        fast = writer = undefined;
        return bytes;
      } catch {
        return null;
      } finally {
        stream?.close();
        if (writer) await writer.cancel().catch(() => undefined);
        if (fast) await fast.cancel().catch(() => undefined);
      }
    })();
    return seg;
  };

  /** Segments to start ahead of the one the job is on: the next missing ones in the job's order (from the focus, then wrapping). */
  const ahead = (s: number): number[] => {
    const out: number[] = [];
    for (let k = 1; k < shape.segments && out.length < lanes - 1; k++) {
      const c = (s + k) % shape.segments;
      if (!job.done.includes(c) && !flight.has(c)) out.push(c);
    }
    return out;
  };

  try {
    if (b.cancelled()) return "cancelled";
    await step({ kind: "begin" });
    while (job.state.kind === "building" || job.state.kind === "waiting") {
      if (!(await quiet())) return "cancelled";
      if (job.state.kind !== "building") continue;
      const s = job.state.segment;
      // Segments started earlier that the job no longer wants next (the playhead moved) keep running: they finish and are used when their turn comes.
      let seg = flight.get(s);
      if (!seg) { seg = encodeSegment(s); flight.set(s, seg); }
      for (const a of ahead(s)) flight.set(a, encodeSegment(a));
      // Progress shows the frames of the segment the job is on, one short of the whole segment until its file is stored and listed: progress
      // never claims a segment a reload would not find (resume rule).
      const segLen = Math.min(shape.frames, (s + 1) * shape.segFrames) - s * shape.segFrames;
      const timer = setInterval(() => b.partial?.(Math.min(seg!.frames, segLen - 1)), 200);
      let bytes: Uint8Array | null;
      try {
        for (;;) {
          const r = await Promise.race([seg.bytes, sleep(150).then(() => "tick" as const)]);
          if (r !== "tick") { bytes = r; break; }
          if (b.cancelled()) return "cancelled";
          if (!b.idle() && !(await quiet())) return "cancelled";
        }
      } finally {
        clearInterval(timer);
      }
      flight.delete(s);
      if (!bytes) {
        if (b.cancelled()) return "cancelled";
        // A segment run that ended early (the decoder or encoder was closed or reclaimed while the build waited for the player, a read error)
        // is tried again from its keyframe with a fresh decoder and encoder before the build gives up (W3-1).
        const n = (tries.get(s) ?? 0) + 1;
        tries.set(s, n);
        if (n < SEGMENT_TRIES) continue;
        failed = true;
        return "failed";
      }
      if (!native) {
        await cache.put(segmentKey(plan.key, s), bytes);
        if (!(await cache.has(segmentKey(plan.key, s)))) return "failed"; // storage full or blocked: no proxy, the original still plays
      }
      b.partial?.(0);
      await step({ kind: "done", segment: s });
      // Listed only after the file is complete (resume rule).
      if (native) await native.saveManifest(job);
      else await cache.put(manifestKey(plan.key), enc.encode(JSON.stringify(job)));
    }
    return job.state.kind === "ready" ? "done" : "failed";
  } catch {
    return "failed";
  } finally {
    for (const seg of flight.values()) seg.stop = true;
    await Promise.all([...flight.values()].map((x) => x.bytes.catch(() => null)));
    void failed;
  }
}

interface Segment { stop: boolean; frames: number; bytes: Promise<Uint8Array | null> }
