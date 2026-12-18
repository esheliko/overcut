/**
 * UI-thread side of the preview Worker (M1-023). Owns the Worker, hands it the canvas (`transferControlToOffscreen`), runs the AudioContext
 * (Web Audio does not exist in workers; its output position is the master clock, sampled here and sent to the Worker), and mirrors the little
 * player state the UI reads (`frame`, `isPlaying`, `speed`) from the Worker's messages. The UI thread only receives state.
 */
import { installPageSignals, memoryTier } from "../memory";
import type { RendererInfo } from "@app/engine-client";
import { createWebAudio } from "./audio";
import type { AudioOut } from "./player";
import { isFatalGpuError } from "./gpuChoice";
import { epochNow, type FromPreview, type PreviewConfig, type PreviewRpc, type ToPreview } from "./protocol";
import { TICKS_PER_SECOND } from "./timing";
import { getDesktop, getNativeMedia } from "../media/sources";
import { answerNativeProxy } from "./proxy/native";
import { NativeMediaBridge, type NativeOp } from "./nativeMedia";
import { onThumb } from "../media/thumbBus";
import { UPLOAD_STORE } from "./uploadPath";
import { TRANSPARENT_PREVIEW_EVENT, transparentPreviewOn } from "./transparentPreview";
import { loadFullQuality, publishRung, QUALITY_EVENT } from "./quality";
import { SCRUB_PREP_EVENT, scrubPrepConfig } from "./strip/setting";
import { PROXY_CLEAR_EVENT, PROXY_CONFIG_EVENT, PROXY_RETRY_EVENT, currentProxyModes, proxyCapBytes, setProxyStatus } from "../media/proxy-state";

function readUpload(key: string): unknown {
  try { return (JSON.parse(localStorage.getItem(UPLOAD_STORE) ?? "{}") as Record<string, unknown>)[key] ?? null; } catch { return null; }
}
function writeUpload(key: string, value: unknown): void {
  try {
    const all = JSON.parse(localStorage.getItem(UPLOAD_STORE) ?? "{}") as Record<string, unknown>;
    all[key] = value;
    localStorage.setItem(UPLOAD_STORE, JSON.stringify(all));
  } catch { /* storage is blocked or full: the path is measured again next time */ }
}

export interface HostHandlers {
  onFrame(frame: number): void;
  onState(playing: boolean, rate: number): void;
  onError(message: string): void;
  /** Background scrub-strip progress 0..1, or null when nothing is being prepared. */
  onStrip?(progress: number | null): void;
  /** The quality ladder moved (0 = full pictures). */
  onRung?(rung: number, name: string): void;
  /**
   * The renderer died mid-session (a wgpu panic or GPU error trapped the Worker's engine): this host is dead. The owner replaces it with a new host
   * on a fresh canvas element on WebGL2 (render.md "Recovering from a GPU failure"). Called at most once.
   */
  onGpuLost?(message: string, backend: string | undefined): void;
}

/** The player as the UI sees it: synchronous reads of mirrored state, commands forwarded to the Worker. */
export class PlayerProxy {
  frame = 0;
  isPlaying = false;
  speed = 0;
  endFrame = 0;
  constructor(private readonly host: PreviewHost) {}
  seek(frame: number): void { this.frame = Math.min(this.endFrame, Math.max(0, Math.floor(frame))); this.host.send({ type: "cmd", cmd: { name: "seek", frame: this.frame } }); }
  step(delta: number): void { this.seek(this.frame + delta); }
  toggle(): void { this.host.unlockAudio(); this.host.send({ type: "cmd", cmd: { name: "toggle" } }); }
  key(key: "J" | "K" | "L"): void { this.host.unlockAudio(); this.host.send({ type: "cmd", cmd: { name: "key", key } }); }
  pause(): void { this.host.send({ type: "cmd", cmd: { name: "pause" } }); }
}

const transferred = new WeakSet<HTMLCanvasElement>();

export class PreviewHost {
  readonly player = new PlayerProxy(this);
  /** Resolves with the backend in use, rejects with a plain message when no GPU backend works. */
  readonly ready: Promise<RendererInfo>;
  private readonly worker: Worker;
  private audio: AudioOut | undefined;
  private clockTimer: ReturnType<typeof setInterval> | undefined;
  private nextId = 1;
  private readonly waiting = new Map<number, (v: unknown) => void>();
  disposed = false;

