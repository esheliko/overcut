/**
 * The analysis Worker's logic (spawned per job from `index.ts`, entry `analysis-worker-entry.ts`), `docs/features/scenes-silence.md`.
 * - `scenes`: decodes the clip's pictures in order, one per timeline frame, draws each to a tiny picture (`deps.tiny`), and finds the scene
 *   changes (`scenes.ts`). The decoder streams forward, so a 20 minute clip is one pass, with progress.
 * - `levels`: mixes the clip alone to mono (the beat Worker's `mixClipMono`: the export mixer, with speed, trims and volume) and returns its
 *   level envelope (`silence.ts`); the editor finds the quiet parts for any "how quiet" without coming back here.
 * Messages: `scenes` / `levels` / `cancel` in; `progress`, `scenes`, `levels`, `error` out.
 */
import { BEAT_RATE } from "./beats";
import { mixClipMono, soloClip } from "./beats-worker";
import type { DrawableFrame, MediaVideo } from "./export/media";
import type { Evaluator } from "./wasm";
import type { Project } from "./model.generated";
import { AnalysisError, MAX_ANALYSIS_SECONDS, type AnalysisErrorCode, type AnalysisInput, type SceneInput } from "./analysis";
import { findSceneCuts, sceneFeatures, type SceneFeature } from "./scenes";
import { levelEnvelope, LEVEL_STEP_SEC } from "./silence";
import { BeatError } from "./beats";

const TICKS_PER_SECOND = 705_600_000;

export type AnalysisWorkerIn = ({ type: "scenes" } & SceneInput) | ({ type: "levels" } & AnalysisInput) | { type: "cancel" };
export type AnalysisWorkerOut =
  | { type: "progress"; done: number }
  | { type: "scenes"; cuts: number[]; kinds: ("cut" | "dissolve" | "fade")[]; frames: number; ms: number; decodeMs?: number; drawMs?: number }
  | { type: "levels"; env: Float32Array; startTick: number; stepTicks: number; ms: number }
  | { type: "error"; code: AnalysisErrorCode; message: string };

export interface AnalysisWorkerScope {
  onmessage: ((e: { data: AnalysisWorkerIn }) => void) | null;
  postMessage(msg: AnalysisWorkerOut, transfer?: Transferable[]): void;
}

export interface AnalysisWorkerDeps {
  /** The clip's media as pictures (`openBlobMedia(...).video`), undefined when it has none. */
  openVideo(blob: Blob, name: string): Promise<MediaVideo | undefined>;
  /** A decoded picture as RGBA of `SCENE_W` x `SCENE_H`. */
  tiny(frame: DrawableFrame): Uint8Array | Uint8ClampedArray | Promise<Uint8Array | Uint8ClampedArray>;
  openEvaluator(projectJson: string): Promise<Evaluator>;
  now(): number;
}

/** The clip, its track and its media from the project, checked for scene analysis. */
function sceneClip(project: Project, input: SceneInput) {
  const seq = project.sequences.find((s) => s.id === input.sequence);
  const track = seq?.tracks.find((t) => t.clips.some((c) => c.id === input.clip));
  const clip = track?.clips.find((c) => c.id === input.clip);
  if (!seq || !track || !clip) throw new AnalysisError("no_picture", "The clip is not in the sequence.");
  const media = project.media.find((m) => m.id === clip.media);
  if (track.kind !== "video" || !media || clip.text || clip.adjustment || clip.nested) throw new AnalysisError("no_picture", "Only a video clip can be split into scenes.");
  const num = clip.speed?.num ?? 1, den = clip.speed?.den ?? 1;
  if (num <= 0 || clip.reverse || clip.ramp) throw new AnalysisError("unsupported", "A frozen, reversed or speed-ramped clip cannot be split into scenes.");
  if (clip.duration > MAX_ANALYSIS_SECONDS * TICKS_PER_SECOND) throw new AnalysisError("too_long", "The clip is longer than 20 minutes.");
  return { clip, media, num, den };
}

