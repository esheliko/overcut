import type { ImageExportSettings } from "./types";

/** The picture formats the export dialog offers next to the video formats (M2-032). */
export type ImageFormatId = "gif" | "webp" | "apng" | "still-png" | "still-jpeg" | "still-webp" | "seq-png" | "seq-jpeg";

export interface ImageFormatOption {
  id: ImageFormatId;
  /** What the export settings carry for it. */
  image: ImageExportSettings;
  /** Animated (several frames, plays in a loop), a single still, or a ZIP of numbered pictures. */
  group: "animated" | "still" | "sequence";
}

const ALL: ImageFormatOption[] = [
  { id: "gif", image: { kind: "gif" }, group: "animated" },
  { id: "webp", image: { kind: "webp" }, group: "animated" },
  { id: "apng", image: { kind: "apng" }, group: "animated" },
  { id: "still-png", image: { kind: "still", format: "png" }, group: "still" },
  { id: "still-jpeg", image: { kind: "still", format: "jpeg" }, group: "still" },
  { id: "still-webp", image: { kind: "still", format: "webp" }, group: "still" },
  { id: "seq-png", image: { kind: "sequence", format: "png" }, group: "sequence" },
  { id: "seq-jpeg", image: { kind: "sequence", format: "jpeg" }, group: "sequence" },
];

/**
 * When to warn before an image export (the dialog shows a note, the person can still go ahead). GIF has no inter-frame compression worth the
 * name: a long or large one is tens of MB that many sites refuse and every page loads slowly.
 */
export const IMAGE_LIMITS = { warnBytes: 50 * 1024 * 1024, warnSeconds: 30 } as const;

/**
 * A measured sample of the picture being exported (W3-4): bytes per pixel of one real frame, drawn `width` pixels wide and compressed by the
 * browser as PNG (and, where it can, JPEG at 0.92 and WebP at 0.8). The dialog takes it from the preview; without it the defaults below apply.
 */
export interface ImageSample {
  width: number;
  png: number;
  jpeg?: number;
  webp?: number;
}

/**
 * The size model (W3-4). Bytes per pixel fall as a picture gets larger (the same detail spread over more pixels): measured on the wave-3 audit
 * footage, PNG is 0.135 B/px at 1920 wide and 0.22 at 720, i.e. about `(width_ref / width) ^ 0.5`. Per format, a factor on the PNG figure:
 * GIF (256 colours, LZW) about half; APNG and PNG sequences as PNG (moving footage gains little from frame deltas); animated WebP (lossy 0.8)
 * a bit under a WebP still. Defaults are the audit footage's measured figures at 1920 wide (PNG still 280 KB, PNG sequence 17.5 MB, APNG
 * 3.85 MB, GIF 0.54 MB: `tests/unit/export-image-estimate.test.ts`); a sample from the person's own picture replaces them.
 */
const SCALE_EXPONENT = 0.5;
const DEFAULT_SAMPLE: Required<ImageSample> = { width: 1920, png: 0.135, jpeg: 0.07, webp: 0.035 };
const FACTOR: Record<ImageFormatId, { base: "png" | "jpeg" | "webp"; k: number }> = {
  gif: { base: "png", k: 0.5 },
  apng: { base: "png", k: 1 },
  "still-png": { base: "png", k: 1 },
  "seq-png": { base: "png", k: 1.04 },
  webp: { base: "webp", k: 0.9 },
  "still-webp": { base: "webp", k: 1 },
  "still-jpeg": { base: "jpeg", k: 1 },
  "seq-jpeg": { base: "jpeg", k: 1 },
};

/** Bytes per pixel of `id` at `width`, from `sample` (or the defaults). */
export function imageBytesPerPixel(id: ImageFormatId, width: number, sample?: ImageSample | null): number {
  const f = FACTOR[id];
  const s = sample ?? DEFAULT_SAMPLE;
  // A sample without JPEG/WebP (no browser encoder) scales the default ratio to PNG by its own PNG figure.
  const at = s[f.base] ?? (DEFAULT_SAMPLE[f.base] / DEFAULT_SAMPLE.png) * s.png;
  return at * f.k * Math.pow(s.width / Math.max(1, width), SCALE_EXPONENT);
}

export function estimateImageBytes(id: ImageFormatId, width: number, height: number, frames: number, sample?: ImageSample | null): number {
  const opt = ALL.find((o) => o.id === id);
  const n = opt?.group === "still" ? 1 : Math.max(1, frames);
  return Math.round(width * height * n * imageBytesPerPixel(id, width, sample)) + 1024;
}

/** `big`: the estimate is above `IMAGE_LIMITS.warnBytes`; `long`: an animation or sequence longer than `IMAGE_LIMITS.warnSeconds`. */
export function imageWarnings(id: ImageFormatId, bytes: number, seconds: number): ("big" | "long")[] {
  if (ALL.find((o) => o.id === id)?.group === "still") return [];
  const out: ("big" | "long")[] = [];
  if (bytes > IMAGE_LIMITS.warnBytes) out.push("big");
  if (seconds > IMAGE_LIMITS.warnSeconds) out.push("long");
  return out;
}

type StillProbe = (type: string) => Promise<boolean>;

const canvasProbe: StillProbe = async (type) => {
  try {
    const c = new OffscreenCanvas(2, 2);
    c.getContext("2d")?.fillRect(0, 0, 2, 2);
    return (await c.convertToBlob({ type })).type === type;
  } catch {
    return false;
  }
};

/** The picture formats this browser can write. GIF, APNG and PNG are ours (always there); JPEG and WebP need the browser's encoder (Safari has no WebP one). */
export async function probeImageFormats(probe: StillProbe = canvasProbe): Promise<ImageFormatOption[]> {
  const [webp, jpeg] = await Promise.all([probe("image/webp"), probe("image/jpeg")]);
  return ALL.filter((o) => (o.image.kind === "webp" || o.image.format === "webp" ? webp : o.image.format === "jpeg" ? jpeg : true));
}
