import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { createDesktopApi } from "./desktop";
import { createEditing } from "./editing";
import { probeHost } from "./probe";
import { createNativeExportApi } from "./export/native";
import { toStorageError, type ProjectStorage } from "./persist/storage";
import { createTauriExportBackend, createTauriMedia } from "./native-media";
import { tauriProxyPlanner } from "./proxy";
import { createSpeechApi, type SpeechWorkerLike } from "./speech-api";
import { createNativeSpeech, pickDesktopModel } from "./speech-native";
import { modelStore } from "./models/store";
import type { SpeechApi } from "./speech";
import { newId } from "./project";
import { parseCapabilities, parseEngineInfo, parseOpenedProject, toProjectFileError, toSubtitleError, type CapcutImport, type Cue, type EffectManifest, type Engine } from "./types";

/** Native backend: the Rust engine runs in the Tauri shell process; commands are defined in apps/desktop/src-tauri/src/lib.rs. */
export function createTauriEngine(spawnSpeechWorker: () => SpeechWorkerLike): Engine {
  const media = createTauriMedia(invoke);
  const editing = createEditing({
    open: (projectJson) => invoke<void>("editor_open", { projectJson }),
    apply: (opsJson, coalesce) => invoke<string>("editor_apply", { opJson: opsJson, coalesce: coalesce ?? null }),
    undo: () => invoke<string>("editor_undo"),
    redo: () => invoke<string>("editor_redo"),
    setUndoLimit: (limit) => invoke<number>("editor_set_undo_limit", { limit }),
    project: () => invoke<string>("editor_project"),
    journal: () => invoke<string>("editor_journal"),
    // Tauri serializes JSON numbers: ticks are safe integers (checked in createEditing), so Number is exact.
    evaluate: (sequence, ticks, audioSamples) => invoke<string>("editor_evaluate", { sequence, ticks: Number(ticks), audioSamples }),
    snap: (sequence, params) => invoke<string>("editor_snap", { sequence, params }),
    takeLog: () => invoke<string>("editor_take_log"),
    checkpoint: () => invoke<string>("editor_checkpoint"),
    recover: (baseJson, checkpointJson, log) => invoke<string>("editor_recover", { baseJson, checkpointJson, log }),
  });
  return {
    backend: "tauri",
    desktop: createDesktopApi(invoke, (event, handler) => listen(event, handler)),
    media,
    proxies: tauriProxyPlanner(invoke),
    info: async () => parseEngineInfo(await invoke<string>("engine_info")),
    openProject: async (bytes) => {
      try {
        return parseOpenedProject(await invoke<string>("project_open", { bytes: Array.from(bytes) }));
      } catch (e) {
        throw toProjectFileError(e);
      }
    },
    saveProject: async (project, previous) => {
      try {
        const out = await invoke<number[]>("project_save", { projectJson: JSON.stringify(project), previous: Array.from(previous ?? []) });
        return Uint8Array.from(out);
      } catch (e) {
        throw toProjectFileError(e);
      }
    },
    fingerprintMedia: async (size, first, last) => {
      try {
        return await invoke<string>("media_fingerprint", { size, first: Array.from(first), last: Array.from(last) });
      } catch (e) {
        throw toProjectFileError(e);
      }
    },
    importCapcut: async (input) => {
      try {
        return JSON.parse(await invoke<string>("capcut_import", { input: Array.from(input), seed: newId() })) as CapcutImport;
      } catch (e) {
        throw toProjectFileError(e);
      }
    },
    // The loop (evaluate -> decode -> composite -> encode) is the browser's, run in the webview; decode and H.264 + AAC encode are libav in Rust.
    export: createNativeExportApi({
      backend: createTauriExportBackend(invoke),
      project: () => editing.project(),
      evaluate: (sequence, ticks, samples) => editing.evaluate(sequence, ticks, samples),
      media,
      openRenderer: async (canvas) => (await import("./wasm")).openWasmRenderer(canvas),
      openStretcher: async () => (await import("./wasm")).openWasmStretcher(),
      openDenoiser: async () => (await import("./wasm")).openWasmDenoiser(),
      openFx: async () => (await import("./wasm")).openWasmFx(),
    }),
    speech: tauriSpeech(spawnSpeechWorker),
    effects: { catalog: async () => JSON.parse(await invoke<string>("effects_catalog")) as EffectManifest[] },
    subtitles: {
      parse: async (text, fileName) => {
        try {
          return JSON.parse(await invoke<string>("subtitles_parse", { src: text, name: fileName })) as Cue[];
        } catch (e) {
          throw toSubtitleError(e);
        }
      },
      write: async (cues, format) => await invoke<string>("subtitles_write", { cuesJson: JSON.stringify(cues), format }),
    },
    peaks: {
      // PCM crosses IPC as JSON number arrays for now; native hosts will decode and extract in Rust without crossing (follow-up).
      begin: async (sampleRate, channels, resume) => {
        const { id, next_frame } = JSON.parse(await invoke<string>("peaks_job_begin", { sampleRate, channels, resume: Array.from(resume ?? []) })) as { id: number; next_frame: number };
        return {
          nextFrame: next_frame,
          push: (pcm) => invoke<void>("peaks_job_push", { id, pcm: Array.from(pcm) }),
          snapshot: async () => Uint8Array.from(await invoke<number[]>("peaks_job_snapshot", { id })),
          finish: async () => Uint8Array.from(await invoke<number[]>("peaks_job_finish", { id })),
          dispose: () => invoke<void>("peaks_job_drop", { id }),
        };
      },
      open: async (file) => {
        const v = JSON.parse(await invoke<string>("peaks_view_open", { bytes: Array.from(file) })) as { id: number; sample_rate: number; frames: number; complete: boolean };
        return {
          sampleRate: v.sample_rate, frames: v.frames, complete: v.complete,
          columns: async (startFrame, framesPerPx, count) => Int16Array.from(await invoke<number[]>("peaks_view_columns", { id: v.id, startFrame, framesPerPx, count })),
          close: () => invoke<void>("peaks_view_close", { id: v.id }),
        };
      },
    },
    editing,
    capabilities: async () => parseCapabilities(await invoke<string>("capabilities", { probeJson: await probeHost() })),
  };
}

