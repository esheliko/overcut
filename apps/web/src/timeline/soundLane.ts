/** Where the SOUND of a video goes when its picture is placed (drop from the bin, paste): the preferred audio track if it is free over the range, else the first
 *  unlocked audio track that is, else a NEW audio track (A2, A3 ...) at the bottom. The picture never moves because its sound clashes. Pure; the caller applies the ops
 *  together with the inserts, so it is one undo step. */
import { addTrackOp, newTrack, type Clip, type Op, type Project } from "@app/engine-client";
import { CK_MUSIC } from "./scene";

export interface SoundSpan { readonly start: number; readonly end: number; readonly prefer?: string }

const overlaps = (a: { start: number; end: number }, s: number, e: number): boolean => a.start < e && a.end > s;

/** For each span, the audio track to use, plus the `add_track` ops for any track that had to be created (they come first in the batch). */
export function planSound(p: Project, spans: readonly SoundSpan[], newId: () => string): { tracks: string[]; ops: Op[] } {
  const seq = p.sequences[0];
  const ops: Op[] = [];
  if (!seq) return { tracks: spans.map(() => ""), ops };
  const audio = seq.tracks.filter((t) => t.kind === "audio");
  const lanes: { id: string; locked: boolean; held: { start: number; end: number }[] }[] = audio.map((t) => ({
    id: t.id, locked: !!t.locked, held: t.clips.map((c: Clip) => ({ start: c.start, end: c.start + c.duration })),
  }));
  let made = 0;
  const tracks = spans.map((sp) => {
    const free = (l: (typeof lanes)[number]) => !l.locked && !l.held.some((h) => overlaps(h, sp.start, sp.end));
    const pick = (sp.prefer ? lanes.find((l) => l.id === sp.prefer && free(l)) : undefined) ?? lanes.find(free);
    if (pick) { pick.held.push({ start: sp.start, end: sp.end }); return pick.id; }
    const id = newId();
    ops.push(addTrackOp(seq.id, newTrack(id, "audio", `A${audio.length + made + 1}`), seq.tracks.length + made));
    made++;
    lanes.push({ id, locked: false, held: [{ start: sp.start, end: sp.end }] });
    return id;
  });
  return { tracks, ops };
}

/** Waveform ink per clip kind (T2-06): music in `music` (the theme's `--clip-music-wave`), every other sound in the sound lane's wave colour. UX r17 (A-17): sound
 *  lanes take turns, so two of them read apart: `lane` is the lane's place among the sound (not music) lanes, and every second one mixes the wave colour 45 % toward
 *  the theme's text colour (paler in the dark themes, deeper in the light one; both still well above 3:1 on the clip body). Pure, so it is unit-tested. */
export const waveInk = (p: { audioWave: string; musicStrip: string; fg?: string }, kind: number, music: string = p.musicStrip, lane = 0): string =>
  (kind === CK_MUSIC ? music : lane % 2 === 1 && p.fg ? mixHex(p.audioWave, p.fg, 0.45) : p.audioWave);

/** Where track `t` stands among the sound lanes that are not music lanes (0 = the first), for `waveInk`. Scans the tracks (a handful), allocates nothing. */
export function soundLaneOrdinal(scene: { trackCount: number; trackKind: Uint8Array; trackMusic: Uint8Array }, t: number): number {
  let n = 0;
  for (let k = 0; k < t && k < scene.trackCount; k++) if (scene.trackKind[k] === 1 && !scene.trackMusic[k]) n++;
  return n;
}

const mixed = { a: "", b: "", t: -1, out: "" };
/** `#rrggbb` `a` mixed `t` of the way toward `b` (sRGB); `a` unchanged when either is not a 6-digit hex. The last answer is kept: the painter asks per clip per frame. */
export function mixHex(a: string, b: string, t: number): string {
  if (mixed.a === a && mixed.b === b && mixed.t === t) return mixed.out;
  const hex = /^#[0-9a-f]{6}$/i;
  let out = a;
  if (hex.test(a) && hex.test(b)) {
    const ch = (s: string, i: number) => parseInt(s.slice(1 + i * 2, 3 + i * 2), 16);
    out = `#${[0, 1, 2].map((i) => Math.round(ch(a, i) + (ch(b, i) - ch(a, i)) * t).toString(16).padStart(2, "0")).join("")}`;
  }
  mixed.a = a; mixed.b = b; mixed.t = t; mixed.out = out;
  return out;
}
