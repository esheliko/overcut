/**
 * The Android app's self-update, page side (docs/features/updates.md). The Kotlin side downloads and checks; this file decides when to
 * look (at start and when the app comes back after an hour, at most every 6 hours, only while "Update automatically" is on), tells the
 * shell once the editor has loaded (so a broken update falls back), and turns the state into the bottom line (`UpdateNotice`).
 */
import type { AppUpdater, UpdateState } from "@app/engine-client";
import { recordNetworkEvent } from "../privacy/networkLog";
import { setPending, type Pending } from "./state";

export const AUTO_KEY = "overcut.update.auto";
export const LAST_KEY = "overcut.update.last";
export const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
const RECHECK_MS = 60 * 60 * 1000;
/** Mirrors config/app-update.json `base` (the Kotlin side reads it from `OverCutUpdates.BASE`); only used to name the request in the network log. */
export const UPDATE_HOST = "https://overcut-brown.vercel.app/app-update/files.json";

type Store = Pick<Storage, "getItem" | "setItem">;
const local = (): Store | null => { try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; } };

/** On unless the person turned it off (Privacy > Updates). */
export const autoUpdate = (store: Store | null = local()): boolean => { try { return store?.getItem(AUTO_KEY) !== "0"; } catch { return true; } };
export const setAutoUpdate = (on: boolean, store: Store | null = local()): void => { try { store?.setItem(AUTO_KEY, on ? "1" : "0"); } catch { /* private mode */ } };

/** The bottom line for an updater state. `installing` remembers that this run reached the install step, so a later error belongs to it. */
export function pendingFor(s: UpdateState, u: Pick<AppUpdater, "apply" | "install">, installing: boolean): Pending {
  switch (s.phase) {
    case "ready":
      return { kind: "reload", activate: async () => { if (!u.apply()) throw new Error("nothing staged"); } };
    case "install":
      return { kind: "install", phase: "ready", progress: 0, install: () => u.install() };
    case "downloading-apk":
      return { kind: "install", phase: "downloading", progress: s.progress, install: () => u.install() };
    case "allow":
      return { kind: "install", phase: "allow", progress: 0, install: () => u.install() };
    case "error":
      return installing ? { kind: "install", phase: "failed", progress: 0, install: () => u.install() } : null;
    default:
      return null;
  }
}

export interface AppUpdateDeps {
  store: Store | null;
  now(): number;
  doc: Pick<Document, "querySelector" | "addEventListener" | "visibilityState">;
  /** The build number of the copy this page runs (its own `/app-update/files.json`), or 0. */
  runningBuild(): Promise<number>;
  every(cb: () => void, ms: number): () => void;
}

const defaults = (): AppUpdateDeps => ({
  store: local(),
  now: () => Date.now(),
  doc: typeof document === "undefined" ? (undefined as unknown as Document) : document,
  runningBuild: async () => {
    try { const r = await fetch("/app-update/files.json", { cache: "no-store" }); return Number(((await r.json()) as { build?: unknown }).build) || 0; } catch { return 0; }
  },
  every: (cb, ms) => { const t = setInterval(cb, ms); return () => clearInterval(t); },
});

/** Wires the updater for this page. Returns a stop function (tests). */
export async function startAppUpdates(u: AppUpdater, over: Partial<AppUpdateDeps> = {}): Promise<() => void> {
  const d = { ...defaults(), ...over };
  const build = await d.runningBuild();
  let installing = false;
  const refresh = () => {
    const s = u.state();
    if (s.phase === "install" || s.phase === "downloading-apk" || s.phase === "allow") installing = true;
    if (s.phase === "idle" || s.phase === "ready") installing = false;
    setPending(pendingFor(s, u, installing));
  };
  const off = u.onChange(refresh);
  refresh();

  // The editor has loaded: this copy works, keep it (ota.rs gives up a copy that never gets here after two starts).
  let tries = 0;
  const stopGood = d.every(() => {
    if (d.doc.querySelector('[data-testid="engine"][data-state="ready"]')) { u.markGood(build); stopGood(); }
    else if (++tries > 180) stopGood();
  }, 1000);

  const maybeCheck = () => {
    if (!autoUpdate(d.store) || build === 0) return;
    const last = Number(d.store?.getItem(LAST_KEY) ?? 0) || 0;
    if (d.now() - last < CHECK_EVERY_MS) return;
    try { d.store?.setItem(LAST_KEY, String(d.now())); } catch { /* private mode */ }
    recordNetworkEvent({ url: UPDATE_HOST, initiator: "app-update" });
    u.check(build);
  };
  maybeCheck();
  let back = d.now();
  d.doc.addEventListener("visibilitychange", () => {
    if (d.doc.visibilityState !== "visible" || d.now() - back < RECHECK_MS) return;
    back = d.now();
    maybeCheck();
  });
  return () => { off(); stopGood(); };
}
