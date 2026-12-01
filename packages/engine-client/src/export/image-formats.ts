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
 * Bytes per output pixel per frame: deliberately on the high side for camera footage (noise defeats GIF's LZW and PNG's filters), so the dialog
 * warns early rather than late. The synthetic 1080p test pattern measures far lower (GIF 0.18, APNG 0.32, WebP 0.005: docs/features/export.md
 * "Image formats"); re-calibrate on real footage. The estimate is a guide: flat graphics shrink a lot, noisy footage grows.
 */
const BYTES_PER_PIXEL: Record<ImageFormatId, number> = {
  gif: 0.55,
  webp: 0.1,
  apng: 1.6,
  "still-png": 1.6,
  "still-jpeg": 0.15,
  "still-webp": 0.1,
  "seq-png": 1.6,
  "seq-jpeg": 0.15,
};

export function estimateImageBytes(id: ImageFormatId, width: number, height: number, frames: number): number {
  const opt = ALL.find((o) => o.id === id);
  const n = opt?.group === "still" ? 1 : Math.max(1, frames);
  return Math.round(width * height * n * BYTES_PER_PIXEL[id]) + 1024;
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
