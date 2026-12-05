/** Pure logic of clip volume, fades and noise reduction (`docs/features/clip-audio.md`): which clip a volume edit lands on, the ops, and the limits the UI keeps.
 *  Shared by the Details Audio tab, the timeline's volume line and fade handles, and the clip menu's Mute. */
import type { AudioFx, AudioPreset, Clip, ClipAudio, Op, Project, VoiceEffect, VoiceFx } from "@app/engine-client";

export const TICKS = 705_600_000;
/** Loudest a clip can be set to: 200%. */
export const MAX_VOLUME = 2;
/** What "Mute clip" brings back when the clip had no level of its own to remember (a muted clip that was loaded that way). */
export const DEFAULT_VOLUME = 1;
/** Fades move in steps of 10 ms: a value the field shows exactly and a tick count that is a whole number. */
export const FADE_STEP_TICKS = TICKS / 100;
/** Snap radius of the volume line around 100% (volume units): the line "clicks" onto the original level. */
export const SNAP_VOLUME = 0.03;

/** `denoise` (M3 T1-08): noise reduction `0..=1`, 0 = off; absent counts as 0. Every edit carries it so a volume or fade change keeps it. */
/** `fx` (M3 T2-03): the clip's sound preset; `null` = none; absent (`undefined`) = keep what the clip has. */
/** `voice` (M3 T3-04): the clip's voice effect; `null` = none; absent (`undefined`) = keep what the clip has. */
export interface AudioValues { volume: number; fadeIn: number; fadeOut: number; denoise?: number; fx?: AudioFx | null; voice?: VoiceFx | null }

/** The voice effects in the order the picker lists them (`docs/features/clip-audio.md` "Voice effects"). */
export const VOICE_EFFECTS: readonly VoiceEffect[] = ["pitch_up", "pitch_down", "robot", "radio", "echo", "room", "hall"];
/** Amount a voice effect starts at when picked: pitch half way (6 semitones), the others full. */
export const defaultVoiceAmount = (e: VoiceEffect): number => (e === "pitch_up" || e === "pitch_down" ? 0.5 : 1);

/** The presets in the order the picker lists them (`docs/features/clip-audio.md`). */
export const AUDIO_PRESETS: readonly AudioPreset[] = ["voice_clarity", "warm_voice", "podcast", "music_bed", "remove_hum", "gate"];
/** Amount a preset starts at when picked: as designed. */
export const DEFAULT_FX_AMOUNT = 1;

/** Strength "Reduce noise" starts at when it is switched on (`docs/features/clip-audio.md`). */
export const DEFAULT_DENOISE = 0.5;

export const audioOf = (c: Pick<Clip, "audio">): AudioValues => ({ volume: c.audio?.volume ?? 1, fadeIn: c.audio?.fade_in ?? 0, fadeOut: c.audio?.fade_out ?? 0, denoise: c.audio?.denoise ?? 0, fx: c.audio?.fx ?? null, voice: c.audio?.voice ?? null });

/** The most a fade may be: half the clip, in ticks, on the 10 ms grid. Both fades at the maximum meet in the middle and never overlap. */
export const maxFadeTicks = (duration: number): number => Math.floor(duration / 2 / FADE_STEP_TICKS) * FADE_STEP_TICKS;

/** Clamp and round to what the engine takes: volume 0..2 to whole percent, fades 0..half the clip on the 10 ms grid, noise reduction 0..1 to whole percent. */
export function clampAudio(v: AudioValues, duration: number): AudioValues {
  const max = maxFadeTicks(duration);
  const fade = (x: number) => Math.min(max, Math.max(0, Math.round(x / FADE_STEP_TICKS) * FADE_STEP_TICKS));
  const out: AudioValues = { volume: Math.min(MAX_VOLUME, Math.max(0, Math.round(v.volume * 100) / 100)), fadeIn: fade(v.fadeIn), fadeOut: fade(v.fadeOut) };
  const dn = Number.isFinite(v.denoise) ? Math.min(1, Math.max(0, Math.round(v.denoise! * 100) / 100)) : 0;
  if (dn > 0) out.denoise = dn;
  if (v.fx !== undefined) out.fx = v.fx ? { preset: v.fx.preset, amount: clampAmount(v.fx.amount) } : null;
  if (v.voice !== undefined) out.voice = v.voice ? { effect: v.voice.effect, amount: clampAmount(v.voice.amount) } : null;
  return out;
}

/** A preset amount `0..=1` to whole percent (NaN = as designed). */
export const clampAmount = (a: number | undefined): number => (Number.isFinite(a) ? Math.min(1, Math.max(0, Math.round(a! * 100) / 100)) : DEFAULT_FX_AMOUNT);

/** The wire form of a value set (the engine does not write defaults, so a plain clip stays plain in the file). */
export const toAudio = (v: AudioValues): ClipAudio => ({ volume: v.volume, fade_in: v.fadeIn, fade_out: v.fadeOut, ...(v.denoise ? { denoise: v.denoise } : {}), ...(v.fx ? { fx: v.fx } : {}), ...(v.voice ? { voice: v.voice } : {}) });

