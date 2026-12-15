/**
 * Messages between the UI thread and the preview Worker (M1-023). The Worker owns the compositor (on the transferred canvas), the player loop,
 * decoding and audio mixing; the UI thread keeps the AudioContext (Web Audio does not exist in workers), which stays the master clock.
 */
import type { RendererInfo } from "@app/engine-client";
import type { NativeOp } from "./nativeMedia";
import type { NativeProxyOp } from "./proxy/native";
import type { ProxyStatus } from "./proxy/status";
import type { Rate } from "./timing";

export type PreviewCommand =
  | { name: "seek"; frame: number }
  | { name: "step"; delta: number }
  | { name: "toggle" }
  | { name: "key"; key: "J" | "K" | "L" }
  | { name: "play"; rate: number }
  | { name: "pause" };

/** Test and measurement requests (answered with a `reply`). */
export type PreviewRpc =
  | { name: "stats" }
  | { name: "probe"; x: number; y: number }
  /** The pixel at fractions (u, v) of the presented picture (the eyedropper, UX-6): [r, g, b] 0..255. */
  | { name: "pixel"; u: number; v: number }
  | { name: "frames" }
  | { name: "position" }
  | { name: "gpu" }
  | { name: "strip" }
  /** Proxy jobs and where each media item's pictures come from (`proxy/`, docs/features/proxies.md). */
  | { name: "proxy" }
  | { name: "memory"; /** Test hook: shed first, then report (no refill in between). */ shed?: "soft" | "hard" }
  | { name: "bench"; width: number; height: number; frames: number }
  | { name: "parity"; frame: number }
  /** The presented canvas as RGBA (test only): `{ width, height, data }`. Seek and wait for the exact frame first. */
  | { name: "shot" }
  /** Test only: the player's decoders hand over at most one frame per `ms` (0 = off), so "decoding cannot keep up" is the same on every machine. */
  | { name: "decode-pace"; ms: number }
  /** Test hook: play with this upload path, as a device whose measurement chose it (`frame` = the S24's GPU path). */
  | { name: "upload-path"; path: "frame" | "cpu" }
  /** Test and import: reads a LUT file's text with the compositor's parser and keeps it under `key`. Answers `{ ok, dims, size }` or `{ ok: false, error }`. */
  | { name: "lut-check"; key: string; text: string }
  /** A LUT left the device library: the compositor frees it and the picture is drawn again without that grade (FU-20). */
  | { name: "lut-remove"; key: string }
  /** Test hook (`?e2e` only, checked on the UI thread): the next present fails as a wgpu panic would (a trapped WebAssembly call), to check the preview recovers on WebGL2. */
  | { name: "fail-gpu" }
  /** The picture at the playhead as a small JPEG for the project card (`docs/features/projects.md`); `null` when it is black or cannot be had. */
  | { name: "poster" }
  /** The first frame of the project (frame 0) as a small JPEG at the project's own shape, for the export sheet; the playhead is put back. `null` while playing, black, or when no frame arrives. */
  | { name: "first-frame" }
  /** The scopes of the presented frame (T2-05, `scopes/scopeMath.ts`): `ScopeFrame`, or `null` when no frame is presented within a second. Only while the panel is open. */
  | { name: "scope" };

/** What the Worker plays: the shared project's JSON (empty = the idle, black timeline) and the sequence settings. */
export interface PreviewConfig {
  project: string;
  sequence: string;
  rate: Rate;
  size: { width: number; height: number };
  endTicks: number;
}

