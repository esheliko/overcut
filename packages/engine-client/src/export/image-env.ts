import type { StreamTargetChunk } from "mediabunny";
import type { Project } from "../model.generated";
import type { FrameDescription, MediaApi } from "../types";
import { layerOf, syntheticLayerOf, type GpuLayer, type GpuRenderer } from "../render";
import { createTextLayers } from "../text";
import type { DrawableFrame } from "./media";
import type { ExportEnv } from "./pipeline";
import { planExport, type ExportPlan } from "./plan";
import type { ExportStorage } from "./storage";
import { openUsedMedia } from "./web-env";
import { ExportError, type ExportSettings, type ImageExportSettings, type StillFormat } from "./types";

/** The Rust encoder (`ImageEncoder` in crates/wasm/src/image_export.rs) as the worker uses it. */
export interface ImageEncoderLike {
  push(frame: Uint8Array): Uint8Array;
  finish(): Uint8Array;
  patch_count(): number;
  patch_offset(i: number): number;
  patch_bytes(i: number): Uint8Array;
  free(): void;
}

/** Everything that encodes pictures: the Rust encoders (wasm) and the browser's own JPEG / WebP still encoder. Tests pass a fake. */
export interface ImageCodec {
  create(kind: "gif" | "apng" | "png" | "webp" | "zip", width: number, height: number, fpsNum: number, fpsDen: number, frames: number, loops: number, dither: boolean, stem: string, ext: string): ImageEncoderLike;
  encodePng(rgba: Uint8Array, width: number, height: number): Uint8Array;
  /** One still from RGBA pixels with the browser's encoder; throws `ExportError("unsupported")` when it cannot write `type` (Safari has no WebP encoder). */
  encodeStill(rgba: Uint8Array, width: number, height: number, type: "image/jpeg" | "image/webp", quality: number): Promise<Uint8Array>;
}

const MIME: Record<StillFormat, string> = { png: "image/png", jpeg: "image/jpeg", webp: "image/webp" };
const EXT: Record<StillFormat, string> = { png: "png", jpeg: "jpg", webp: "webp" };
/** GIF delays are whole centiseconds and browsers slow anything under 2 cs down to 10 cs: 50 fps is the real ceiling (`MAX_GIF_FPS` in Rust). */
export const MAX_GIF_FPS = 50;

/** Browser still encoding through an `OffscreenCanvas` (worker-safe). The answer's type is checked: a browser without the encoder silently returns PNG. */
export async function canvasStill(rgba: Uint8Array, width: number, height: number, type: "image/jpeg" | "image/webp", quality: number): Promise<Uint8Array> {
  const canvas = new OffscreenCanvas(width, height);
  const g = canvas.getContext("2d");
  if (!g) throw new ExportError("unsupported", "This browser cannot draw pictures off screen.");
  g.putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer as ArrayBuffer, rgba.byteOffset, rgba.byteLength), width, height), 0, 0);
  const blob = await canvas.convertToBlob({ type, quality });
  if (blob.type !== type) throw new ExportError("unsupported", `This browser cannot save ${type === "image/webp" ? "WebP" : "JPEG"} pictures. Choose PNG or GIF instead.`);
  return new Uint8Array(await blob.arrayBuffer());
}

/** File extension, MIME type and Rust encoder of an image export. */
export function imageOutput(img: ImageExportSettings): { ext: string; mime: string; encoder: "gif" | "apng" | "png" | "webp" | "zip" | null; frameType: StillFormat | null } {
  const still = img.format ?? "png";
  switch (img.kind) {
    case "gif": return { ext: "gif", mime: "image/gif", encoder: "gif", frameType: null };
    case "apng": return { ext: "png", mime: "image/apng", encoder: "apng", frameType: null };
    case "webp": return { ext: "webp", mime: "image/webp", encoder: "webp", frameType: "webp" };
    case "still": return { ext: EXT[still], mime: MIME[still], encoder: still === "png" ? "png" : null, frameType: still === "png" ? null : still };
    case "sequence": return { ext: "zip", mime: "application/zip", encoder: "zip", frameType: still };
  }
}

