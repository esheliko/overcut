/**
 * Transparent export, side-stream mode (M4 T2-06, `ResolvedPreset.alpha === "side"`): a WebM VP9 alpha file is the colour stream plus a second VP9
 * stream whose Y plane is the alpha (full range 0..255, no scaling) with neutral chroma. This builds that picture's I420 bytes from straight RGBA.
 * Pure, so it is unit tested; the frame is made by the caller (`new VideoFrame(bytes, { format: "I420", ... })`).
 */
export function alphaI420Size(width: number, height: number): number {
  return width * height + 2 * (((width + 1) >> 1) * ((height + 1) >> 1));
}

/** Writes the alpha of `rgba` (`width * height * 4`, alpha is every 4th byte) into `dest` as I420: Y = alpha, U = V = 128. Returns `dest`. */
export function fillAlphaI420(rgba: Uint8Array, width: number, height: number, dest: Uint8Array): Uint8Array {
  const n = width * height;
  for (let i = 0, a = 3; i < n; i++, a += 4) dest[i] = rgba[a]!;
  dest.fill(128, n, alphaI420Size(width, height));
  return dest;
}
