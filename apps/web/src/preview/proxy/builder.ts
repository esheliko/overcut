/**
 * Builds a proxy in the preview Worker (docs/features/proxies.md): one sequential decode of the original (`MediaHandle.stream`), each frame drawn
 * scaled onto a reused OffscreenCanvas and encoded as H.264 into an independent 4 s MP4 per segment, stored in the cache, then listed in the
 * manifest. The job's states and the resume rule are Rust (`ProxyPlanner`): this file only does the I/O the job asks for. It waits whenever the user
 * plays or scrubs (`idle`), so it only takes what the foreground leaves. Export never reads the result.
 */
import { createProxySegmentWriter, type MediaHandle, type ProxyJob, type ProxyPlan, type ProxyPlanner, type ProxySegmentWriter } from "@app/engine-client";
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
  /** Frames encoded into the segment being built (finer progress than whole segments). */
  partial?(frames: number): void;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const enc = new TextEncoder();

export async function buildProxy(b: ProxyBuild): Promise<ProxyBuildResult> {
  const { handle, plan, planner, cache } = b;
  const shape = plan.shape;
  let job = b.job;
  const step = async (e: Parameters<ProxyPlanner["step"]>[1]) => { job = await planner.step(job, e); b.onJob(job); };
  /** Waits until the foreground is quiet; reports the pause once. False = cancelled. */
  const quiet = async (): Promise<boolean> => {
    if (b.idle()) return !b.cancelled();
    if (job.state.kind === "building") await step({ kind: "yield" });
    while (!b.idle()) { if (b.cancelled()) return false; await sleep(120); }
    if (b.cancelled()) return false;
    await step({ kind: "begin" });
    return true;
  };

  let canvas: OffscreenCanvas | undefined;
  let g: OffscreenCanvasRenderingContext2D | null = null;
  let stream: ReturnType<MediaHandle["stream"]> | undefined;
  let next = -1;
  let writer: ProxySegmentWriter | undefined;
  try {
    if (b.cancelled()) return "cancelled";
    await step({ kind: "begin" });
    while (job.state.kind === "building" || job.state.kind === "waiting") {
      if (!(await quiet())) return "cancelled";
      if (job.state.kind !== "building") continue;
      const s = job.state.segment;
      const first = s * shape.segFrames;
      const end = Math.min(shape.frames, first + shape.segFrames);
      // One decoder run covers consecutive segments; a gap (a segment already on disk) starts a new run from its keyframe.
      if (!stream || next !== first) {
        stream?.close();
        stream = handle.stream(first, 3);
        next = first;
      }
      if (!canvas) {
        canvas = new OffscreenCanvas(shape.width, shape.height);
        g = canvas.getContext("2d", { alpha: false });
        if (!g) return "failed";
      }
      writer = await createProxySegmentWriter(canvas, shape);
      while (next < end) {
        if (!b.idle() && !(await quiet())) return "cancelled";
        if (b.cancelled()) return "cancelled";
        const f = await stream.next();
        if (!f) return "failed"; // the original ended early
        try {
          if (f.kind !== "gpu") return "failed"; // CPU frames come from the desktop bridge, whose proxies are built natively (`native_proxy_segment`)
          g!.drawImage(f.frame, 0, 0, shape.width, shape.height);
        } finally {
          f.release();
        }
        await writer.add(f.index - first);
        next = f.index + 1;
        b.partial?.(next - first);
      }
      const bytes = await writer.finish();
      writer = undefined;
      await cache.put(segmentKey(plan.key, s), bytes);
      if (!(await cache.has(segmentKey(plan.key, s)))) return "failed"; // storage full or blocked: no proxy, the original still plays
      b.partial?.(0);
      await step({ kind: "done", segment: s });
      await cache.put(manifestKey(plan.key), enc.encode(JSON.stringify(job))); // listed only after the file is complete (resume rule)
    }
    return job.state.kind === "ready" ? "done" : "failed";
  } catch {
    return "failed";
  } finally {
    stream?.close();
    if (writer) await writer.cancel().catch(() => undefined);
  }
}
