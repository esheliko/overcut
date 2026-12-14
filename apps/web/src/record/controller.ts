/**
 * Voice-over recording (M3 T2-05, `docs/features/voice-over.md`): one recorder for the whole app. The Voice-over panel, the phone strip, the
 * shortcut and the floating "recording" pill all read and drive this one state, so closing the panel never stops a take.
 *
 * Audio path: microphone -> MediaStreamSource -> AudioWorklet (`recorder-worklet.js`, audio thread) -> MessagePort -> Worker (`wav-worker.ts`)
 * that writes the WAV. The UI thread only gets a peak level 20 times a second and the finished file. The take then goes through the normal
 * import (`useMediaBin.importSources`, `at` = where recording started): stored like imported media, one undo step.
 */
import { setMonitorGain } from "../preview/audio";
// Emitted as its own file, never inlined as a data: URL (the site's CSP allows scripts from 'self' only; worklet modules count as scripts).
import workletUrl from "./recorder-worklet.js?url&no-inline";
import { dropPending, pendingId, writePendingMeta } from "./pending";
import { COUNT_IN, DUCK_GAIN, MIN_TAKE_SECONDS, micProblem, peakDb, takeName, type MicProblem, type Monitor } from "./wav";

export type Phase = "idle" | "explain" | "opening" | "countIn" | "recording" | "saving";

export interface RecState {
  phase: Phase;
  /** 3, 2, 1 during the count-in. */
  count: number;
  /** The microphone's level (dBFS, -60 = silence) while it is open. */
  level: number;
  /** Wall-clock time recorded so far (ms). */
  elapsedMs: number;
  monitor: Monitor;
  /** Why the last attempt did not record (shown until the next attempt). */
  problem?: MicProblem | "short" | "save";
  /** The last take: wall-clock length (ms) and samples recorded (seconds), for the panel's note and the smoke test. */
  last?: { name: string; wallMs: number; seconds: number; at: number };
}

/** What the app provides (App.tsx registers it): the playhead, the transport, and the import that lands the take. */
export interface RecordHost {
  /** The playhead in ticks. */
  playheadTicks(): number;
  isPlaying(): boolean;
  togglePlay(): void;
  /** Names of the project's media (the next take is "Voice-over n+1"). */
  mediaNames(): string[];
  /** Import `file` and put it on a free (or new) audio track at `at` ticks: one undo step. */
  land(file: File, at: number): Promise<void>;
  /** The open project's id (M5 lane AM: a take is written to the device as it records, under this project, so a crash cannot lose it). */
  projectId?(): string | null;
}

const MONITOR_KEY = "overcut.voiceover.monitor";
const loadMonitor = (): Monitor => { try { return localStorage.getItem(MONITOR_KEY) === "duck" ? "duck" : "mute"; } catch { return "mute"; } };

let state: RecState = { phase: "idle", count: 0, level: -60, elapsedMs: 0, monitor: loadMonitor() };
const subs = new Set<() => void>();
const set = (patch: Partial<RecState>) => { state = { ...state, ...patch }; for (const s of subs) s(); };

export const recorder = {
  get: (): RecState => state,
  subscribe(cb: () => void): () => void { subs.add(cb); return () => { subs.delete(cb); }; },
};

let host: RecordHost | null = null;
export const setRecordHost = (h: RecordHost | null): void => { host = h; };

/** Is the microphone already allowed (no browser prompt will show)? Unknown counts as "not yet": the explanation comes first. */
async function micAllowed(): Promise<boolean> {
  try {
    const p = await navigator.permissions?.query({ name: "microphone" as PermissionName });
    return p?.state === "granted";
  } catch { return false; }
}

interface Live {
  stream: MediaStream;
  ctx: AudioContext;
  node: AudioWorkletNode;
  worker: Worker;
  timers: number[];
  startedAt: number;
  at: number;
  played: boolean;
  /** Id of the take's safety-net files on the device (`pending.ts`), or null when the project is unknown. */
  pending: string | null;
}
let live: Live | null = null;

function release(): void {
  const l = live;
  live = null;
  if (!l) return;
  for (const t of l.timers) { clearTimeout(t); clearInterval(t); }
  try { l.node.port.postMessage({ cmd: "close" }); l.node.disconnect(); } catch { /* gone */ }
  for (const t of l.stream.getTracks()) t.stop();
  void l.ctx.close().catch(() => undefined);
  l.worker.terminate();
  setMonitorGain(1);
}

/** The capture context, made inside the press (a user gesture): Safari only lets audio start from one. `null` where Web Audio is missing. */
function makeContext(): AudioContext | null {
  if (typeof AudioContext === "undefined" || typeof AudioWorkletNode === "undefined") return null;
  const ctx = new AudioContext({ latencyHint: "interactive" });
  void ctx.resume().catch(() => undefined);
  return ctx;
}

