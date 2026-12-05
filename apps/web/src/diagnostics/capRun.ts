/**
 * Runs the Captions check (CAP, `cap.ts`): gets the clip (fetched from its pinned URL and SHA-256-checked, recorded in the network log as "Your
 * download"; or a file the person picks), builds a one-clip project around it and runs auto captions on it through the same path as the Captions
 * tool (`Engine.speech`: captions Worker, export mixer, Rust pipeline, onnxruntime-web) with the installed model. A picked file whose SHA-256 is
 * a known clip's is scored against that clip's reference.
 */
import { PROJECT_SCHEMA_VERSION, modelStore, openMediaApi, openSpeech, type ModelEntry, type Project, type SpeechPhase } from "@app/engine-client";
import { recordNetworkEvent } from "../privacy/networkLog";
import { clipUrl, wer, type CapClip, type CapRun } from "./cap";

export type CapClips = { ci: CapClip; full: CapClip };
/** The reference clips (text, size, SHA-256), loaded only when the check runs. */
export const loadClips = (): Promise<CapClips> => import("./cap-clips.json").then((m) => (m as unknown as { default: CapClips }).default);

export const sha256 = async (b: Blob): Promise<string> =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", await b.arrayBuffer()))].map((x) => x.toString(16).padStart(2, "0")).join("");

export class CapError extends Error {
  constructor(readonly code: "model_missing" | "download" | "checksum" | "media" | "cancelled", message: string, readonly model?: ModelEntry) {
    super(message);
  }
}

/** The installed captions model (the platform default), or a `model_missing` error naming it. */
export async function readyModel(): Promise<ModelEntry> {
  const model = (await openSpeech()).defaultModel();
  if ((await modelStore().status(model.id)) !== "ready") throw new CapError("model_missing", model.name, model);
  return model;
}

/** Fetches a reference clip from its pinned URL; refuses a body whose SHA-256 is not the pinned one. */
export async function fetchClip(clip: CapClip, signal?: AbortSignal, onProgress?: (f: number) => void): Promise<File> {
  const url = clipUrl(clip);
  let got = 0;
  const parts: Uint8Array[] = [];
  try {
    const r = await fetch(url, { signal, cache: "no-store" });
    if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`);
    const reader = r.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      got += value.byteLength;
      onProgress?.(Math.min(1, got / clip.bytes));
    }
  } catch (e) {
    if (signal?.aborted) throw new CapError("cancelled", "cancelled");
    throw new CapError("download", e instanceof Error ? e.message : String(e));
  } finally {
    recordNetworkEvent({ url, bytes: got, initiator: "user-download" });
  }
  const file = new File(parts as BlobPart[], clip.file, { type: clip.file.endsWith(".wav") ? "audio/wav" : "audio/mp4" });
  if ((await sha256(file)) !== clip.sha256) throw new CapError("checksum", clip.file);
  return file;
}

const hex = (n: number): string => n.toString(16).padStart(32, "0");

/** Auto captions on `file` with `model`; `clip` is the reference it is scored against (null: a person's own file, no WER). */
export async function runCap(
  file: File,
  kind: CapRun["clip"],
  clip: CapClip | null,
  model: ModelEntry,
  opts: { signal?: AbortSignal; onProgress?(phase: SpeechPhase, f: number): void } = {},
): Promise<CapRun & { text: string }> {
  let duration: number;
  try {
    const handle = await (await openMediaApi()).open(file);
    duration = handle.info.durationTicks;
    if (!handle.info.audio) throw new Error("no sound track");
    handle.close();
  } catch (e) {
    throw new CapError("media", e instanceof Error ? e.message : String(e));
  }
  const media = hex(2);
  const project = {
    id: hex(1), name: "captions-check", schema_version: PROJECT_SCHEMA_VERSION,
    media: [{ id: media, kind: "audio", name: file.name, uri: `file:${file.name}` }],
    sequences: [{ id: hex(3), name: "main", frame_rate: { num: 30, den: 1 }, resolution: { width: 640, height: 360 }, sample_rate: 48000,
      tracks: [{ id: hex(4), kind: "audio", locked: false, muted: false, name: "A1", clips: [{ id: hex(5), media, start: 0, source_in: 0, duration }] }] }],
  } as unknown as Project;
  const speech = await openSpeech();
  const t0 = performance.now();
  let res;
  try {
    res = await speech.transcribe({ projectJson: JSON.stringify(project), sequence: hex(3), sources: { [media]: file } }, model, modelStore(), { language: "en", signal: opts.signal, onProgress: opts.onProgress });
  } catch (e) {
    if (opts.signal?.aborted) throw new CapError("cancelled", "cancelled");
    throw e;
  }
  const wallSeconds = (performance.now() - t0) / 1000;
  const text = res.cues.map((c) => c.text).join(" ");
  const score = clip ? wer(clip.text, text) : null;
  const s = res.stats;
  return {
    model: model.id, audioSeconds: s.audioSeconds, wallSeconds, loadSeconds: s.loadSeconds, speechSeconds: s.speechSeconds, rtf: s.rtf,
    werPct: score ? score.wer * 100 : null, refWords: score ? score.refWords : null, backend: s.backend, threads: s.threads, clip: kind, text,
  };
}
