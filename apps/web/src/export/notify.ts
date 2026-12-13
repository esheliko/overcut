/**
 * "Tell me when an export finishes" (T1-06): a system notification through the browser's Notification API. Off by default, asked for only when the
 * person turns it on, shown only while the page is in the background, and entirely local (no push service, no network). Fails soft: a browser
 * without the API or a refused permission simply shows nothing.
 *
 * M5P-3: Chrome for Android (and a home-screen web app) refuses `new Notification()` ("Illegal constructor, use ServiceWorkerRegistration.showNotification"),
 * so the notice goes through the page's service worker registration when there is one, and through the constructor only where there is none (desktop
 * browsers without a worker, tests). The Android app's WebView has no Notification API at all: the opt-in stays hidden there (`canNotify` is false).
 */
const KEY = "overcut.export.notify";

type NotificationCtor = { permission: NotificationPermission; requestPermission(): Promise<NotificationPermission>; new (title: string, options?: NotificationOptions): unknown };
const api = (): NotificationCtor | null => (typeof window !== "undefined" && "Notification" in window ? (window as unknown as { Notification: NotificationCtor }).Notification : null);

/** True when this browser can show notifications at all (the opt-in is hidden otherwise). */
export const canNotify = (): boolean => api() !== null;

/** The person turned it on and the browser allows it. */
export function notifyOn(): boolean {
  try {
    return api()?.permission === "granted" && localStorage.getItem(KEY) === "1";
  } catch { return false; }
}

/** Turns the opt-in on (asks the browser for permission) or off. Resolves to the resulting state. */
export async function setNotify(on: boolean): Promise<boolean> {
  const N = api();
  try {
    if (!on || !N) { localStorage.removeItem(KEY); return false; }
    const p = N.permission === "granted" ? "granted" : await N.requestPermission();
    if (p !== "granted") { localStorage.removeItem(KEY); return false; }
    localStorage.setItem(KEY, "1");
    return true;
  } catch { return false; }
}

/** Texts are passed in by the caller (i18n lives in the UI); defaults keep this module usable from the hook. */
let texts = { done: "Export finished", failed: "Export failed" };
export const setNotifyTexts = (t: typeof texts): void => { texts = t; };

/** Called when a job ends: a notification only if opted in and the page is not in front (in front, the dialog already says it). */
export function finishedNotice(label: string | undefined, ok: boolean): void {
  try {
    if (!notifyOn() || document.visibilityState === "visible") return;
    void show(ok ? texts.done : texts.failed, { body: label ?? "", tag: "overcut-export" });
  } catch { /* no notification: the dialog still says it */ }
}

/** Service worker first (the only way on Chrome for Android and installed web apps), the constructor second. Never throws. */
export async function show(title: string, options: NotificationOptions): Promise<"worker" | "page" | "none"> {
  try {
    const reg = await navigator.serviceWorker?.getRegistration?.();
    if (reg && typeof reg.showNotification === "function") { await reg.showNotification(title, options); return "worker"; }
  } catch { /* fall through to the constructor */ }
  try {
    const N = api();
    if (N) { new N(title, options); return "page"; }
  } catch { /* no notification: the dialog still says it */ }
  return "none";
}
