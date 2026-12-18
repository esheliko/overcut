/**
 * Memory policy (docs/features/memory.md): one table of caps per device tier, and the rule for what is dropped under pressure.
 * Pure: numbers in, numbers out. The runtime (`index.ts`) detects the tier and tells every registered cache to apply its caps.
 */
import { deviceTier, type Tier } from "../preview/strip/policy";

export type { Tier };

/** How hard to let go. `soft`: the page is hidden (the OS may kill it soon), keep a little. `hard`: an allocation failed or the heap is nearly full, keep nothing rebuildable. */
export type ShedLevel = "soft" | "hard";

const MB = 1024 * 1024;

export interface Caps {
  /** Decoded frames kept around the playhead (player `FrameCache`, worker): bytes and count. */
  frameBytes: number;
  frameCount: number;
  /** Decoded frames one playback feed may hold ahead of the playhead (each clip's decoder). */
  streamFrames: number;
  /** Timeline filmstrip bitmaps (main thread `ThumbService`) and the copies the preview worker keeps (`ThumbStore`). */
  thumbBitmaps: number;
  workerThumbs: number;
  /** Rendered waveform tiles, RGBA bytes (main thread). */
  waveTileBytes: number;
  /** Disk-backed derived caches (OPFS). Not RAM, but the memory fallback store (no OPFS) counts against RAM, so it uses `memoryStoreBytes`. */
  stripBytes: number;
  posterBytes: number;
  /** Undo steps the engine keeps (0 = unlimited). A step costs ~0.2 KB for typical edits (docs/PERFORMANCE.md), so these are far above what anyone undoes; they only bound a runaway session. */
  undoSteps: number;
  /** Cap for any derived cache that falls back to a `MemoryStore`. */
  memoryStoreBytes: number;
  /** Segments the proxy / strip builders may build at once (their decoders + encoders hold surfaces). */
  parallelBuilds: number;
}

/** Caps per tier. `high` equals what the app used before this table existed, so desktop behaviour does not change. */
export const CAPS: Record<Tier, Caps> = {
  low: { frameBytes: 48 * MB, frameCount: 4, streamFrames: 4, thumbBitmaps: 150, workerThumbs: 80, waveTileBytes: 16 * MB, stripBytes: 128 * MB, posterBytes: 16 * MB, memoryStoreBytes: 32 * MB, undoSteps: 300, parallelBuilds: 1 },
  mid: { frameBytes: 96 * MB, frameCount: 12, streamFrames: 12, thumbBitmaps: 300, workerThumbs: 200, waveTileBytes: 32 * MB, stripBytes: 256 * MB, posterBytes: 32 * MB, memoryStoreBytes: 64 * MB, undoSteps: 1000, parallelBuilds: 2 },
  high: { frameBytes: 192 * MB, frameCount: 12, streamFrames: 12, thumbBitmaps: 600, workerThumbs: 300, waveTileBytes: 64 * MB, stripBytes: 512 * MB, posterBytes: 32 * MB, memoryStoreBytes: 128 * MB, undoSteps: 0, parallelBuilds: 2 },
};

export function capsFor(tier: Tier): Caps { return CAPS[tier]; }

/** Decoded frames per decoder on Android: its hardware decoders (MediaCodec) hand out a small fixed pool of output surfaces, whatever the RAM. */
export const ANDROID_HELD_FRAMES = 3;

/**
 * Caps for this platform's decoders. On Android a decoder stops producing frames once its few surfaces are all held open (Galaxy S24, device run 1:
 * scrub and play froze after a while and came back only when the project was reopened), so the paused-playhead cache and each playback feed keep at
 * most `ANDROID_HELD_FRAMES` frames there, on every tier. Elsewhere the tier's caps stand.
 */
export function forDecoders(caps: Caps, userAgent: string | undefined): Caps {
  if (!/Android/i.test(userAgent ?? "")) return caps;
  return { ...caps, frameCount: Math.min(caps.frameCount, ANDROID_HELD_FRAMES), streamFrames: Math.min(caps.streamFrames, ANDROID_HELD_FRAMES) };
}

export interface DeviceFacts { cores?: number; memoryGb?: number; userAgent?: string; /** `navigator.maxTouchPoints`, to spot an iPad that reports a desktop user agent. */ touchPoints?: number }

/**
 * The tier for this device. `navigator.deviceMemory` is missing on Safari: an iPhone or iPad counts as `mid` (never `high`, never assumed `low`),
 * and an unknown value elsewhere counts as capable (the same rule as `deviceTier`).
 */
export function tierOf(d: DeviceFacts): Tier {
  const ua = d.userAgent ?? "";
  const ios = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && (d.touchPoints ?? 0) > 1);
  const mobile = ios || /Android|Mobile/i.test(ua);
  const t = deviceTier({ cores: d.cores, memoryGb: d.memoryGb, mobile });
  if (ios) return d.memoryGb !== undefined && d.memoryGb <= 2 ? "low" : "mid";
  return t;
}

/** Fraction of a cache that survives a shed: soft keeps a quarter (a hidden page may come back at once), hard keeps nothing. */
export function keepFraction(level: ShedLevel): number { return level === "soft" ? 0.25 : 0; }

/** What a shed may touch. Project state, undo history and a running export are not caches and never appear here. */
export const REBUILDABLE = ["scrub-frames", "thumbnails", "worker-thumbnails", "waveform-tiles", "memory-stores"] as const;

/** Heap use that counts as pressure (fraction of the engine's heap limit, `performance.memory` where it exists). */
export const HEAP_PRESSURE = 0.8;

export function heapPressure(used: number, limit: number): boolean { return limit > 0 && used / limit >= HEAP_PRESSURE; }