async function open(ctx: AudioContext | null = makeContext()): Promise<void> {
  set({ phase: "opening", problem: undefined, level: -60, elapsedMs: 0 });
  let stream: MediaStream | null = null;
  try {
    if (!ctx || !navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error("no getUserMedia"), { name: "NotSupportedError" });
    // Echo cancellation only when the project still plays out loud (ducked); muted, the voice is recorded as it is.
    const duck = state.monitor === "duck";
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: duck, noiseSuppression: false, autoGainControl: false }, video: false });
    if (state.phase !== "opening") { for (const t of stream.getTracks()) t.stop(); void ctx.close().catch(() => undefined); return; } // cancelled while the browser asked
    await ctx.audioWorklet.addModule(workletUrl);
    const node = new AudioWorkletNode(ctx, "overcut-recorder", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
    const worker = new Worker(new URL("./wav-worker.ts", import.meta.url), { type: "module", name: "voice-over" });
    const ch = new MessageChannel();
    const pending = host?.projectId?.() ? pendingId() : null;
    node.port.postMessage({ port: ch.port1 }, [ch.port1]);
    worker.postMessage({ port: ch.port2, sampleRate: ctx.sampleRate, pending: pending ?? undefined }, [ch.port2]);
    node.port.onmessage = (e: MessageEvent<{ peak?: number }>) => { if (e.data.peak !== undefined) set({ level: peakDb(e.data.peak) }); };
    ctx.createMediaStreamSource(stream).connect(node);
    node.connect(ctx.destination); // the node outputs silence; being connected keeps it running
    await ctx.resume().catch(() => undefined);
    live = { stream, ctx, node, worker, timers: [], startedAt: 0, at: 0, played: false, pending };
    countIn();
  } catch (e) {
    if (stream) for (const t of stream.getTracks()) t.stop();
    if (ctx && !live) void ctx.close().catch(() => undefined);
    release();
    set({ phase: "idle", problem: micProblem(e) });
  }
}

function countIn(): void {
  const l = live;
  if (!l) return;
  let n = COUNT_IN;
  set({ phase: "countIn", count: n });
  const tick = window.setInterval(() => {
    n -= 1;
    if (n > 0) { set({ count: n }); return; }
    clearInterval(tick);
    start();
  }, 1000);
  l.timers.push(tick);
}

function start(): void {
  const l = live;
  if (!l) return;
  l.at = host?.playheadTicks() ?? 0;
  const projectId = host?.projectId?.();
  if (l.pending && projectId) void writePendingMeta(l.pending, { projectId, at: l.at, sampleRate: l.ctx.sampleRate });
  setMonitorGain(state.monitor === "duck" ? DUCK_GAIN : 0);
  l.node.port.postMessage({ cmd: "start" });
  l.startedAt = performance.now();
  if (host && !host.isPlaying()) { host.togglePlay(); l.played = true; }
  set({ phase: "recording", count: 0, elapsedMs: 0 });
  l.timers.push(window.setInterval(() => set({ elapsedMs: performance.now() - l.startedAt }), 200));
}

async function stop(): Promise<void> {
  const l = live;
  if (!l || state.phase !== "recording") return;
  const wallMs = performance.now() - l.startedAt;
  set({ phase: "saving", elapsedMs: wallMs });
  if (host?.isPlaying()) host.togglePlay();
  setMonitorGain(1);
  const done = new Promise<{ wav: ArrayBuffer; frames: number }>((resolve) => { l.worker.onmessage = (e: MessageEvent<{ wav: ArrayBuffer; frames: number }>) => resolve(e.data); });
  l.node.port.postMessage({ cmd: "stop" });
  const { wav, frames } = await done;
  const rate = l.ctx.sampleRate;
  const at = l.at;
  release();
  const seconds = frames / rate;
  if (seconds < MIN_TAKE_SECONDS) { if (l.pending) void dropPending(l.pending); set({ phase: "idle", problem: "short" }); return; }
  const name = takeName(host?.mediaNames() ?? []);
  try {
    await host?.land(new File([wav], name, { type: "audio/wav" }), at);
    if (l.pending) void dropPending(l.pending); // landed: the safety net is not needed (a take that could not land stays for the next open)
    set({ phase: "idle", last: { name, wallMs, seconds, at } });
  } catch {
    set({ phase: "idle", problem: "save" });
  }
}

/** Cancel the count-in or the permission step (nothing is recorded). */
export function cancelRecording(): void {
  if (state.phase === "recording" || state.phase === "saving") return;
  if (live?.pending) void dropPending(live.pending);
  release();
  set({ phase: "idle", count: 0 });
}

/** The Record button, the strip's Record, the shortcut: start (explaining the permission first when the browser will ask), or stop a take. */
export async function pressRecord(): Promise<void> {
  switch (state.phase) {
    case "recording": return stop();
    case "countIn": case "opening": cancelRecording(); return;
    case "saving": case "explain": return;
    default: {
      const ctx = makeContext(); // now, while the press is still a user gesture
      if (await micAllowed()) return open(ctx);
      void ctx?.close().catch(() => undefined);
      set({ phase: "explain", problem: undefined });
    }
  }
}

/** "Continue" on the explanation: ask the browser for the microphone. */
export const allowMic = (): Promise<void> => (state.phase === "explain" ? open() : Promise.resolve());

export function setMonitor(m: Monitor): void {
  try { localStorage.setItem(MONITOR_KEY, m); } catch { /* not kept */ }
  set({ monitor: m });
}

export const stopRecording = (): Promise<void> => stop();

/**
 * M5 lane AM: leaving OverCut while recording (switching apps, a phone call, locking the phone, hiding the tab) ends the take and keeps it, like
 * pressing Stop: the video does not play on in the background, so the voice would no longer match it, and a phone may stop the page at any moment.
 * A count-in is cancelled. (A crash or a killed tab is covered by the safety net in `pending.ts`.)
 */
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "hidden") return;
    if (state.phase === "recording") void stop();
    else if (state.phase === "countIn" || state.phase === "opening") cancelRecording();
  });
}
