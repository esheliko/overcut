/**
 * Android's hardware decoders (MediaCodec) hand out a small fixed pool of output surfaces, and a `VideoFrame` they output keeps its surface until
 * closed. Holding a few frames for playback and scrubbing starved the decoder: it stopped producing frames, so scrub and play froze until the
 * project was reopened (Galaxy S24, device run 1). There every decoded frame we keep is first copied into a frame of its own (a GPU copy through an
 * `ImageBitmap`) and the decoder's frame is closed at once, so the decoder's pool is never held.
 */

/** Whether this platform's decoders hold few surfaces (Android: the app and Chrome alike). */
export const fewDecoderSurfaces = (): boolean =>
  typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent) && typeof createImageBitmap === "function";

/**
 * A copy of `f` that does not hold the decoder's surface; `f` is closed (not counted: the copy is the frame the caller counts and closes).
 * If the copy fails, `f` itself is returned.
 */
export async function detachFrame(f: VideoFrame): Promise<VideoFrame> {
  try {
    const bitmap = await createImageBitmap(f);
    try {
      const copy = new VideoFrame(bitmap, { timestamp: f.timestamp, ...(f.duration != null ? { duration: f.duration } : {}) });
      f.close();
      return copy;
    } finally {
      bitmap.close();
    }
  } catch {
    return f;
  }
}
