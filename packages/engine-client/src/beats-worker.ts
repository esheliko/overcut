/**
 * The beat Worker's logic (spawned per run from `index.ts`, entry `beats-worker-entry.ts`): mixes one clip alone to 11 025 Hz mono (the
 * export mixer, with its speed; no presets or noise reduction: onsets want the raw sound), then runs `app_audio::beats::detect`.
 * Messages: `start` / `cancel` in, `done` / `error` out.
 */
import { AudioMixer } from "./export/audio-mix";
import { sampleTicks, type ExportPlan } from "./export/plan";
import { openUsedMedia } from "./export/web-env";
import type { Evaluator } from "./wasm";
import { BEAT_RATE, BeatError, type BeatErrorCode, type BeatInput, type BeatResult } from "./beats";
import type { Project } from "./model.generated";

const TICKS_PER_SECOND = 705_600_000;
const BLOCK = BEAT_RATE * 10;
/** Longest clip analysed (seconds): 20 minutes is ~13 M samples at this rate. */
export const MAX_BEAT_SECONDS = 20 * 60;

export type BeatsWorkerIn = ({ type: "start" } & BeatInput) | { type: "cancel" };
export type BeatsWorkerOut = ({ type: "done" } & BeatResult) | { type: "error"; code: BeatErrorCode; message: string };

export interface BeatsWorkerScope {
  onmessage: ((e: { data: BeatsWorkerIn }) => void) | null;
  postMessage(msg: BeatsWorkerOut): void;
}

export interface BeatsWorkerDeps {
  openEvaluator(projectJson: string): Promise<Evaluator>;
  /** `app_audio::beats::detect` (the wasm `detect_beats`): seconds from the first sample. */
  detect(mono: Float32Array, rate: number): Promise<{ bpm: number; beats: number[] }>;
  now(): number;
}

/** The project with only `clip` left in its sequence (on its own track, unmuted), so the mix is that clip alone; and the clip. */
export function soloClip(project: Project, sequence: string, clip: string): { project: Project; start: number; duration: number } {
  const seq = project.sequences.find((s) => s.id === sequence);
  const track = seq?.tracks.find((t) => t.clips.some((c) => c.id === clip));
  const c = track?.clips.find((x) => x.id === clip);
  if (!seq || !track || !c) throw new BeatError("no_audio", "The clip is not in the sequence.");
  if (track.kind === "text") throw new BeatError("no_audio", "A text clip has no sound.");
  const solo = { ...track, clips: [c], mute: false, solo: false };
  return { project: { ...project, sequences: [{ ...seq, tracks: [solo] }] }, start: c.start, duration: c.duration };
}

/** One clip alone, mono at `BEAT_RATE` (the two channels averaged), from its first to its last sample. */
export async function mixClipMono(input: BeatInput, ev: Evaluator, solo: ReturnType<typeof soloClip>, signal: AbortSignal): Promise<Float32Array> {
  const seq = solo.project.sequences[0]!;
  const first = Math.ceil((solo.start * BEAT_RATE) / TICKS_PER_SECOND);
  const total = Math.floor(((solo.start + solo.duration) * BEAT_RATE) / TICKS_PER_SECOND) - first;
  if (!(total > 0)) throw new BeatError("no_audio", "The clip is too short.");
  if (total > MAX_BEAT_SECONDS * BEAT_RATE) throw new BeatError("failed", "The clip is longer than 20 minutes.");
  const plan = { sequence: seq, sampleRate: BEAT_RATE } as ExportPlan;
  const used = await openUsedMedia(plan, solo.project, { sequence: seq.id, sources: input.sources } as Parameters<typeof openUsedMedia>[2], ev.media);
  try {
    const mixer = new AudioMixer(BEAT_RATE, used.audioOf, ev.stretch);
    const out = new Float32Array(total);
    const planar = new Float32Array(BLOCK * 2);
    for (let at = 0; at < total; at += BLOCK) {
      if (signal.aborted) throw new BeatError("cancelled", "Beat detection was cancelled.");
      const n = Math.min(BLOCK, total - at);
      const buf = planar.subarray(0, n * 2);
      buf.fill(0);
      await mixer.mix(ev.evaluate(seq.id, sampleTicks(first + at, BEAT_RATE), n), n, buf);
      for (let i = 0; i < n; i++) out[at + i] = (buf[i]! + buf[n + i]!) * 0.5;
    }
    return out;
  } finally {
    used.dispose();
  }
}

export function serveBeatsWorker(scope: BeatsWorkerScope, deps: BeatsWorkerDeps): void {
  const ctl = new AbortController();
  scope.onmessage = (e) => {
    const msg = e.data;
    if (msg.type === "cancel") return ctl.abort();
    void (async () => {
      let ev: Evaluator | undefined;
      try {
        const t0 = deps.now();
        const solo = soloClip(JSON.parse(msg.projectJson) as Project, msg.sequence, msg.clip);
        ev = await deps.openEvaluator(JSON.stringify(solo.project));
        const mono = await mixClipMono(msg, ev, solo, ctl.signal);
        const t1 = deps.now();
        const found = await deps.detect(mono, BEAT_RATE);
        const t2 = deps.now();
        if (found.beats.length < 2) throw new BeatError("no_beat", "No steady beat was found in this clip.");
        // Seconds from the clip's first mixed sample to timeline ticks, inside the clip.
        const first = Math.ceil((solo.start * BEAT_RATE) / TICKS_PER_SECOND);
        const base = (first * TICKS_PER_SECOND) / BEAT_RATE;
        const end = solo.start + solo.duration;
        const beats = found.beats.map((s) => Math.round(base + s * TICKS_PER_SECOND)).filter((t) => t >= solo.start && t < end);
        scope.postMessage({ type: "done", bpm: found.bpm, beats, seconds: mono.length / BEAT_RATE, mixMs: t1 - t0, detectMs: t2 - t1 });
      } catch (err) {
        const code = err instanceof BeatError ? err.code : "failed";
        scope.postMessage({ type: "error", code, message: err instanceof Error ? err.message : String(err) });
      } finally {
        ev?.free();
      }
    })();
  };
}