export interface ImageEnvInput {
  jobId: string;
  project: Project;
  settings: ExportSettings & { image: ImageExportSettings };
  storage: ExportStorage;
  evaluate(sequence: string, ticks: number, audioSamples: number): FrameDescription;
  media?: MediaApi;
  openRenderer(canvas: OffscreenCanvas): Promise<GpuRenderer>;
  codec: ImageCodec;
  onStage?(stage: string, info?: { video?: string; audio?: string }): void;
}

/** One composited output picture: raw RGBA for the Rust encoders, or an already encoded still (JPEG / WebP / PNG). */
export interface ImageFrame {
  data: Uint8Array;
  close(): void;
}

export interface ImageEnv {
  env: ExportEnv<ImageFrame>;
  plan: ExportPlan;
  fileName: string;
  path: string;
  mime(): string;
  capture(): "readback";
  dispose(): void;
  warnings: string[];
  codecs: string;
  journal?: undefined;
  restarted?: undefined;
}

/**
 * The image export (M2-032): the same evaluate -> decode -> composite as a video export, read back as RGBA, then a Rust encoder (GIF, APNG, PNG,
 * the animated WebP container, the ZIP of a sequence) or the browser's JPEG / WebP encoder, written straight to the OPFS file in frame order. No sound.
 */
