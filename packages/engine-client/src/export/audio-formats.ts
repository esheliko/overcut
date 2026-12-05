import type { Project, Sequence } from "../model.generated";
import { webCodecsProbe, type CodecProbe } from "./presets";
import type { AudioExportFormat, ExportSettings } from "./types";

/** The audio-only formats and the cheap questions about them (T2-07). Kept apart from `audio-export.ts` so the UI can import them without the muxer. */

export interface AudioFormatInfo {
  format: AudioExportFormat;
  ext: string;
  mime: string;
  /** Plain name for the UI. */
  label: string;
  /** Lossless formats ignore `audioBitrate`. */
  lossless: boolean;
}

export const AUDIO_FORMATS: Record<AudioExportFormat, AudioFormatInfo> = {
  aac: { format: "aac", ext: "m4a", mime: "audio/mp4; codecs=\"mp4a.40.2\"", label: "M4A (AAC)", lossless: false },
  opus: { format: "opus", ext: "opus", mime: "audio/ogg; codecs=opus", label: "Opus", lossless: false },
  wav: { format: "wav", ext: "wav", mime: "audio/wav", label: "WAV", lossless: true },
  flac: { format: "flac", ext: "flac", mime: "audio/flac", label: "FLAC", lossless: true },
};

/** Default bitrates (stereo): AAC 192 kb/s as in video exports, Opus 128 kb/s. */
export const audioOnlyBitrate = (format: AudioExportFormat, settings: Pick<ExportSettings, "audioBitrate">): number => settings.audioBitrate ?? (format === "aac" ? 192_000 : 128_000);

export const CODEC_STRING = { aac: "mp4a.40.2", opus: "opus" } as const;

/**
 * The audio formats this device can write at `sampleRate`, most compatible compressed first (AAC, Opus), then the lossless ones (WAV, FLAC,
 * always). `native`: the desktop app writes WAV and FLAC only for now (docs/features/export.md). Never throws.
 */
export async function probeAudioFormats(sampleRate: number, probe: CodecProbe = webCodecsProbe, native = false): Promise<AudioExportFormat[]> {
  if (native) return ["wav", "flac"];
  const ask = (codec: "aac" | "opus"): Promise<boolean> => probe.audio({ codec: CODEC_STRING[codec], sampleRate, numberOfChannels: 2, bitrate: audioOnlyBitrate(codec, {}) }).catch(() => false);
  const [aac, opus] = await Promise.all([ask("aac"), ask("opus")]);
  return [...(aac ? ["aac" as const] : []), ...(opus ? ["opus" as const] : []), "wav", "flac"];
}

/** True when the sequence shows a picture: a title, a video or picture clip on a video track, or an image background. A podcast or voice memo is false. */
export function sequenceHasPicture(project: Project, seq: Sequence): boolean {
  const kinds = new Map(project.media.map((m) => [m.id, m.kind]));
  if (seq.background?.mode === "image" && seq.background.image) return true;
  for (const t of seq.tracks) {
    for (const c of t.clips) {
      if (c.text) return true;
      if (t.kind !== "audio" && kinds.get(c.media) !== "audio") return true;
    }
  }
  return false;
}
