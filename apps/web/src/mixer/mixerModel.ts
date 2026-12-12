/**
 * The mixer (M3 AU-02, `docs/features/mixer.md`): one strip per audio track with its fader (dB), Mute, Solo and a meter. Pure: what the strips
 * show and the edits they send. The fader is `set_track_props { gain_db }`; the engine folds it into every segment's gain, so preview and export
 * hear exactly the same level.
 */
import { MAX_TRACK_GAIN_DB, MIN_TRACK_GAIN_DB, type AudioFx, type AudioPreset, type Op, type Project, type TrackDuck } from "@app/engine-client";

export { MAX_TRACK_GAIN_DB, MIN_TRACK_GAIN_DB };

/** Window event that opens the mixer wherever this layout keeps it (the timeline's More menu; the palette sends the `mixer` command). */
export const MIXER_EVENT = "overcut:mixer";
export const openMixer = (): void => void window.dispatchEvent(new Event(MIXER_EVENT));
/** Fader step (dB): keyboard arrows and the slider move by this. */
export const GAIN_STEP = 0.5;
/** A drag that ends this close to 0 dB lands on 0 (the fader "clicks" into unity, like the clip volume line onto 100%). */
export const UNITY_SNAP = 0.75;
/** Meter range (dBFS) shown by the strips: the same -60..0 as the master meter. */
export const METER_FLOOR = -60;

export interface Strip {
  id: string;
  name: string;
  gainDb: number;
  muted: boolean;
  solo: boolean;
  locked: boolean;
  /** Heard in the output now: not muted, not hidden, and not silenced by another track's solo. */
  live: boolean;
  /** Music that ducks under the voice (M3 T2-02): its setting, or null for a plain track (whose clips are voice for the music). */
  duck: TrackDuck | null;
  /** The track's sound preset (M3 T2-03), applied to each of its clips after the clip's own; null = none. */
  fx: AudioFx | null;
  /** M5 lane N (M5A-14, Rina: "A1 · M · S?"): what the track holds in plain words: a video's own sound, music, a voice-over; null = empty or mixed. */
  holds: "video" | "music" | "voice" | null;
}

const VOICE = /^Voice-over \d+\.wav$/i; // twin of timeline/fitMusic isVoiceOverName (this model stays free of the timeline)
/** What an audio track holds, for its plain name: every clip linked to a picture = the video's sound, every one a voice-over take = voice, else music. */
function holds(clips: readonly { link?: string | null; media: string }[], nameOf: (media: string) => string): Strip["holds"] {
  if (clips.length === 0) return null;
  if (clips.every((c) => !!c.link)) return "video";
  if (clips.every((c) => !c.link && VOICE.test(nameOf(c.media)))) return "voice";
  return clips.every((c) => !c.link) ? "music" : null;
}

/** Amounts the strip's preset offers (fractions), as designed first. A value set elsewhere is listed too. */
export const FX_AMOUNTS = [1, 0.75, 0.5, 0.25] as const;

/** The edit that puts `preset` at `amount` on a track, or clears it (`null`). */
export function fxOp(track: string, preset: AudioPreset | null, amount = 1): Op {
  return { op: "set_track_props", track, fx: preset ? { preset, amount: Math.min(1, Math.max(0, Math.round(amount * 100) / 100)) } : null };
}

/** Ducking (M3 T2-02, `docs/features/mixer.md`): the depths the strip offers (dB), the default first, and the default ramps (ticks: 0.15 s / 0.4 s,
 *  twins of `app_model::DEFAULT_DUCK_*`). */
export const DUCK_DEPTHS = [-6, -12, -18, -24] as const;
export const DEFAULT_DUCK_DB = -12;
export const DEFAULT_DUCK_ATTACK = 105_840_000;
export const DEFAULT_DUCK_RELEASE = 282_240_000;

/** The edit that marks a track as music ducking by `amountDb` (keeping its ramps when it already ducks), or makes it plain again (`null`). */
export function duckOp(track: string, amountDb: number | null, was: TrackDuck | null = null): Op {
  const duck = amountDb === null ? null : { amount_db: amountDb, attack: was?.attack ?? DEFAULT_DUCK_ATTACK, release: was?.release ?? DEFAULT_DUCK_RELEASE };
  return { op: "set_track_props", track, duck };
}

/** The audio tracks of the first sequence, in the timeline's order (A1 first), as mixer strips. */
export function mixerStrips(project: Project | null | undefined): Strip[] {
  const tracks = project?.sequences[0]?.tracks ?? [];
  const audio = tracks.filter((t) => t.kind === "audio");
  const anySolo = audio.some((t) => t.solo);
  return audio.map((t) => ({
    id: t.id,
    name: t.name,
    gainDb: t.gain_db ?? 0,
    muted: t.muted,
    solo: !!t.solo,
    locked: t.locked,
    live: !t.muted && !t.hidden && (!anySolo || !!t.solo),
    duck: t.duck ?? null,
    fx: t.fx ?? null,
    holds: holds(t.clips, (m) => project?.media.find((x) => x.id === m)?.name ?? ""),
  }));
}

/** A fader value cleaned up: inside the range, on the 0.1 dB grid, near-unity onto 0 when `snap`. NaN reads as 0. */
export function clampDb(db: number, snap = false): number {
  if (!Number.isFinite(db)) return db === -Infinity ? MIN_TRACK_GAIN_DB : db === Infinity ? MAX_TRACK_GAIN_DB : 0;
  const v = Math.min(MAX_TRACK_GAIN_DB, Math.max(MIN_TRACK_GAIN_DB, Math.round(db * 10) / 10));
  return snap && Math.abs(v) < UNITY_SNAP ? 0 : v;
}

/** The readout: "-inf dB" at the bottom, "+3.5 dB", "0.0 dB", "-12.0 dB". `minus` is the sign the language writes (U+2212 by default). */
export function formatDb(db: number, inf = "-∞", minus = "−"): string {
  if (db <= MIN_TRACK_GAIN_DB) return `${inf} dB`;
  const v = Math.round(db * 10) / 10;
  const s = Math.abs(v).toFixed(1);
  return `${v > 0 ? "+" : v < 0 ? minus : ""}${s} dB`;
}

/** What a person typed into the dB field: "-12", "−6.5", "+3", "-inf" / "−∞" / "off". `null` when it is not a level. */
export function parseDb(text: string): number | null {
  const s = text.trim().toLowerCase().replace(/−/g, "-").replace(/\s*db$/, "").trim();
  if (s === "") return null;
  if (/^-?(inf|infinity|∞|off)$/.test(s)) return MIN_TRACK_GAIN_DB;
  if (!/^[+-]?\d+([.,]\d+)?$/.test(s)) return null;
  return clampDb(Number(s.replace(",", ".")));
}

/** The edit for a fader move (one op; a drag sends many under one coalescing key). */
export function gainOp(track: string, db: number): Op {
  return { op: "set_track_props", track, gain_db: clampDb(db) };
}

/** Where a dBFS level sits on a meter bar, 0..1 (floor at `METER_FLOOR`, top at 0 dBFS). */
export function meterFraction(db: number): number {
  if (!(db > METER_FLOOR)) return 0;
  return Math.min(1, (db - METER_FLOOR) / -METER_FLOOR);
}
