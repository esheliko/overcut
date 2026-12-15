// The analysis Worker's entry point (`new Worker(new URL("./analysis-worker-entry.ts", import.meta.url), { type: "module" })`, spawned from
// `index.ts` for each "Split into scenes" or "Remove silent parts" job).
import { reportWorkerNetwork } from "./net-report";
reportWorkerNetwork();
import { openWasmEvaluator, openWasmMedia } from "./wasm";
import { serveAnalysisWorker, type AnalysisWorkerScope } from "./analysis-worker";
import { openBlobMedia } from "./export/blob-media";
import type { DrawableFrame } from "./export/media";
import { SCENE_H, SCENE_W, yuvToTiny } from "./scenes";
// `export/storage.ts` and `wasm.ts` load these lazily; importing them here keeps them in this bundle (a Worker bundle cannot be split).
import { opfsJobStore } from "./export/job-store";
import { canvasStill } from "./export/image-env";
void opfsJobStore;
void canvasStill;

let ctx: OffscreenCanvasRenderingContext2D | null = null;
let rgbaOut: Uint8ClampedArray | null = null;
let planes: Uint8Array | null = null;
let planeCopyBroken = false;

/**
 * Raw YUV planes (I420 / I420A / NV12, 8 bit) sampled straight to SCENE_W x SCENE_H RGBA (`yuvToTiny`): no full-size draw and no readback of
 * a scaled canvas, which was ~90 % of the time on a 20 minute clip. Returns null for any other layout (the canvas path takes it).
 */
async function tinyFromPlanes(vf: VideoFrame): Promise<Uint8ClampedArray | null> {
  const fmt = vf.format;
  if (planeCopyBroken || (fmt !== "I420" && fmt !== "I420A" && fmt !== "NV12")) return null;
  const size = vf.allocationSize();
  if (!planes || planes.byteLength < size) planes = new Uint8Array(size);
  let layout: PlaneLayout[];
  try {
    layout = await vf.copyTo(planes);
  } catch {
    planeCopyBroken = true; // a GPU-only frame on this device: stop trying
    return null;
  }
  const w = vf.visibleRect?.width ?? vf.displayWidth, h = vf.visibleRect?.height ?? vf.displayHeight;
  return yuvToTiny(planes, layout, fmt === "NV12", w, h, (rgbaOut ??= new Uint8ClampedArray(SCENE_W * SCENE_H * 4)));
}

/** A decoded picture at SCENE_W x SCENE_H: YUV planes sampled directly when possible, else the browser scales a VideoFrame or bitmap; raw RGBA is sampled (nearest). */
async function tiny(f: DrawableFrame): Promise<Uint8Array | Uint8ClampedArray> {
  const s = f.source;
  if ("rgba" in s) {
    const out = (rgbaOut ??= new Uint8ClampedArray(SCENE_W * SCENE_H * 4));
    for (let y = 0; y < SCENE_H; y++) {
      const sy = Math.min(f.height - 1, Math.floor(((y + 0.5) * f.height) / SCENE_H));
      for (let x = 0; x < SCENE_W; x++) {
        const sx = Math.min(f.width - 1, Math.floor(((x + 0.5) * f.width) / SCENE_W));
        const p = (sy * f.width + sx) * 4, q = (y * SCENE_W + x) * 4;
        out[q] = s.rgba[p]!; out[q + 1] = s.rgba[p + 1]!; out[q + 2] = s.rgba[p + 2]!; out[q + 3] = 255;
      }
    }
    return out;
  }
  if (typeof VideoFrame !== "undefined" && s instanceof VideoFrame) {
    const fast = await tinyFromPlanes(s);
    if (fast) return fast;
  }
  ctx ??= new OffscreenCanvas(SCENE_W, SCENE_H).getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("No 2D canvas in this worker.");
  ctx.drawImage(s, 0, 0, SCENE_W, SCENE_H);
  return ctx.getImageData(0, 0, SCENE_W, SCENE_H).data;
}

serveAnalysisWorker(self as unknown as AnalysisWorkerScope, {
  openVideo: async (blob, name) => (await openBlobMedia(await openWasmMedia(), blob, 48_000, name)).video,
  tiny,
  openEvaluator: openWasmEvaluator,
  now: () => performance.now(),
});
