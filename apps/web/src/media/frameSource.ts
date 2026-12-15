/**
 * The bridge from the effect and look tiles to the timeline's thumbnail service (FU-18): the timeline registers a function that decodes one small
 * frame of a media file at a time (`ThumbService.frameAt`), and the tiles ask it for the frame under the playhead. Fails soft: no timeline, a
 * still, a file that is offline or a decode that errors all mean `null`, and the tiles use the media's poster as before.
 */
import type { MediaRef } from "@app/engine-client";

type Source = (media: MediaRef, seconds: number) => Promise<ImageBitmap | null>;
let source: Source | null = null;

export function setFrameSource(next: Source | null): void { source = next; }

/** The frame of `media` at `seconds` (its own time), or `null`. The caller closes the bitmap. Never throws. */
export async function frameAt(media: MediaRef, seconds: number): Promise<ImageBitmap | null> {
  const get = source;
  if (!get) return null;
  try { return await get(media, seconds); } catch { return null; }
}
