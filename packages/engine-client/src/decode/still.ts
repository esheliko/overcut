import { MediaDecodeError } from "./errors";
import type { DecodedFrame, FrameStream, MediaFileInfo, MediaHandle, OpenMediaOptions } from "../types";

/**
 * A picture (JPG, PNG, WebP, GIF, BMP, AVIF, HEIC) as a one-frame "video", so the preview, the thumbnails and the export treat it like any
 * other clip: every source time maps to frame 0. The browser decodes it (`createImageBitmap`, which also applies the EXIF orientation), so
 * this runs wherever the engine does (a Worker, or the desktop webview). How long it lasts on the timeline is the project's business.
 */

const ascii = (h: Uint8Array, at: number, s: string): boolean => s.split("").every((c, i) => h[at + i] === c.charCodeAt(0));

/** True when the first bytes of a file are a picture format (by content: names and MIME types lie, phones send none). */
export function isImageHead(h: Uint8Array): boolean {
  if (h.length < 12) return false;
  if (h[0] === 0x89 && ascii(h, 1, "PNG")) return true;
  if (h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff) return true; // JPEG
  if (ascii(h, 0, "GIF8") || ascii(h, 0, "BM")) return true;
  if (ascii(h, 0, "RIFF") && ascii(h, 8, "WEBP")) return true;
  if (ascii(h, 4, "ftyp")) return ["avif", "avis", "heic", "heix", "hevc", "mif1", "msf1"].some((b) => ascii(h, 8, b)); // a still brand, not a movie brand
  return false;
}

/** Reads the head of a file through `read` (a `Blob.slice` or a native range read) and says whether it is a picture. */
export async function sniffImage(head: Promise<ArrayBuffer>): Promise<boolean> {
  try {
    return isImageHead(new Uint8Array(await head));
  } catch {
    return false;
  }
}

/** `null` when the blob is not a picture (the caller goes on to the video demuxer). Rejects `unsupported` for a picture this device cannot decode. */
export async function openStill(file: Blob, opts: OpenMediaOptions = {}): Promise<MediaHandle | null> {
  if (!(await sniffImage(file.slice(0, 16).arrayBuffer()))) return null;
  return decodeStill(file, opts);
}

/**
 * Decoded pictures kept in memory, shared by every still in this thread (M5 lane AL). A phone photo decodes to 48 MB (12 MP) or 192 MB
 * (48 MP); holding one per imported photo for the whole session took a 60-photo slideshow from 1 GB to 7.6 GB and would have the phone kill
 * the app. A still keeps only its file (a File is backed by the disk) and decodes again when its picture was let go: the preview's frame
 * cache and the filmstrip keep what they show, so this is a cold-start cost, not a per-frame one. The newest picture always stays, so a
 * picture larger than the budget still shows.
 */
export const STILL_POOL = { maxPictures: 4, maxBytes: 256 * 1024 * 1024 };
const pool = new Map<object, { bitmap: ImageBitmap; rgba?: Uint8Array; bytes: number }>();

function poolPut(owner: object, bitmap: ImageBitmap): void {
  poolDrop(owner);
  pool.set(owner, { bitmap, bytes: bitmap.width * bitmap.height * 4 });
  let bytes = 0;
  for (const e of pool.values()) bytes += e.bytes + (e.rgba?.byteLength ?? 0);
  for (const [k, e] of pool) {
    if (pool.size <= 1 || (pool.size <= STILL_POOL.maxPictures && bytes <= STILL_POOL.maxBytes)) break;
    if (k === owner) continue;
    bytes -= e.bytes + (e.rgba?.byteLength ?? 0);
    pool.delete(k);
    e.bitmap.close();
  }
}

function poolGet(owner: object): { bitmap: ImageBitmap; rgba?: Uint8Array } | undefined {
  const e = pool.get(owner);
  if (!e || e.bitmap.width === 0) return undefined;
  pool.delete(owner); // most recently used last
  pool.set(owner, e);
  return e;
}

function poolDrop(owner: object): void {
  const e = pool.get(owner);
  if (!e) return;
  pool.delete(owner);
  e.bitmap.close();
}

/** How many decoded pictures this thread holds and their bytes (tests, diagnostics). */
export function stillPoolStats(): { pictures: number; bytes: number } {
  let bytes = 0;
  for (const e of pool.values()) bytes += e.bytes + (e.rgba?.byteLength ?? 0);
  return { pictures: pool.size, bytes };
}

async function decodePicture(file: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file);
  } catch {
    throw new MediaDecodeError("unsupported", "This device cannot open this kind of picture.");
  }
}

/**
 * A phone photo's EXIF orientation, baked into the pixels for the GPU path. Chromium keeps a turned photo's bitmap as stored and hands the turn
 * to a `VideoFrame` made from it as `rotation`/`flip` (coded 8000x6000, rotation 90); the GPU upload reads the coded pixels, so a portrait
 * photo came out black (sizes disagreed) and an upside-down one stayed upside down, in the preview and the export (M5 lane AL).
 */
