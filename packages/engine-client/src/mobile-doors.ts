/**
 * The Android app's OS doors (M5 MB-04, ADR 0023 rule 2): share a finished file, save it to the gallery, and receive files other apps send
 * or open with OverCut. The WebView lacks `navigator.share({files})` and blob downloads, so the shell's Kotlin side
 * (`apps/desktop/src-tauri/gen/android/.../OverCutDoors.kt`) exposes a small bridge, `window.OverCutAndroid`. This module is the only
 * caller. Feature-detected at call time: in a browser, on iOS or on desktop `mobileDoors()` is null and the web paths run unchanged.
 * Files cross the bridge in base64 chunks (a video never sits in one string); nothing here touches the network.
 */
import { detectShell, type ShellGlobals } from "./platform";

/** What the Kotlin side exposes (all strings, because that is what `addJavascriptInterface` carries). Keep in step with `OverCutDoors.kt`. */
export interface AndroidBridge {
  beginWrite(name: string): string;
  writeChunk(id: string, base64: string): boolean;
  share(id: string, mime: string, title: string): boolean;
  /** `saved` (in the gallery / Downloads), `unsupported` (Android older than 10: caller falls back) or `error`. */
  saveToGallery(id: string, mime: string, name: string): string;
  discard(id: string): void;
  /** JSON: `[{id, name, type, size}]` of files other apps sent that are copied and ready. */
  incomingList(): string;
  readIncoming(id: string, offset: number, length: number): string;
  dropIncoming(id: string): void;
  /** FU-12 (optional: an older APK lacks it). Sets or clears the window's keep-screen-on flag. */
  keepAwake?(on: boolean): void;
  keepingAwake?(): boolean;
  /** M5 lane AI (optional: an older APK lacks them). `granted` or `denied`; the prompt's answer arrives as the `overcut-notify-permission` event. */
  notifyPermission?(): string;
  askNotifyPermission?(): void;
  notifyNow?(title: string, body: string): boolean;
}

export interface MobileDoors {
  /** Opens the system share sheet with the file (WhatsApp, Messages, Drive...). Resolves once the sheet is up. */
  share(file: File, title: string): Promise<void>;
  /** `gallery`: a video / image / audio file now in Movies, Pictures or Music / OverCut. `downloads`: anything else, in Downloads. `unsupported`: not possible here. */
  saveToGallery(file: File): Promise<"gallery" | "downloads" | "unsupported">;
  /** Files other apps sent to OverCut (share sheet, "Open with") since the last call; each is removed from the app's cache once read. */
  takeIncoming(): Promise<File[]>;
  /** Calls `cb` when a new file arrives while the app is running. Returns the unsubscribe function. */
  onIncoming(cb: () => void): () => void;
  /** Keeps the screen on while a long job runs (the WebView's web Wake Lock is not dependable). Returns false when the app has no such door. */
  keepAwake(on: boolean): boolean;
  /** "Tell me when it's done" in the app (the WebView has no Notification API): null when this APK has no such door. */
  notifications: { allowed(): boolean; ask(): Promise<boolean>; show(title: string, body: string): boolean } | null;
}

/** The page's globals this module reads (a `window`, or a fake one in tests). */
export interface DoorsGlobals extends ShellGlobals {
  OverCutAndroid?: Partial<AndroidBridge>;
  addEventListener?(type: string, cb: () => void): void;
  removeEventListener?(type: string, cb: () => void): void;
}

/** The event the Kotlin side dispatches on `window` when a received file is ready. */
export const INCOMING_EVENT = "overcut-incoming";
/** The event the Kotlin side dispatches on `window` once the person has answered the notification prompt. */
export const NOTIFY_PERMISSION_EVENT = "overcut-notify-permission";
/** Bytes per bridge call. */
export const CHUNK = 2 * 1024 * 1024;

const METHODS: (keyof AndroidBridge)[] = ["beginWrite", "writeChunk", "share", "saveToGallery", "discard", "incomingList", "readIncoming", "dropIncoming"];

