import type { FrameDescription } from "../types";
import type { MediaAudio } from "./media";
import { sourceSample } from "./media";
import { segmentGain } from "../audio-gain";
import { ClipStretchCache, needsClipProcessing, type Denoiser, type FxProcessor, type Stretcher } from "../audio-stretch";

export const CHANNELS = 2;

/**
 * Sums the audio segments of one `evaluate` window into `out` (planar: channel 0 then channel 1, `frames` samples each, already zeroed).
 * Segments come from the engine (position, source start, speed, volume and fades); decoding is the host's `MediaAudio`.
 * Speed other than 1 plays the clip's pre-stretched audio (pitch kept, `ClipStretchCache`); without a stretcher, or for a clip too long to
 * hold, it picks the nearest source sample (pitch shifts). A clip with noise reduction or a sound preset (its own or its track's) plays its processed audio from the same cache. Music tracks
 * duck under the voice by `segmentGain(seg, j, desc.duck)`. The sum is not clamped: the master stage (`loudness.ts`: gain, then the limiter) does that.
 */
export class AudioMixer {
  private planar: Float32Array[] = [new Float32Array(0), new Float32Array(0)];

  private readonly stretched?: ClipStretchCache;

  constructor(
    private readonly rate: number,
    private readonly audioOf: (mediaId: string) => Promise<MediaAudio | undefined>,
    stretch?: Stretcher,
    denoise?: Denoiser,
    fx?: FxProcessor,
  ) {
    if (stretch || denoise || fx) {
      this.stretched = new ClipStretchCache(
        rate,
        stretch,
        async (id, start, count) => {
          const planar = [new Float32Array(count), new Float32Array(count)];
          await (await this.audioOf(id))?.read(start, count, planar);
          return planar;
        },
        3,
        denoise,
        fx,
      );
    }
  }

  async mix(desc: FrameDescription, frames: number, out: Float32Array): Promise<void> {
    for (const seg of desc.audio) {
      const media = await this.audioOf(seg.media);
      if (!media || seg.len <= 0) continue;
      const num = seg.speed.num;
      const den = seg.speed.den;
      const spans = desc.duck;
      const clip = needsClipProcessing(seg) ? await this.stretched?.get(seg) : null;
      if (clip) {
        for (let c = 0; c < CHANNELS; c++) {
          const src = clip[c] ?? clip[0]!;
          const base = c * frames + seg.out_start;
          for (let j = 0; j < seg.len; j++) out[base + j] = (out[base + j] ?? 0) + (src[seg.clip_offset + j] ?? 0) * segmentGain(seg, j, spans);
        }
        continue;
      }
      const span = Math.ceil((seg.len * num) / den) + 1;
      if (this.planar[0]!.length < span) this.planar = [new Float32Array(span), new Float32Array(span)];
      await media.read(sourceSample(seg.source_start, this.rate), span, this.planar);
      for (let c = 0; c < CHANNELS; c++) {
        const src = this.planar[c]!;
        const base = c * frames + seg.out_start;
        for (let j = 0; j < seg.len; j++) {
          const v = src[num === den ? j : Math.floor((j * num) / den)] ?? 0;
          out[base + j] = (out[base + j] ?? 0) + v * segmentGain(seg, j, spans);
        }
      }
    }
  }
}
