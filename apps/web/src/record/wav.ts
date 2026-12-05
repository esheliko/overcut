/**
 * Voice-over recording (M3 T2-05, `docs/features/voice-over.md`): the pure parts. WAV encoding (16-bit PCM, mono), the take's name, the elapsed
 * time and level shown while recording, and what a failed microphone request means. No DOM, no Web Audio: unit-tested in node.
 */

/** While recording, the project's own sound is muted (default: nothing feeds back into the microphone) or turned down ("duck"). */
export type Monitor = "mute" | "duck";
/** The project's level while recording with `duck` (-12 dB). */
export const DUCK_GAIN = 0.25;
/** Seconds of 3-2-1 before recording starts. */
export const COUNT_IN = 3;
/** A take shorter than this (a double press) is dropped, not put on the timeline. */
export const MIN_TAKE_SECONDS = 0.1;

/** A mono WAV file (16-bit PCM) of `chunks` played one after the other at `sampleRate`. Samples are clipped to [-1, 1]. */
export function encodeWav(chunks: readonly Float32Array[], sampleRate: number): ArrayBuffer {
  const frames = chunks.reduce((n, c) => n + c.length, 0);
  const data = frames * 2;
  const buf = new ArrayBuffer(44 + data);
  const v = new DataView(buf);
  const ascii = (at: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i)); };
  ascii(0, "RIFF");
  v.setUint32(4, 36 + data, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  v.setUint32(16, 16, true); // fmt chunk size
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true); // byte rate
  v.setUint16(32, 2, true); // block align
  v.setUint16(34, 16, true); // bits per sample
  ascii(36, "data");
  v.setUint32(40, data, true);
  let at = 44;
  for (const c of chunks) {
    for (let i = 0; i < c.length; i++) {
      const s = Math.max(-1, Math.min(1, c[i]!));
      v.setInt16(at, s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff), true);
      at += 2;
    }
  }
  return buf;
}

/** "Voice-over 1.wav", or the next number after the takes the project already has. */
export function takeName(existing: readonly string[]): string {
  let n = 0;
  for (const name of existing) {
    const m = /^Voice-over (\d+)\.wav$/i.exec(name);
    if (m) n = Math.max(n, Number(m[1]));
  }
  return `Voice-over ${n + 1}.wav`;
}

/** Elapsed recording time as m:ss. */
export function formatElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** A linear peak (0..1) as dBFS, floored at -60 (silence). */
export const peakDb = (peak: number): number => (peak > 0.001 ? Math.max(-60, 20 * Math.log10(peak)) : -60);
/** Where a level sits on a meter that shows -60..0 dBFS (0..1). */
export const meterFill = (db: number): number => Math.max(0, Math.min(1, (db + 60) / 60));

/** Why the microphone could not be opened, in the terms the panel explains. */
export type MicProblem = "denied" | "missing" | "busy" | "unsupported" | "failed";
export function micProblem(e: unknown): MicProblem {
  const name = e && typeof e === "object" && "name" in e ? String((e as { name: unknown }).name) : "";
  if (name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError") return "denied";
  if (name === "NotFoundError" || name === "OverconstrainedError" || name === "DevicesNotFoundError") return "missing";
  if (name === "NotReadableError" || name === "AbortError" || name === "TrackStartError") return "busy";
  if (name === "TypeError" || name === "NotSupportedError") return "unsupported";
  return "failed";
}