/** True only in the Android app, and only when its Kotlin bridge is really there (an older APK without it keeps the web fallbacks). */
export function hasAndroidDoors(g: DoorsGlobals | undefined): boolean {
  if (!g) return false;
  const shell = detectShell(g);
  const bridge = g.OverCutAndroid;
  return shell.kind === "mobile" && shell.os === "android" && !!bridge && METHODS.every((m) => typeof bridge[m] === "function");
}

export async function toBase64(blob: Blob): Promise<string> {
  if (typeof FileReader !== "undefined") {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).slice(String(r.result).indexOf(",") + 1));
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromBase64(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

const baseType = (t: string) => t.split(";")[0]!.trim().toLowerCase();

/** Streams `file` to the native side; returns the write id. Throws (and discards) when a chunk is refused. */
async function upload(bridge: AndroidBridge, file: File, chunk: number): Promise<string> {
  const id = bridge.beginWrite(file.name);
  if (!id) throw new Error("the app could not start a file");
  try {
    for (let at = 0; at < file.size; at += chunk) {
      if (!bridge.writeChunk(id, await toBase64(file.slice(at, at + chunk)))) throw new Error("the app could not store the file");
    }
    return id;
  } catch (e) {
    bridge.discard(id);
    throw e;
  }
}

/** The doors, or null when this page is not the Android app (or its bridge is missing). `chunk` is a test seam. */
export function mobileDoors(g: DoorsGlobals | undefined = typeof window === "undefined" ? undefined : (window as unknown as DoorsGlobals), chunk = CHUNK): MobileDoors | null {
  if (!g || !hasAndroidDoors(g)) return null;
  const bridge = g.OverCutAndroid as AndroidBridge;
  return {
    async share(file, title) {
      const id = await upload(bridge, file, chunk);
      if (!bridge.share(id, baseType(file.type) || "application/octet-stream", title)) {
        bridge.discard(id);
        throw new Error("no app could take the file");
      }
    },
    async saveToGallery(file) {
      const id = await upload(bridge, file, chunk);
      const type = baseType(file.type) || "application/octet-stream";
      const r = bridge.saveToGallery(id, type, file.name);
      if (r === "saved") return /^(video|image|audio)\//.test(type) ? "gallery" : "downloads";
      bridge.discard(id);
      if (r === "unsupported") return "unsupported";
      throw new Error("the app could not save the file");
    },
    async takeIncoming() {
      const list = JSON.parse(bridge.incomingList() || "[]") as { id: string; name: string; type: string; size: number }[];
      const files: File[] = [];
      for (const item of list) {
        const parts: Uint8Array<ArrayBuffer>[] = [];
        for (let at = 0; at < item.size; at += chunk) parts.push(fromBase64(bridge.readIncoming(item.id, at, Math.min(chunk, item.size - at))));
        bridge.dropIncoming(item.id);
        files.push(new File(parts, item.name || "shared", { type: item.type || "" }));
      }
      return files;
    },
    keepAwake(on) {
      if (typeof bridge.keepAwake !== "function") return false;
      try { bridge.keepAwake(on); return true; } catch { return false; }
    },
    notifications: typeof bridge.notifyPermission === "function" && typeof bridge.askNotifyPermission === "function" && typeof bridge.notifyNow === "function" ? {
      allowed: () => { try { return bridge.notifyPermission!() === "granted"; } catch { return false; } },
      // Asked only from the person's tap. Resolves with the answer; a prompt that never comes back (the person left it) counts as a no after 60 s.
      ask: () => new Promise<boolean>((resolve) => {
        const done = () => { g.removeEventListener?.(NOTIFY_PERMISSION_EVENT, done); clearTimeout(timer); try { resolve(bridge.notifyPermission!() === "granted"); } catch { resolve(false); } };
        const timer = setTimeout(done, 60_000);
        g.addEventListener?.(NOTIFY_PERMISSION_EVENT, done);
        try {
          if (bridge.notifyPermission!() === "granted") done(); else bridge.askNotifyPermission!();
        } catch { done(); }
      }),
      show: (title, body) => { try { return bridge.notifyNow!(title, body); } catch { return false; } },
    } : null,
    onIncoming(cb) {
      g.addEventListener?.(INCOMING_EVENT, cb);
      return () => g.removeEventListener?.(INCOMING_EVENT, cb);
    },
  };
}