  constructor(canvas: HTMLCanvasElement, public h: HostHandlers, prefer: "auto" | "webgpu" | "webgl2" = "auto") {
    if (transferred.has(canvas)) throw new Error("this canvas already belongs to a preview");
    transferred.add(canvas);
    const offscreen = canvas.transferControlToOffscreen();
    this.worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    this.ready = new Promise<RendererInfo>((resolve, reject) => {
      this.onReady = { resolve, reject };
    });
    this.worker.addEventListener("message", (e: MessageEvent<FromPreview>) => this.onMessage(e.data));
    this.worker.addEventListener("error", (e) => {
      // An uncaught trap in the Worker (a panic outside a call this Worker catches) is the same as a reported one.
      if (this.backend && isFatalGpuError(e.message)) this.gpuLost(e.message);
      else this.onReady?.reject(new Error(e.message || "preview worker failed"));
    });
    this.send({ type: "init", canvas: offscreen, prefer }, [offscreen]);
    this.send({ type: "memory", tier: memoryTier() });
    this.offMemory = installPageSignals((shed) => this.send({ type: "memory", shed }));
    this.sendStrip();
    this.stripListener = () => this.sendStrip();
    window.addEventListener(SCRUB_PREP_EVENT, this.stripListener);
    this.proxyListener = () => this.sendProxy();
    this.clearListener = () => this.send({ type: "proxy-clear" });
    window.addEventListener(PROXY_CONFIG_EVENT, this.proxyListener);
    window.addEventListener(PROXY_CLEAR_EVENT, this.clearListener);
    this.retryListener = (e: Event) => { const id = (e as CustomEvent<string>).detail; if (typeof id === "string") this.send({ type: "proxy-retry", id }); };
    window.addEventListener(PROXY_RETRY_EVENT, this.retryListener);
    this.sendProxy();
    this.sendQuality();
    this.qualityListener = () => this.sendQuality();
    window.addEventListener(QUALITY_EVENT, this.qualityListener);
    if (transparentPreviewOn()) this.send({ type: "transparent-preview", on: true });
    this.checkerListener = () => this.send({ type: "transparent-preview", on: transparentPreviewOn() });
    window.addEventListener(TRANSPARENT_PREVIEW_EVENT, this.checkerListener);
    this.offThumb = onThumb((media, seconds, bmp) => {
      // A copy: the timeline keeps its own bitmap. Transferred, so the Worker owns it.
      void createImageBitmap(bmp).then((copy) => (this.disposed ? copy.close() : this.send({ type: "thumb", media, seconds, bitmap: copy }, [copy])), () => undefined);
    });
  }
  private offThumb: (() => void) | undefined;
  private offMemory: (() => void) | undefined;
  private stripListener: (() => void) | undefined;
  private sendStrip(): void { this.send({ type: "strip-config", ...scrubPrepConfig() }); }
  private proxyListener: (() => void) | undefined;
  private qualityListener: (() => void) | undefined;
  private checkerListener: (() => void) | undefined;
  private sendQuality(): void { this.send({ type: "quality", full: loadFullQuality(), ladder: true }); }
  private clearListener: (() => void) | undefined;
  private retryListener: ((e: Event) => void) | undefined;
  /** The per-item proxy switches and the cap shared with kept copies (computed here: the kept-copy numbers live on this thread). */
  private sendProxy(): void { void proxyCapBytes().then((capBytes) => this.send({ type: "proxy-config", modes: currentProxyModes(), capBytes })); }
  private onReady: { resolve(i: RendererInfo): void; reject(e: Error): void } | undefined;
  /** The backend the Worker opened (`webgpu` / `webgl2`), once ready. */
  backend: string | undefined;
  private lost = false;
  private gpuLost(message: string): void {
    if (this.lost || this.disposed) return;
    this.lost = true;
    this.h.onGpuLost?.(message, this.backend);
  }

  send(m: ToPreview, transfer: Transferable[] = []): void {
    if (!this.disposed) this.worker.postMessage(m, transfer);
  }

  /** Called from a user gesture (play key/click): starts the audio output while the gesture is still on the stack (Safari needs that). */
  unlockAudio(): void {
    this.audio ??= createWebAudio(48_000);
    void this.audio?.resume();
  }

  /** The shared project (or the sequence settings) changed: the Worker re-reads it and the same player takes the new length, rate and clips. */
  configure(c: PreviewConfig): void {
    this.player.endFrame = Math.ceil((c.endTicks * c.rate.num) / (TICKS_PER_SECOND * c.rate.den));
    this.player.frame = Math.min(this.player.frame, this.player.endFrame);
    this.send({ type: "config", ...c });
  }

  resize(width: number, height: number): void { this.send({ type: "resize", width, height }); }

