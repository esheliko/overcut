/**
 * Stereo fold-down of surround sound (M5 lane AL). A camcorder, a downloaded film or a 5.1 phone recording keeps the voices in the centre
 * channel; taking "the first two channels" dropped them, so a family video's speech vanished in the preview and the export. Decoders (WebCodecs,
 * the WAV reader) hand out channels in WAVE / SMPTE order: FL FR FC LFE BL BR SL SR. The weights are the ITU-R BS.775 fold-down (centre and
 * surrounds at -3 dB into both sides, LFE left out), not normalised: a mix is limited downstream, and normalising would make speech quieter
 * than the same clip in stereo.
 */
const H = Math.SQRT1_2;
type W = readonly [number, number];
const FL: W = [1, 0], FR: W = [0, 1], FC: W = [H, H], LFE: W = [0, 0], SL: W = [H, 0], SR: W = [0, H], BC: W = [0.5, 0.5];
const LAYOUTS: Readonly<Record<number, readonly W[]>> = {
  3: [FL, FR, FC],
  4: [FL, FR, SL, SR], // quad
  5: [FL, FR, FC, SL, SR],
  6: [FL, FR, FC, LFE, SL, SR], // 5.1
  7: [FL, FR, FC, LFE, BC, SL, SR], // 6.1
  8: [FL, FR, FC, LFE, SL, SR, SL, SR], // 7.1: back and side pairs both fold to their side
};

/** [left, right] weight of each source channel; `undefined` for mono and stereo (used as they are) and for unknown layouts (first two kept). */
export function stereoWeights(channels: number): readonly W[] | undefined {
  return LAYOUTS[channels];
}

/**
 * `src` (interleaved, `channels` per frame) as interleaved stereo. Mono and stereo come back as they are (same array). `into` is reused when it
 * is long enough, so a mixer calling this per chunk does not allocate.
 */
export function toStereo(src: Float32Array, channels: number, into?: Float32Array): Float32Array {
  if (channels <= 2) return src;
  const frames = Math.floor(src.length / channels);
  const out = into && into.length >= frames * 2 ? into.subarray(0, frames * 2) : new Float32Array(frames * 2);
  const w = LAYOUTS[channels];
  for (let i = 0; i < frames; i++) {
    const at = i * channels;
    let l = 0, r = 0;
    if (w) {
      for (let c = 0; c < channels; c++) { const s = src[at + c]!; l += s * w[c]![0]; r += s * w[c]![1]; }
    } else { l = src[at]!; r = src[at + 1]!; }
    out[i * 2] = l;
    out[i * 2 + 1] = r;
  }
  return out;
}