/** One `set_clip_audio`. Edits that share a coalescing key are one undo step (a slider drag, a field session). */
export const audioOp = (clip: Clip, next: AudioValues): Op => ({
  op: "set_clip_audio",
  clip: clip.id,
  audio: toAudio(clampAudio({ ...next, fx: next.fx === undefined ? (clip.audio?.fx ?? null) : next.fx, voice: next.voice === undefined ? (clip.audio?.voice ?? null) : next.voice }, clip.duration)),
});

export const isSame = (a: AudioValues, b: AudioValues): boolean => a.volume === b.volume && a.fadeIn === b.fadeIn && a.fadeOut === b.fadeOut && (a.denoise ?? 0) === (b.denoise ?? 0) && sameFx(a.fx, b.fx) && sameVoice(a.voice, b.voice);
const sameVoice = (a: VoiceFx | null | undefined, b: VoiceFx | null | undefined): boolean => (a?.effect ?? null) === (b?.effect ?? null) && (a?.amount ?? 1) === (b?.amount ?? 1);
const sameFx = (a: AudioFx | null | undefined, b: AudioFx | null | undefined): boolean => (a?.preset ?? null) === (b?.preset ?? null) && (a?.amount ?? 1) === (b?.amount ?? 1);

/** The clip that carries the sound of the selection: the selected audio clip, or the audio clip linked to the selected picture. Null when the
 *  selection is not exactly one such clip (or one picture-and-sound pair), or a picture has no sound. */
export function soundTarget(project: Project | null, selection: ReadonlySet<string>): { clip: Clip; track: string; picture: Clip | null } | null {
  const seq = project?.sequences[0];
  if (!seq || selection.size === 0) return null;
  const picked: { clip: Clip; kind: string; track: string }[] = [];
  for (const tr of seq.tracks) for (const c of tr.clips) if (selection.has(c.id)) picked.push({ clip: c, kind: tr.kind, track: tr.id });
  const sounds = picked.filter((p) => p.kind === "audio");
  const pictures = picked.filter((p) => p.kind !== "audio");
  if (sounds.length === 1 && (pictures.length === 0 || (pictures.length === 1 && pictures[0]!.clip.link && pictures[0]!.clip.link === sounds[0]!.clip.link))) return { clip: sounds[0]!.clip, track: sounds[0]!.track, picture: pictures[0]?.clip ?? null };
  if (sounds.length === 0 && pictures.length === 1) {
    const pic = pictures[0]!.clip;
    if (!pic.link) return null;
    for (const tr of seq.tracks) {
      if (tr.kind !== "audio") continue;
      const s = tr.clips.find((c) => c.link === pic.link && c.id !== pic.id);
      if (s) return { clip: s, track: tr.id, picture: pic };
    }
  }
  return null;
}

/** Every clip in the selection that has sound of its own to mute: audio clips, and a picture's linked sound (the picture itself has none). */
export function mutableSounds(project: Project | null, selection: ReadonlySet<string>): Clip[] {
  const seq = project?.sequences[0];
  if (!seq || selection.size === 0) return [];
  const links = new Set<string>();
  for (const tr of seq.tracks) if (tr.kind !== "audio") for (const c of tr.clips) if (selection.has(c.id) && c.link) links.add(c.link);
  const out: Clip[] = [];
  for (const tr of seq.tracks) if (tr.kind === "audio") for (const c of tr.clips) if (selection.has(c.id) || (c.link && links.has(c.link))) out.push(c);
  return out;
}

/** The memory of "Mute clip": the level a muted clip had before (per clip, for this session), so Unmute brings it back. */
const before = new Map<string, number>();
export const rememberLevel = (id: string, v: number): void => { if (v > 0) before.set(id, v); };
export const levelBeforeMute = (id: string): number => before.get(id) ?? DEFAULT_VOLUME;

/** Mute (volume 0, remembering the old level) or unmute (back to the remembered level) every sound in `sounds`: muted only when all of them already are. One op per clip. */
export function muteOps(sounds: readonly Clip[]): { ops: Op[]; muting: boolean } {
  const muting = sounds.some((c) => audioOf(c).volume > 0);
  const ops: Op[] = [];
  for (const c of sounds) {
    const a = audioOf(c);
    if (muting) { if (a.volume === 0) continue; rememberLevel(c.id, a.volume); ops.push(audioOp(c, { ...a, volume: 0 })); }
    else ops.push(audioOp(c, { ...a, volume: levelBeforeMute(c.id) }));
  }
  return { ops, muting };
}

/** "60%" for a volume, "1.25" for seconds: no trailing zeros. */
export const percent = (volume: number): number => Math.round(volume * 100);
export const seconds = (ticks: number): number => Math.round((ticks / TICKS) * 100) / 100;