export function serveAnalysisWorker(scope: AnalysisWorkerScope, deps: AnalysisWorkerDeps): void {
  const ctl = new AbortController();
  const check = () => { if (ctl.signal.aborted) throw new AnalysisError("cancelled", "Cancelled."); };
  scope.onmessage = (e) => {
    const msg = e.data;
    if (msg.type === "cancel") return ctl.abort();
    void (async () => {
      const t0 = deps.now();
      try {
        const project = JSON.parse(msg.projectJson) as Project;
        if (msg.type === "scenes") {
          const { clip, media, num, den } = sceneClip(project, msg);
          const blob = msg.sources[clip.media];
          if (!blob) throw new AnalysisError("offline", "The clip's file is not on this device.");
          const video = await deps.openVideo(blob, media.name);
          if (!video) throw new AnalysisError("no_picture", "This file has no pictures.");
          try {
            const ft = msg.frameTicks;
            // Timeline frames inside the clip (on the sequence's grid), one picture each.
            const g0 = Math.ceil(clip.start / ft), g1 = Math.ceil((clip.start + clip.duration) / ft);
            const total = Math.max(0, g1 - g0);
            const feats: SceneFeature[] = [];
            let decodeMs = 0, drawMs = 0;
            let last = deps.now();
            for (let g = g0; g < g1; g++) {
              check();
              const src = clip.source_in + Math.floor(((g * ft - clip.start) * num) / den);
              const ta = deps.now();
              const frame = await video.frame(src);
              const tb = deps.now();
              try { feats.push(sceneFeatures(await deps.tiny(frame))); } finally { frame.close(); }
              decodeMs += tb - ta; drawMs += deps.now() - tb;
              const now = deps.now();
              if (now - last > 150) { last = now; scope.postMessage({ type: "progress", done: (g - g0 + 1) / Math.max(1, total) }); }
            }
            const found = findSceneCuts(feats, { fps: TICKS_PER_SECOND / ft });
            scope.postMessage({ type: "scenes", cuts: found.map((c) => (g0 + c.frame) * ft), kinds: found.map((c) => c.kind), frames: feats.length, ms: deps.now() - t0, decodeMs, drawMs });
          } finally {
            video.close();
          }
          return;
        }
        // levels
        let solo: ReturnType<typeof soloClip>;
        try { solo = soloClip(project, msg.sequence, msg.clip); } catch { throw new AnalysisError("no_audio", "The clip is not in the sequence."); }
        if (solo.duration > MAX_ANALYSIS_SECONDS * TICKS_PER_SECOND) throw new AnalysisError("too_long", "The clip is longer than 20 minutes.");
        const c = solo.project.sequences[0]!.tracks[0]!.clips[0]!;
        if (!msg.sources[c.media]) throw new AnalysisError("offline", "The clip's file is not on this device.");
        scope.postMessage({ type: "progress", done: 0.05 });
        const ev = await deps.openEvaluator(JSON.stringify(solo.project));
        try {
          const mono = await mixClipMono(msg, ev, solo, ctl.signal);
          check();
          const env = levelEnvelope(mono, BEAT_RATE);
          const first = Math.ceil((solo.start * BEAT_RATE) / TICKS_PER_SECOND);
          const startTick = Math.round((first * TICKS_PER_SECOND) / BEAT_RATE);
          const stepTicks = (Math.max(1, Math.round(BEAT_RATE * LEVEL_STEP_SEC)) * TICKS_PER_SECOND) / BEAT_RATE;
          scope.postMessage({ type: "levels", env, startTick, stepTicks, ms: deps.now() - t0 }, [env.buffer]);
        } finally {
          ev.free();
        }
      } catch (err) {
        const code: AnalysisErrorCode = err instanceof AnalysisError ? err.code : err instanceof BeatError ? (err.code === "cancelled" ? "cancelled" : err.code === "no_audio" ? "no_audio" : "failed") : "failed";
        scope.postMessage({ type: "error", code, message: err instanceof Error ? err.message : String(err) });
      }
    })();
  };
}
