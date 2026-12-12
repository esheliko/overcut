/**
 * Which shell the page runs in, and so which backend answers (ADR 0023 point 3: by capability, not by "is this Tauri").
 * - `browser`: the web app or PWA. Wasm engine, OPFS storage.
 * - `desktop`: the Tauri shell on Windows, macOS or Linux. Native engine commands, project folders on disk.
 * - `mobile`: the Tauri shell on Android or iOS. No engine commands: the wasm engine and OPFS, exactly as in the browser.
 * The shell injects `window.__OVERCUT_SHELL__ = {kind, os}` before the page loads (`apps/desktop/src-tauri/src/lib.rs`).
 * No imports with side effects: persist/ uses this too, so it must stay free of import cycles.
 */
import type { Capabilities } from "./capabilities";

export type ShellKind = "browser" | "desktop" | "mobile";

export interface ShellInfo {
  kind: ShellKind;
  /** Rust's name for the OS (`windows`, `macos`, `linux`, `android`, `ios`) in an app shell; null in a browser. */
  os: string | null;
}

/** The globals the detection reads (a `window`, or a fake one in tests). */
export interface ShellGlobals {
  __TAURI_INTERNALS__?: unknown;
  __OVERCUT_SHELL__?: { kind?: unknown; os?: unknown };
  navigator?: { userAgent?: string };
}

export function detectShell(g: ShellGlobals | undefined): ShellInfo {
  if (!g || !("__TAURI_INTERNALS__" in g)) return { kind: "browser", os: null };
  const injected = g.__OVERCUT_SHELL__;
  const os = typeof injected?.os === "string" ? injected.os : null;
  if (injected?.kind === "desktop" || injected?.kind === "mobile") return { kind: injected.kind, os };
  // A shell without the injected value (an older desktop build): a phone webview still must not get the desktop backend.
  const ua = g.navigator?.userAgent ?? "";
  if (/Android/i.test(ua)) return { kind: "mobile", os: "android" };
  if (/iPhone|iPad|iPod/.test(ua)) return { kind: "mobile", os: "ios" };
  return { kind: "desktop", os };
}

/** This page's shell. */
export const currentShell = (): ShellInfo => detectShell(typeof window === "undefined" ? undefined : (window as unknown as ShellGlobals));

/** The native engine commands answer only in the desktop shell; the browser and the phone apps use the wasm engine. */
export const hasNativeEngine = (info: ShellInfo = currentShell()): boolean => info.kind === "desktop";

/** Project folders on disk only in the desktop shell; the browser and the phone apps keep projects in OPFS (IndexedDB fallback). */
export const hasNativeStorage = (info: ShellInfo = currentShell()): boolean => info.kind === "desktop";

/**
 * The wasm engine stamps its capabilities `host: "web"`. In a phone app the page is still the web build, but /diagnostics should say
 * it runs as the app and on which OS (ADR 0023 point 4). Issues are left as the engine wrote them (a webview that is not cross-origin
 * isolated still loses multi-threading, so that note stays true).
 */
export function stampShell(caps: Capabilities, info: ShellInfo): Capabilities {
  if (info.kind === "browser") return caps;
  return { ...caps, host: "tauri", platform: { ...caps.platform, os: caps.platform.os ?? info.os } };
}