export async function createImageEnv(input: ImageEnvInput): Promise<ImageEnv> {
  const { project, settings, codec } = input;
  const img = settings.image;
  const stage = input.onStage ?? (() => undefined);
  const base = planExport(project, settings);
  // A still is one frame (the first of the range); pictures carry no sound.
  const plan: ExportPlan = { ...base, totalFrames: img.kind === "still" ? 1 : base.totalFrames, totalSamples: 0, keyframeEvery: 1 };
  if (img.kind === "gif" && plan.fpsNum > MAX_GIF_FPS * plan.fpsDen) throw new ExportError("invalid_settings", `A GIF plays at most ${MAX_GIF_FPS} frames per second; choose a lower frame rate.`);
  if (plan.totalFrames > 65_535 && img.kind === "sequence") throw new ExportError("invalid_settings", "An image sequence holds at most 65 535 pictures; export a shorter range.");
  const out = imageOutput(img);
  const loops = Math.max(0, Math.min(65_535, Math.round(img.loops ?? 0)));
  const quality = Math.max(0, Math.min(1, img.quality ?? (img.kind === "webp" ? 0.8 : 0.92)));
  const codecs = img.kind === "still" || img.kind === "sequence" ? `${img.kind} ${out.frameType ?? "png"}` : img.kind;
  stage("preset", { video: `${codecs} ${plan.width}x${plan.height}` });

  stage("media");
  const { videoOf, dispose } = await openUsedMedia(plan, project, settings, input.media);
  stage("renderer");
  const canvas = new OffscreenCanvas(plan.width, plan.height);
  let renderer: GpuRenderer;
  try {
    renderer = await input.openRenderer(canvas);
    renderer.resize(plan.width, plan.height);
  } catch (e) {
    dispose();
    throw new ExportError("unsupported", `This device cannot composite video on the GPU (${e instanceof Error ? e.message : String(e)}).`);
  }
  // The browser's still encoder is checked before the file exists: no WebP encoder fails at 0%, not after the first frame.
  if (out.frameType && out.frameType !== "png") {
    try {
      await codec.encodeStill(new Uint8Array(4 * 4 * 4).fill(255), 4, 4, MIME[out.frameType] as "image/jpeg" | "image/webp", quality);
    } catch (e) {
      renderer.dispose();
      dispose();
      throw e instanceof ExportError ? e : new ExportError("unsupported", `This browser cannot encode ${out.frameType.toUpperCase()} pictures.`);
    }
  }
  const fileName = `${input.jobId}.${out.ext}`;
  stage("file");
  const file = await input.storage.create(fileName);
  stage("encoders");
  let enc: ImageEncoderLike | null = null;
  try {
    if (out.encoder) enc = codec.create(out.encoder, plan.width, plan.height, plan.fpsNum, plan.fpsDen, plan.totalFrames, loops, img.dither ?? true, "frame", EXT[img.format ?? "png"]);
  } catch (e) {
    await file.abort();
    renderer.dispose();
    dispose();
    throw new ExportError("invalid_settings", `Could not start the ${img.kind} encoder: ${e instanceof Error ? e.message : String(e)}`);
  }
  const writer = file.writable.getWriter();
  let position = 0;
  let pending: Promise<void> = Promise.resolve();
  let failed: unknown = null;
  const write = (data: Uint8Array, at = position): void => {
    if (data.byteLength === 0) return;
    if (at === position) position += data.byteLength;
    const chunk: StreamTargetChunk = { type: "write", data: data as Uint8Array<ArrayBuffer>, position: at };
    pending = pending.then(() => writer.write(chunk)).catch((e: unknown) => { failed ??= e; });
  };
  const check = (): void => {
    if (failed) throw new ExportError("storage_failed", `Could not write the export file: ${failed instanceof Error ? failed.message : String(failed)}`);
  };
  const seq = plan.sequence.resolution;
  const spent = { decode: 0, composite: 0, picture: 0 };
  const encodeFrame = async (rgba: Uint8Array): Promise<Uint8Array> => {
    if (!out.frameType) return rgba; // the Rust encoder takes the pixels
    if (out.frameType === "png") return codec.encodePng(rgba, plan.width, plan.height);
    return codec.encodeStill(rgba, plan.width, plan.height, MIME[out.frameType] as "image/jpeg" | "image/webp", quality);
  };
  // Titles (M3 W1-03): the same rasters and placement as the video exporters and the preview, every font loaded before the first frame.
  const texts = createTextLayers(project);
  let closed = false;
  const closeAll = (): void => {
    if (closed) return;
    closed = true;
    enc?.free();
    texts.dispose();
    renderer.dispose();
    dispose();
  };

  const env: ExportEnv<ImageFrame> = {
    plan,
    evaluate: (ticks, samples) => input.evaluate(settings.sequence, ticks, samples),
    render: async (desc) => {
      const drawn: DrawableFrame[] = [];
      try {
        const layers: GpuLayer[] = [];
        for (const layer of desc.layers) {
          if (layer.text) {
            const t = performance.now();
            const g = await texts.layer(layer, seq, plan);
            spent.composite += performance.now() - t;
            if (g) layers.push(g);
            continue;
          }
          const synthetic = syntheticLayerOf(layer, seq); // an adjustment layer or a nested clip (M4 T2-03): no media
          if (synthetic) { layers.push(synthetic); continue; }
          const v = videoOf(layer.media);
          if (!v) continue;
          const t = performance.now();
          const frame = await v.frame(layer.source_time);
          spent.decode += performance.now() - t;
          drawn.push(frame);
          layers.push(layerOf(layer, frame, seq));
        }
        const t = performance.now();
        const rgba = await renderer.readback(layers, seq, { width: plan.width, height: plan.height }, desc.background);
        spent.composite += performance.now() - t;
        const t2 = performance.now();
        const data = await encodeFrame(rgba);
        spent.picture += performance.now() - t2;
        return { data, close: () => undefined };
      } finally {
        for (const d of drawn) d.close();
      }
    },
    mix: async () => undefined,
    video: {
      encode: (frame) => {
        check();
        write(enc ? enc.push(frame.data) : frame.data);
      },
      ready: async () => {
        await pending;
        check();
      },
      flush: async () => {
        await pending;
        check();
      },
    },
    audio: { encode: () => undefined, ready: async () => undefined, flush: async () => undefined },
    finish: async () => {
      if (enc) {
        write(enc.finish());
        for (let i = 0; i < enc.patch_count(); i++) write(enc.patch_bytes(i), enc.patch_offset(i));
      }
      await pending;
      check();
      await writer.close();
      const fileBytes = await file.close();
      closeAll();
      return { fileBytes };
    },
    abort: async () => {
      await writer.abort().catch(() => undefined);
      await file.abort();
      closeAll();
    },
    now: () => performance.now(),
    peakQueue: () => 0,
    timing: () => ({ decode: spent.decode, composite: spent.composite, picture: spent.picture }),
  };
  return { env, plan, fileName, path: file.path, mime: () => out.mime, capture: () => "readback", dispose: closeAll, warnings: [], codecs };
}
