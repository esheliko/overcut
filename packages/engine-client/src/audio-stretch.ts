/**
 * Pitch-keeping clip speed for audio (`docs/features/speed.md`). The Rust stretcher (`app_audio::stretch`, WSOLA) turns a clip's whole source
 * window into its timeline length once; mixers then read the result like speed-1 audio. Preview and export share this file, so what you
 * hear is what you export.
 */
import type { AudioSegment } from "./types";
import { TICKS_PER_SECOND } from "./export/plan";

/** Stretches planar channels by `num/den` (> 1 = faster = shorter) at `rate`; the pitch stays. The wasm module's `stretch_audio`. */
export type Stretcher = (planar: Float32Array[], rate: number, num: number, den: number) => Float32Array[];

/**
 * Cleans planar channels at `rate` with `strength` (`0..=1`): spectral-gating noise reduction (`app_audio::denoise`, M3 T1-08,
 * `docs/features/clip-audio.md`). Same length out. The wasm module's `denoise_audio`.
 */
export type Denoiser = (planar: Float32Array[], rate: number, strength: number) => Float32Array[];

/** Longest source window stretched in one piece (memory: ~2 copies x channels x 4 bytes x samples). Longer clips fall back to resampling. */
export const MAX_STRETCH_SECONDS = 300;

type SegmentClip = Pick<AudioSegment, "clip" | "media" | "speed" | "clip_source_in" | "clip_source_len" | "denoise">;

/** True when a segment plays processed audio from the cache (a speed other than 1, or noise reduction) rather than the source directly. */
export const needsClipProcessing = (seg: Pick<AudioSegment, "speed" | "denoise">): boolean => seg.speed.num !== seg.speed.den || (seg.denoise ?? 0) > 0;

const toSamples = (ticks: number, rate: number): number => Number((BigInt(Math.max(0, Math.trunc(ticks))) * BigInt(rate)) / TICKS_PER_SECOND);

/** Reads `count` samples of `media` from `start` at the sequence rate as `channels` planar arrays (silence past the end). */
export type ReadPlanar = (media: string, start: number, count: number) => Promise<Float32Array[]>;

/**
 * Whole clips processed once and kept (a few at a time): noise reduction first (`Denoiser`, when the clip has some), then the pitch-keeping
 * stretch (when its speed is not 1). Preview and export both read through this, so they play the same samples.
 */
export class ClipStretchCache {
  private readonly entries = new Map<string, Promise<Float32Array[] | null>>();

  constructor(
    private readonly rate: number,
    private readonly stretcher: Stretcher | undefined,
    private readonly read: ReadPlanar,
    private readonly keep = 3,
    private readonly denoiser?: Denoiser,
  ) {}

  /**
   * The clip's audio, cleaned and stretched to its timeline length (index 0 = the clip's first sample), or null when it is too long to hold
   * or nothing here can do what it needs (the mixer then reads the source as is).
   */
  get(seg: SegmentClip): Promise<Float32Array[] | null> {
    const key = `${seg.clip}|${seg.clip_source_in}|${seg.clip_source_len}|${seg.speed.num}/${seg.speed.den}|${seg.denoise ?? 0}`;
    let hit = this.entries.get(key);
    if (hit) {
      this.entries.delete(key); // most recently used goes last
    } else {
      hit = this.build(seg);
    }
    this.entries.set(key, hit);
    while (this.entries.size > this.keep) this.entries.delete(this.entries.keys().next().value as string);
    return hit;
  }

  private async build(seg: SegmentClip): Promise<Float32Array[] | null> {
    const sped = seg.speed.num !== seg.speed.den;
    const strength = seg.denoise ?? 0;
    const denoise = strength > 0 ? this.denoiser : undefined;
    if (sped && !this.stretcher) return null;
    if (!sped && !denoise) return null;
    const count = toSamples(seg.clip_source_len, this.rate);
    if (count <= 0 || count > MAX_STRETCH_SECONDS * this.rate) return null;
    const src = await this.read(seg.media, toSamples(seg.clip_source_in, this.rate), count);
    const len = src[0]?.length ?? 0;
    let planar = src.map((c) => c.subarray(0, len));
    if (denoise) planar = denoise(planar, this.rate, strength);
    const out = sped ? this.stretcher!(planar, this.rate, seg.speed.num, seg.speed.den) : planar;
    return out.length ? out : [new Float32Array(0), new Float32Array(0)];
  }
}
