/**
 * "A new version is waiting" (M5 MB-05 / XT-07): a tiny external store plus the service worker wiring. `sw.js` no longer skips waiting by
 * itself, so a new build installs, then waits until the person taps Reload (`apply.ts`). The check is the browser's own: a request for
 * `/sw.js` on our own origin when the app opens (and again when the tab comes back after an hour); nothing leaves the origin.
 */
const subs = new Set<() => void>();
let ready: ServiceWorker | null = null;

export const updateStore = {
  subscribe(l: () => void) { subs.add(l); return () => void subs.delete(l); },
  waiting: (): ServiceWorker | null => ready,
};

function setWaiting(w: ServiceWorker | null): void {
  if (ready === w) return;
  ready = w;
  subs.forEach((l) => l());
}

/** Test hook and unit seam: mark an update as waiting. */
export const markUpdateWaiting = setWaiting;

const RECHECK_MS = 60 * 60 * 1000;

/** Call once with the registration. A worker that installs while another controls the page is an update; the first install is not. */
export function watchRegistration(reg: ServiceWorkerRegistration, sw: Pick<ServiceWorkerContainer, "controller">, doc: Document = document): void {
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

/** Tells the waiting worker to take over; resolves when it controls the page (`controllerchange`). */
export function activateWaiting(sw: ServiceWorkerContainer = navigator.serviceWorker): Promise<void> {
  const w = ready;
  if (!w) return Promise.reject(new Error("no update waiting"));
  return new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("the update did not start")), 8000);
    sw.addEventListener("controllerchange", () => { clearTimeout(t); resolve(); }, { once: true });
    w.postMessage({ type: "SKIP_WAITING" });
  });
}