  /** Test and measurement requests. */
  rpc<T = unknown>(rpc: PreviewRpc): Promise<T> {
    if (rpc.name === "fail-gpu" && !new URLSearchParams(location.search).has("e2e")) return Promise.reject(new Error("fail-gpu is a test hook (?e2e)"));
    return new Promise<T>((resolve) => {
      const id = this.nextId++;
      this.waiting.set(id, resolve as (v: unknown) => void);
      this.send({ type: "rpc", id, rpc });
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.send({ type: "dispose" });
    this.disposed = true;
    this.offThumb?.();
    this.offMemory?.();
    if (this.stripListener) window.removeEventListener(SCRUB_PREP_EVENT, this.stripListener);
    if (this.proxyListener) window.removeEventListener(PROXY_CONFIG_EVENT, this.proxyListener);
    if (this.clearListener) window.removeEventListener(PROXY_CLEAR_EVENT, this.clearListener);
    if (this.retryListener) window.removeEventListener(PROXY_RETRY_EVENT, this.retryListener);
    if (this.qualityListener) window.removeEventListener(QUALITY_EVENT, this.qualityListener);
    if (this.checkerListener) window.removeEventListener(TRANSPARENT_PREVIEW_EVENT, this.checkerListener);
    setProxyStatus(null);
    this.stopClock();
    this.audio?.stop();
    this.worker.terminate();
    void this.native?.dispose();
  }

  private sampleClock(): void {
    if (!this.audio) return;
    this.send({ type: "clock", audio: this.audio.clock.now(), epoch: epochNow() });
  }
  private startClock(): void {
    if (this.clockTimer || !this.audio) return;
    this.clockTimer = setInterval(() => this.sampleClock(), 100);
  }
  private stopClock(): void {
    if (this.clockTimer) clearInterval(this.clockTimer);
    this.clockTimer = undefined;
  }

  private onMessage(m: FromPreview): void {
    switch (m.type) {
      case "ready": this.backend = m.info.backend; this.onReady?.resolve(m.info); return;
      case "gpu-lost": this.gpuLost(m.message); return;
      case "fail": this.onReady?.reject(new Error(m.message)); return;
      case "frame": this.player.frame = m.frame; this.h.onFrame(m.frame); return;
      case "state":
        this.player.isPlaying = m.playing;
        this.player.speed = m.rate;
        if (m.playing) this.startClock(); else this.stopClock();
        this.h.onState(m.playing, m.rate);
        return;
      case "error": this.h.onError(m.message); return;
      case "strip": this.h.onStrip?.(m.progress); return;
      case "proxy": setProxyStatus(m.status); return;
      case "rung": publishRung(m.rung, m.name); this.h.onRung?.(m.rung, m.name); return;
      case "audio": this.audio?.schedule(m.left, m.right, m.when, m.tracks); return;
      case "audio-stop": this.audio?.stop(); return;
      case "audio-cut": this.audio?.cut?.(m.from); return;
      case "request":
        if (m.name === "native") void this.answerNative(m.id, m.op);
        else if (m.name === "proxy-native") void answerNativeProxy(getDesktop()?.proxies, m.op).then((value) => this.send({ type: "reply", id: m.id, value }));
        else if (m.name === "upload-get") this.send({ type: "reply", id: m.id, value: readUpload(m.key) });
        else void this.answerAudio(m.id);
        return;
      case "upload-set": writeUpload(m.key, m.value); return;
      case "reply": this.waiting.get(m.id)?.(m.value); this.waiting.delete(m.id); return;
    }
  }

  private async answerNative(id: number, op: NativeOp): Promise<void> {
    const bridge = (this.native ??= (() => { const media = getNativeMedia(); return media ? new NativeMediaBridge(media) : undefined; })());
    const { value, transfer } = bridge ? await bridge.answer(op) : { value: { error: { kind: "unsupported" as const, message: "no native decoder in this build" } }, transfer: [] };
    this.send({ type: "reply", id, value }, transfer);
  }
  private native: NativeMediaBridge | undefined;

  private async answerAudio(id: number): Promise<void> {
    this.audio ??= createWebAudio(48_000);
    const running = (await this.audio?.resume()) ?? false;
    this.send({ type: "reply", id, value: { running, audio: this.audio?.clock.now() ?? 0, epoch: epochNow() } });
  }
}

const registry = new WeakMap<HTMLCanvasElement, { host: PreviewHost; refs: number; timer?: ReturnType<typeof setTimeout> }>();

/**
 * One host per canvas element (a canvas can be handed to a Worker once). React may unmount and remount the same element in one tick (StrictMode,
 * effect re-runs): the Worker is only disposed when nobody re-acquired the canvas by the next task.
 */
export function acquirePreviewHost(canvas: HTMLCanvasElement, handlers: HostHandlers, prefer: "auto" | "webgpu" | "webgl2" = "auto"): { host: PreviewHost; release(): void } {
  let e = registry.get(canvas);
  if (e) { clearTimeout(e.timer); e.timer = undefined; e.host.h = handlers; }
  else { e = { host: new PreviewHost(canvas, handlers, prefer), refs: 0 }; registry.set(canvas, e); }
  e.refs++;
  const entry = e;
  return {
    host: entry.host,
    release() {
      if (--entry.refs > 0) return;
      entry.timer = setTimeout(() => { entry.host.dispose(); registry.delete(canvas); }, 0);
    },
  };
}
