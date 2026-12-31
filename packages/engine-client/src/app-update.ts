/**
 * Self-update of the Android app (docs/features/updates.md). The Kotlin side (`gen/android/.../OverCutUpdates.kt`, `window.OverCutUpdates`)
 * downloads a newer web build from the live site, checks its signature and hashes, and stages it; the shell (`src-tauri/src/ota.rs`)
 * serves it at the next page load. This module is the page's only door to it. Null outside the Android app or with an APK that has no
 * such bridge, so the browser, the PWA, iPhone and desktop keep the service-worker path in `apps/web/src/update`.
 */
import { detectShell, type ShellGlobals } from "./platform";

/** What `OverCutUpdates.kt` exposes (numbers cross `addJavascriptInterface` as doubles). Keep in step with it. */
export interface UpdateBridge {
  /** JSON {@link UpdateState}. */
  updateState(): string;
  updateCheck(running: number): void;
  /** True when a staged copy exists; the next page load then uses it. */
  updateApply(): boolean;
  updateGood(running: number): void;
  updateInstall(): void;
}

export type UpdatePhase = "idle" | "checking" | "downloading" | "ready" | "install" | "downloading-apk" | "allow" | "error";

export interface UpdateState {
  /** The Android part's bridge level. */
  shell: number;
  phase: UpdatePhase;
  /** 0..1 while downloading. */
  progress: number;
  /** The staged build, when `phase` is `ready`. */
  ready: number;
  error: string;
}

export interface AppUpdater {
  state(): UpdateState;
  /** Looks for a newer build than `running`; the result arrives through `onChange`. */
  check(running: number): void;
  /** Arms the switch to the staged copy; the caller reloads the page. False when nothing is staged. */
  apply(): boolean;
  /** The editor of build `running` has loaded: keep this copy. */
  markGood(running: number): void;
  /** Downloads the new Android part and opens Android's installer (or its "allow installs" page the first time). */
  install(): void;
  onChange(cb: () => void): () => void;
}

export interface UpdateGlobals extends ShellGlobals {
  OverCutUpdates?: Partial<UpdateBridge>;
  addEventListener?(type: string, cb: () => void): void;
  removeEventListener?(type: string, cb: () => void): void;
}

/** Dispatched on `window` by the Kotlin side whenever the state changes. */
export const UPDATE_EVENT = "overcut-update";

const METHODS: (keyof UpdateBridge)[] = ["updateState", "updateCheck", "updateApply", "updateGood", "updateInstall"];
const IDLE: UpdateState = { shell: 0, phase: "idle", progress: 0, ready: 0, error: "" };
const PHASES = new Set<UpdatePhase>(["idle", "checking", "downloading", "ready", "install", "downloading-apk", "allow", "error"]);

export function parseState(text: string): UpdateState {
  try {
    const v = JSON.parse(text) as Partial<UpdateState>;
    const phase = PHASES.has(v.phase as UpdatePhase) ? (v.phase as UpdatePhase) : "idle";
    const num = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? n : 0);
    return { shell: num(v.shell), phase, progress: Math.min(1, Math.max(0, num(v.progress))), ready: num(v.ready), error: typeof v.error === "string" ? v.error : "" };
  } catch {
    return IDLE;
  }
}

/** The updater, or null when this page is not the Android app or its APK has no update bridge. The shell flag may land a moment after the
 * page starts (docs/features/mobile-apps.md), so an Android user agent with the bridge counts too. */
export function appUpdater(g: UpdateGlobals | undefined = typeof window === "undefined" ? undefined : (window as unknown as UpdateGlobals)): AppUpdater | null {
  if (!g) return null;
  const bridge = g.OverCutUpdates;
  if (!bridge || !METHODS.every((m) => typeof bridge[m] === "function")) return null;
  const shell = detectShell(g);
  if (shell.kind !== "mobile" || (shell.os !== null && shell.os !== "android")) return null;
  const b = bridge as UpdateBridge;
  return {
    state: () => parseState(b.updateState()),
    check: (running) => b.updateCheck(running),
    apply: () => b.updateApply() === true,
    markGood: (running) => b.updateGood(running),
    install: () => b.updateInstall(),
    onChange(cb) {
      g.addEventListener?.(UPDATE_EVENT, cb);
      return () => g.removeEventListener?.(UPDATE_EVENT, cb);
    },
  };
}
