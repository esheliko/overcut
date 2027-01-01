/**
 * "A new version is waiting" (M5 MB-05 / XT-07): a tiny external store plus the service worker wiring. `sw.js` no longer skips waiting by
 * itself, so a new build installs, then waits until the person taps Reload (`apply.ts`). The check is the browser's own: a request for
 * `/sw.js` on our own origin when the app opens (and again when the tab comes back after an hour); nothing leaves the origin.
 */
const subs = new Set<() => void>();
let ready: ServiceWorker | null = null;
let registration: Pick<ServiceWorkerRegistration, "update" | "installing" | "waiting"> | null = null;

/**
 * What the bottom line offers. `reload`: a new version is staged (a waiting service worker on the web, a downloaded copy in the Android
 * app); `activate` hands over to it before the page reloads. `install` (Android app only, `app.ts`): the new version needs a newer
 * Android part; `phase` says whether it is waiting for a tap, downloading, or waiting for the person to allow installs.
 */
export type Pending =
  | { kind: "reload"; activate: () => Promise<void> }
  | { kind: "install"; phase: "ready" | "downloading" | "allow" | "failed"; progress: number; install: () => void }
  | null;

let pending: Pending = null;

export const updateStore = {
  subscribe(l: () => void) { subs.add(l); return () => void subs.delete(l); },
  waiting: (): ServiceWorker | null => ready,
  pending: (): Pending => pending,
};

export function setPending(p: Pending): void {
  if (pending === p) return;
  pending = p;
  subs.forEach((l) => l());
}

function setWaiting(w: ServiceWorker | null): void {
  if (ready === w) return;
  ready = w;
  setPending(w ? { kind: "reload", activate: () => activateWaiting() } : null);
}

/** Test hook and unit seam: mark an update as waiting. */
export const markUpdateWaiting = setWaiting;

const RECHECK_MS = 60 * 60 * 1000;

/** Call once with the registration. A worker that installs while another controls the page is an update; the first install is not. */
export function watchRegistration(reg: ServiceWorkerRegistration, sw: Pick<ServiceWorkerContainer, "controller">, doc: Document = document): void {
  registration = reg;
  const consider = (w: ServiceWorker | null) => { if (w && sw.controller) setWaiting(w); };
  consider(reg.waiting);
  reg.addEventListener("updatefound", () => {
    const w = reg.installing;
    w?.addEventListener("statechange", () => { if (w.state === "installed") consider(w); });
  });
  let last = Date.now();
  doc.addEventListener("visibilitychange", () => {
    if (doc.visibilityState !== "visible" || Date.now() - last < RECHECK_MS) return;
    last = Date.now();
    void reg.update().catch(() => undefined);
  });
}

type Reg = Pick<ServiceWorkerRegistration, "update" | "installing" | "waiting">;
const within = <T>(p: Promise<T>, ms: number) => Promise.race([p.then(() => undefined, () => undefined), new Promise<void>((r) => setTimeout(r, ms))]);
/** Resolves once `w` is done installing (installed, or gone because a newer one replaced it or it failed), or after `ms`. */
const installed = (w: ServiceWorker, ms: number) => within(new Promise<void>((resolve) => {
  const done = () => { if (w.state !== "installing") resolve(); };
  w.addEventListener("statechange", done);
  done();
}), ms);

/**
 * The newest build, at the moment of the tap. A version can wait here for hours (it installed when the tab came back) while newer ones are
 * published: activating that one would reload into an old build and show the line again at once (seen in the usage log, 2026-12-31: Reload
 * tapped twice in 5 s). So check the server first, and wait for a newer build to finish installing (bounded: a slow network still reloads).
 */
export async function newestWaiting(reg: Reg | null = registration, checkMs = 5000, installMs = 15000): Promise<ServiceWorker | null> {
  if (reg) {
    await within(reg.update(), checkMs);
    const w = reg.installing;
    if (w) await installed(w, installMs);
  }
  return reg?.waiting ?? ready;
}

/** Tells the newest waiting worker to take over; resolves when it controls the page (`controllerchange`). */
export async function activateWaiting(sw: ServiceWorkerContainer = navigator.serviceWorker, reg: Reg | null = registration): Promise<void> {
  if (!ready) throw new Error("no update waiting");
  const w = await newestWaiting(reg);
  if (!w) throw new Error("no update waiting");
  return new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("the update did not start")), 8000);
    sw.addEventListener("controllerchange", () => { clearTimeout(t); resolve(); }, { once: true });
    w.postMessage({ type: "SKIP_WAITING" });
  });
}