const turned = (f: VideoFrame): boolean => {
  const t = f as VideoFrame & { rotation?: number; flip?: boolean };
  return (t.rotation ?? 0) !== 0 || t.flip === true;
};
/** The bitmap drawn once (drawing applies the orientation): an upright copy with no turn left to pass on. */
function baked(bitmap: ImageBitmap): ImageBitmap | undefined {
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const g = canvas.getContext("2d");
  if (!g) return undefined;
  g.drawImage(bitmap, 0, 0);
  return canvas.transferToImageBitmap();
}

/** Decodes a blob already known to be a picture. */
export async function decodeStill(file: Blob, opts: OpenMediaOptions = {}): Promise<MediaHandle> {
  const gpu = (opts.gpu ?? true) && typeof VideoFrame !== "undefined";
  const bitmap = await decodePicture(file);
  const h = new StillHandle(file, bitmap.width, bitmap.height, opts.audioRate ?? 48_000, gpu);
  poolPut(h, bitmap);
  return h;
}

class StillHandle implements MediaHandle {
  readonly info: MediaFileInfo;
  readonly frameKind: "gpu" | "cpu";
  private closed = false;
  private decoding: Promise<ImageBitmap> | undefined;
  private readonly counts = { received: 0, closed: 0 };

  constructor(private readonly file: Blob, private readonly width: number, private readonly height: number, readonly audioRate: number, gpu: boolean) {
    this.frameKind = gpu ? "gpu" : "cpu";
    this.info = {
      container: "image",
      durationTicks: 0,
      video: { codec: "image", width, height, rotation: 0, sampleRate: 0, channels: 0, durationTicks: 0, packets: 1, fps: { num: 30, den: 1 }, vfr: false },
    };
  }

  frameIndexAt(): number {
    return 0;
  }

  /** The one frame's timestamp: the desktop preview bridge sends it so the Worker's `frameIndexAt` stays synchronous. */
  presentationTicks(): readonly number[] {
    return [0];
  }

  /** The decoded picture: from the pool, or decoded again (once, however many callers ask meanwhile) after the pool let it go. */
  private async picture(): Promise<{ bitmap: ImageBitmap; rgba?: Uint8Array }> {
    for (let tries = 0; tries < 3; tries++) {
      const hit = poolGet(this);
      if (hit) return hit;
      this.decoding ??= decodePicture(this.file).then((b) => {
        if (this.closed) b.close();
        else poolPut(this, b);
        return b;
      }).finally(() => { this.decoding = undefined; });
      await this.decoding;
      if (this.closed) break;
    }
    throw new MediaDecodeError(this.closed ? "invalid" : "io", this.closed ? "media is closed" : "the picture could not be kept in memory");
  }

  async videoFrame(index: number): Promise<DecodedFrame> {
    if (this.closed) throw new MediaDecodeError("invalid", "media is closed");
    if (!Number.isInteger(index) || index < 0) throw new MediaDecodeError("out_of_range", `frame ${index} is outside the clip`);
    const base = { index: 0, ptsTicks: 0, width: this.width, height: this.height };
    let pic = await this.picture();
    if (pic.bitmap.width === 0) pic = await this.picture(); // another still's decode let it go between the pool and here: once more
    this.counts.received++;
    let released = false;
    const release = (after?: () => void): void => {
      if (released) return;
      released = true;
      this.counts.closed++;
      after?.();
    };
    if (this.frameKind === "gpu") {
      let frame = new VideoFrame(pic.bitmap, { timestamp: 0 });
      const upright = turned(frame) ? baked(pic.bitmap) : undefined;
      if (upright) {
        frame.close();
        frame = new VideoFrame(upright, { timestamp: 0 });
        poolPut(this, upright); // the pool keeps the upright copy (and lets the stored one go): the next frame needs no drawing
      }
      return { ...base, kind: "gpu", frame, release: () => release(() => frame.close()) };
    }
    // A copy each time: the desktop bridge transfers the buffer to the preview Worker, which detaches it.
    pic.rgba ??= read(pic.bitmap);
    return { ...base, kind: "cpu", rgba: pic.rgba.slice(), release: () => release() };
  }

  stream(): FrameStream {
    let sent = false;
    return {
      next: async () => (sent ? null : ((sent = true), this.videoFrame(0))),
      buffered: () => 0,
      close: () => undefined,
    };
  }

  async audio(_start: number, count: number): Promise<Float32Array> {
    return new Float32Array(Math.max(0, count) * 2);
  }

  stats(): { received: number; closed: number; open: number } {
    return { ...this.counts, open: this.counts.received - this.counts.closed };
  }

  async close(): Promise<void> {
    this.closed = true;
    poolDrop(this);
  }
}

function read(bitmap: ImageBitmap): Uint8Array {
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const g = canvas.getContext("2d", { willReadFrequently: true });
  if (!g) throw new MediaDecodeError("io", "no canvas to read the picture with");
  g.drawImage(bitmap, 0, 0);
  return new Uint8Array(g.getImageData(0, 0, canvas.width, canvas.height).data.buffer);
}