export type ToPreview =
  | { type: "init"; canvas: OffscreenCanvas; prefer: "auto" | "webgpu" | "webgl2" }
  /** First message: the player is created. Later ones: the project changed (edit, undo, import): the evaluator is replaced and the same player reconfigured. */
  | ({ type: "config" } & PreviewConfig)
  /** The file behind a media item (cloned, not copied): the Worker opens its own decoder. */
  | { type: "media"; id: string; file: File; /** Source fingerprint (hash + size): keys the scrub strip in the cache. Without it no strip is made. */ fp?: string }
  /** The scrub-strip setting (`strip/`): on/off and the storage cap in bytes. Sent when the Worker starts and whenever the setting changes. */
  | { type: "strip-config"; enabled: boolean; capBytes: number }
  /** A file that stays on disk (desktop): the Worker cannot hold it, so it asks the UI thread's native decoder for frames (`NativeOp`). */
  | { type: "media-native"; id: string; path: string; fp?: string; size?: number }
  /** Proxy settings (docs/features/proxies.md): the per-item switch (`auto` when absent) and the storage cap in bytes (shared with kept copies). */
  | { type: "proxy-config"; modes: Record<string, "auto" | "on" | "off">; capBytes: number }
  /** "Clear proxies": stop every build and delete every proxy on this device (they are rebuilt when the policy still asks for them). */
  | { type: "proxy-clear" }
  /** Memory policy (apps/web/src/memory): the page's device tier (a Worker cannot see the `?mem=` flag) and its pressure signals (hidden page). */
  | { type: "memory"; tier?: "low" | "mid" | "high"; shed?: "soft" | "hard" }
  /** The media card's "Retry": queue a failed or stopped lighter copy again now (W3-1). */
  | { type: "proxy-retry"; id: string }
  /** Preview quality (`quality.ts`, `ladder.ts`): `full` = paused frames and stills from the original; `ladder` = adapt playback pictures to the device. */
  | { type: "quality"; full: boolean; ladder: boolean }
  /** Preview of a transparent export (`transparentPreview.ts`): no project background, a checkerboard where nothing is drawn. */
  | { type: "transparent-preview"; on: boolean }
  | { type: "unmedia"; id: string }
  /** A filmstrip thumbnail the timeline made (upright, transferred): kept as a scrub stand-in for media `media` at `seconds`. */
  | { type: "thumb"; media: string; seconds: number; bitmap: ImageBitmap }
  | { type: "resize"; width: number; height: number }
  | { type: "cmd"; cmd: PreviewCommand }
  /** The audible audio clock sampled on the UI thread: `audio` (seconds) at `epoch` (ms, `performance.timeOrigin + performance.now()`). */
  | { type: "clock"; audio: number; epoch: number }
  | { type: "rpc"; id: number; rpc: PreviewRpc }
  | { type: "reply"; id: number; value: unknown }
  | { type: "dispose" };

export type FromPreview =
  | { type: "ready"; info: RendererInfo }
  | { type: "fail"; message: string }
  /** The renderer died mid-session (a wgpu panic or GPU error trapped the engine's WebAssembly instance): the host restarts the preview on WebGL2. */
  | { type: "gpu-lost"; message: string }
  | { type: "frame"; frame: number }
  | { type: "state"; playing: boolean; rate: number }
  /** Background scrub-strip work: overall progress 0..1 while something is being prepared, null when nothing is. */
  | { type: "strip"; progress: number | null }
  /** Proxy jobs changed (state, progress, storage). */
  | { type: "proxy"; status: ProxyStatus }
  /** The quality ladder moved while playing (`ladder.ts`): 0 = full pictures. */
  | { type: "rung"; rung: number; name: string }
  | { type: "error"; message: string }
  /** `tracks`: the chunk's per-track peaks for the mixer's meters (`audioMix.ts` `TrackPeaks`), block 0 at clock time `at`. */
  | { type: "audio"; left: Float32Array<ArrayBuffer>; right: Float32Array<ArrayBuffer>; when: number; tracks?: { peaks: Record<string, Float32Array>; at: number } }
  | { type: "audio-stop" }
  /** Cancel the chunks scheduled to start at or after `from` (audible clock seconds): an edit while playing replaces them. */
  | { type: "audio-cut"; from: number }
  /** The worker asks the UI thread to start the audio output; answered with a `reply` `{ running, audio, epoch }`. */
  | { type: "request"; id: number; name: "audio-resume" }
  /** A question for the UI thread's native decoder (desktop preview of on-disk files); answered with a `reply` (a `NativeReply`). */
  | { type: "request"; id: number; name: "native"; op: NativeOp }
  /** A question for the desktop shell's native proxy builder (D-01); answered with a `reply` (a `NativeProxyReply`). */
  | { type: "request"; id: number; name: "proxy-native"; op: NativeProxyOp }
  /** The stored upload-path choice for `key` (local storage lives on the UI thread); answered with a `reply` (the stored value or null). */
  | { type: "request"; id: number; name: "upload-get"; key: string }
  /** Remember the measured upload path for `key` (re-measured when the GPU or browser version changes). */
  | { type: "upload-set"; key: string; value: unknown }
  | { type: "reply"; id: number; value: unknown };

/** Wall clock shared by every thread of the page (ms). */
export const epochNow = (): number => performance.timeOrigin + performance.now();
