/** Looks inside an imported file: what the bin shows (length, size, codec, poster) and what the project needs (frame rate, audio). */
import { MediaDecodeError, widened, type Engine } from "@app/engine-client";
import { codecLabel, extOf, type Probed } from "./plan";
import type { MediaKind } from "@app/engine-client";
import { codecDisplayName, explainFailure, gifIsAnimated, platformOf, sniffFormat, type FormatNote } from "./formats";
import { thumbPlan } from "./engine-host";

export interface ProbeResult {
  probed: Probed;
  codec: string;
  /** Object URL of a small JPEG, or `undefined` (audio, or no frame could be drawn). The caller revokes it. */
  poster?: string;
  /** The same picture as a Blob, for the poster cache (no `fetch` of the object URL: the page's CSP only lets `fetch` reach itself). */
  posterBlob?: Blob;
  /** It imported, but not quite as the person may expect (an animated GIF comes in as a still): say so once. */
  note?: FormatNote;
}

/** Largest GIF read to tell an animated one from a still (the first frames are near the start; a cut-short read still counts them). */
const GIF_SCAN_BYTES = 4 * 1024 * 1024;

const POSTER_W = 320;

/** A small JPEG of `source` (a coded frame `w` x `h`), turned upright by the file's display rotation (degrees clockwise, as the timeline
 *  filmstrip and the preview do): a phone's portrait clip is stored landscape with a "turn 90" flag, and its card must not lie on its side. */
async function jpegUrl(source: CanvasImageSource, w: number, h: number, rotation = 0): Promise<{ url: string; blob: Blob } | undefined> {
  const upright = Math.abs(Math.round(rotation / 90)) % 2 === 1 ? h : w;
  const plan = thumbPlan(w, h, rotation, Math.min(POSTER_W, Math.max(1, upright)), 0);
  const canvas = document.createElement("canvas");
  canvas.width = plan.out.w;
  canvas.height = plan.out.h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return undefined;
  ctx.translate(plan.out.w / 2, plan.out.h / 2);
  ctx.rotate((plan.rot * Math.PI) / 180);
  ctx.drawImage(source, -plan.coded.w / 2, -plan.coded.h / 2, plan.coded.w, plan.coded.h);
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", 0.72));
  return blob ? { url: URL.createObjectURL(blob), blob } : undefined;
}

/** Stills never go through the decoder: the browser decodes them. */
async function probeImage(file: File): Promise<ProbeResult> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new MediaDecodeError("unsupported", `This browser cannot open ${extOf(file.name).toUpperCase() || "this"} images.`);
  }
  try {
    const pic = await jpegUrl(bitmap, bitmap.width, bitmap.height);
    const head = new Uint8Array(await file.slice(0, GIF_SCAN_BYTES).arrayBuffer());
    const gif = sniffFormat(head.subarray(0, 16))?.id === "gif";
    const note = gif && gifIsAnimated(head) ? { key: "formats.note.gifStill", values: { name: file.name } } : undefined;
    return { probed: { kind: "image", durationTicks: null, width: bitmap.width, height: bitmap.height, hasAudio: false, hasVideo: true }, codec: gif ? "GIF" : extOf(file.name).toUpperCase(), poster: pic?.url, posterBlob: pic?.blob, note };
  } finally {
    bitmap.close();
  }
}

/**
 * Opens the file with the engine (range reads, never the whole file), reads its tracks and draws a poster from the first frame. A refused file
 * throws a `FormatRefusal` (formats.ts) when its format or codec is a row of the support matrix: the bin names it and says what to do.
 */
export async function probeFile(engine: Engine, file: File, kind: MediaKind): Promise<ProbeResult> {
  try {
    return kind === "image" ? await probeImage(file) : await probeMedia(engine, file);
  } catch (e) {
    let head = new Uint8Array(0);
    try {
      head = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
    } catch {
      /* unreadable: the original error stands */
    }
    const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
    throw explainFailure(e, head, file.name, platformOf(ua, engine.backend === "tauri"));
  }
}

async function probeMedia(engine: Engine, file: File): Promise<ProbeResult> {
  const handle = await engine.media.open(file);
  try {
    const { info } = handle;
    const v = info.video;
    const a = info.audio;
    // The kind comes from the tracks, not the name: an audio recording saved as .webm or .mp4 is audio, not a broken video.
    if (!v && !a) throw new MediaDecodeError("unsupported", "This file has no picture or sound OverCut can use.");
    const probed: Probed = {
      kind: v ? "video" : "audio",
      durationTicks: info.durationTicks,
      width: v ? widened(v.width, v.pixelAspect) : undefined, // the shown width: an HDV 1440x1080 clip is 1920 wide
      height: v?.height,
      rotation: v?.rotation,
      fps: v?.fps,
      hasAudio: !!a,
      hasVideo: !!v,
    };
    let pic: { url: string; blob: Blob } | undefined;
    if (v) {
      try {
        const f = await handle.videoFrame(0);
        try {
          // The poster is drawn at the widened size (non-square pixels): drawImage stretches the frame to its real shape.
          const w = widened(f.width, v.pixelAspect);
          if (f.kind === "gpu") pic = await jpegUrl(f.frame, w, f.height, v.rotation);
          else pic = await jpegUrl(await createImageBitmap(new ImageData(new Uint8ClampedArray(f.rgba), f.width, f.height)), w, f.height, v.rotation);
        } finally {
          f.release();
        }
      } catch {
        /* a card without a poster is fine; the clip itself still decodes later */
      }
    }
    // FF-1: the engine left out a sound this browser cannot decode; the clip comes in muted and the bin says which sound and why.
    const note = info.mutedAudio ? { key: "formats.note.mutedAudio", values: { name: file.name, codec: codecDisplayName(info.mutedAudio) } } : undefined;
    const sound = a ? codecLabel(a.codec) : info.mutedAudio ? `${codecLabel(info.mutedAudio)} (muted)` : undefined; // the card keeps saying the sound is off
    return { probed, codec: [v && codecLabel(v.codec), sound].filter(Boolean).join(" + "), poster: pic?.url, posterBlob: pic?.blob, note };
  } finally {
    await handle.close();
  }
}
