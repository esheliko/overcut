/** M3 T3-06 (EX-08): what the export's done card offers to get the file out in one tap, per platform. Pure detection plus the clipboard write; the
 *  browser objects are arguments so it is testable with a mocked navigator. Nothing is uploaded anywhere: Share and Copy hand the file to the OS. */
import { canShareFile } from "./deliver";

/** `ios`: iPhone / iPad (also iPadOS that says it is a Mac). `android`. `desktop-web`: any other browser. `tauri`: the desktop app. */
export type Platform = "ios" | "android" | "desktop-web" | "tauri";

export type PlatformNav = { userAgent?: string; platform?: string; maxTouchPoints?: number };

export function detectPlatform(nav: PlatformNav, desktopApp: boolean): Platform {
  if (desktopApp) return "tauri";
  const ua = nav.userAgent ?? "";
  if (/Android/i.test(ua)) return "android";
  if (/iPhone|iPad|iPod/.test(ua) || (nav.platform === "MacIntel" && (nav.maxTouchPoints ?? 0) > 1)) return "ios";
  return "desktop-web";
}

/** Types the clipboard takes as a file everywhere `ClipboardItem` exists (the Clipboard API requires PNG); others only where `ClipboardItem.supports` says so. */
const ALWAYS = new Set(["image/png"]);
/** Never offered, whatever `supports` says: a video, sound or ZIP pasted from the clipboard is not something apps take. */
const COPYABLE = /^image\//;

export type ClipboardEnv = {
  ClipboardItem?: { new (items: Record<string, Blob>): unknown; supports?(type: string): boolean };
  clipboard?: { write?(items: unknown[]): Promise<void> };
};

const baseType = (file: File) => file.type.split(";")[0]!.trim().toLowerCase();

/** True when Copy can put this file on the clipboard as itself (a PNG; a GIF / JPEG / WebP where the browser supports that type). Video: false. */
export function canCopyFile(file: File, env: ClipboardEnv): boolean {
  try {
    const type = baseType(file);
    if (!COPYABLE.test(type) || typeof env.ClipboardItem !== "function" || typeof env.clipboard?.write !== "function") return false;
    if (typeof env.ClipboardItem.supports === "function") return env.ClipboardItem.supports(type);
    return ALWAYS.has(type);
  } catch {
    return false;
  }
}

/** Writes the file to the clipboard as one `ClipboardItem` of its own type. Throws when the browser refuses (no focus, permission). */
export async function copyFile(file: File, env: ClipboardEnv): Promise<void> {
  const type = baseType(file);
  const blob = file.type === type ? file : new Blob([file], { type });
  await env.clipboard!.write!([new env.ClipboardItem!({ [type]: blob })]);
}

export type DoneAction = "save" | "reveal" | "share" | "copy";

export interface DoneEnv {
  platform: Platform;
  /** `navigator.canShare({ files })` accepted the file (web only). */
  share: boolean;
  copy: boolean;
  /** The desktop app has saved the file somewhere (so "Show in folder" has a place to show). */
  savedPath: boolean;
}

/** The done card's buttons, in order. Save is always there; a button the device cannot do is left out, never shown disabled. The desktop app has no
 *  OS share (no Tauri share plugin in the dependency tree): it gets Save and, once saved, Show in folder. M5 MB-06 (EX-08 on phones): on a phone, where
 *  the finished video goes next is almost always another app, so Share comes first (the main button) and Save second. */
export function doneActions(env: DoneEnv): DoneAction[] {
  const out: DoneAction[] = [];
  const phone = env.platform === "ios" || env.platform === "android";
  if (phone && env.share) out.push("share");
  out.push("save");
  if (env.platform === "tauri" && env.savedPath) out.push("reveal");
  if (!phone && env.platform !== "tauri" && env.share) out.push("share");
  if (env.copy) out.push("copy");
  return out;
}

/** How Save works here. `sheet`: iOS, where Photos is only reachable through the share sheet ("Save Video" / "Save Image", next to "Save to Files"), so
 *  Save opens it. `native`: the desktop app's Save dialog. `file`: the save picker or a download (Android: the Downloads folder, which the gallery shows). */
export function saveRoute(platform: Platform, share: boolean): "sheet" | "native" | "file" {
  if (platform === "tauri") return "native";
  if (platform === "ios" && share) return "sheet";
  return "file";
}

/** Everything the done card needs, from the real browser objects. */
export function detectDone(file: File, desktopApp: boolean, savedPath: boolean, win: { navigator: unknown; ClipboardItem?: ClipboardEnv["ClipboardItem"] } = window as never) {
  const nav = win.navigator as PlatformNav & { clipboard?: ClipboardEnv["clipboard"] };
  const platform = detectPlatform(nav, desktopApp);
  const share = platform !== "tauri" && canShareFile(file, nav as never);
  const copy = canCopyFile(file, { ClipboardItem: win.ClipboardItem, clipboard: nav.clipboard });
  return { platform, share, copy, actions: doneActions({ platform, share, copy, savedPath }), save: saveRoute(platform, share) };
}