/** The project folder inside the app's data directory, through the `store_*` Tauri commands (`crates/store`: real rename, fsync on append). */
export function createTauriStorage(project: string): ProjectStorage {
  const run = async <T>(cmd: string, args: Record<string, unknown>): Promise<T> => {
    try {
      return await invoke<T>(cmd, { project, ...args });
    } catch (e) {
      throw toStorageError(e);
    }
  };
  return {
    kind: "folder",
    read: async (name) => {
      const b = await run<number[] | null>("store_read", { name });
      return b ? Uint8Array.from(b) : null;
    },
    writeAtomic: (name, bytes) => run("store_write_atomic", { name, bytes: Array.from(bytes) }),
    append: (name, bytes) => run("store_append", { name, bytes: Array.from(bytes) }),
    truncate: (name, size) => run("store_truncate", { name, size }),
    remove: (name) => run("store_remove", { name }),
  };
}

/**
 * Auto captions on desktop: the shell's native ONNX Runtime (`speech-native.ts`) on base, or tiny when only tiny is installed; without
 * a runtime in the shell the webview runs the browser's captions Worker (onnxruntime-web, tiny).
 */
export async function openTauriSpeech(spawn: () => SpeechWorkerLike): Promise<SpeechApi> {
  const native = await createNativeSpeech(invoke, (event, handler) => listen(event, handler));
  if (!native) return createSpeechApi("desktop", spawn);
  return createSpeechApi("desktop", spawn, native, await pickDesktopModel(modelStore()));
}

/**
 * `Engine.speech`: `openTauriSpeech`, resolved on the first `transcribe` (the engine opens synchronously, and the runtime is not loaded
 * at start-up). Until then `defaultModel` is the one both paths run (tiny); the captions panel uses `openSpeech`, which resolves first.
 */
export function tauriSpeech(spawn: () => SpeechWorkerLike): SpeechApi {
  let api: Promise<SpeechApi> | undefined;
  let ready: SpeechApi | undefined;
  const open = () => (api ??= openTauriSpeech(spawn).then((a) => (ready = a)));
  return {
    defaultModel: () => (ready ?? createSpeechApi("desktop", spawn)).defaultModel(),
    transcribe: async (input, model, store, opts) => (await open()).transcribe(input, model, store, opts),
  };
}
