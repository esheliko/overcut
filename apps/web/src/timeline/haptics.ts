/**
 * Confirmation haptics (M2 UX r12): one short tick, only for the moments a touch user cannot see through their finger: a snap engaging under a drag,
 * a long-press pick-up, a split. Touch devices only; never per tap or per frame.
 * - Android browsers and the Android app: `navigator.vibrate(10)` (in the app the manifest declares `VIBRATE`, M5P-12).
 * - iPhone and iPad (Safari has no `navigator.vibrate`): iOS 18+ plays its own selection tick when a switch-style checkbox (`<input type=checkbox switch>`)
 *   is toggled, so a hidden one is toggled through its label (CapCut's snap ticks are what a person coming from it misses most). Older iOS: nothing.
 * `localStorage["overcut.haptics"] = "off"` silences it (there is no settings screen for it yet).
 */
const KEY = "overcut.haptics";
let iosSwitch: HTMLLabelElement | null = null;

/** Whether this is iOS/iPadOS Safari or a WebView on it (iPadOS reports a Mac with touch). */
export function isIos(ua: string, maxTouch: number): boolean {
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && maxTouch > 1);
}

function iosTick(): void {
  if (!iosSwitch) {
    const label = document.createElement("label"), input = document.createElement("input");
    input.type = "checkbox"; input.setAttribute("switch", ""); input.tabIndex = -1;
    label.setAttribute("aria-hidden", "true"); label.dataset.haptic = "";
    label.style.display = "none";
    label.appendChild(input);
    document.head.appendChild(label); // outside the app's tree: no React handler or layout sees it
    iosSwitch = label;
  }
  iosSwitch.click();
}

export function haptic(): void {
  try {
    if (typeof navigator === "undefined") return;
    if (typeof matchMedia === "function" && !matchMedia("(pointer: coarse)").matches) return;
    if (localStorage.getItem(KEY) === "off") return;
    if (typeof navigator.vibrate === "function") { navigator.vibrate(10); return; }
    if (typeof document !== "undefined" && isIos(navigator.userAgent, navigator.maxTouchPoints ?? 0)) iosTick();
  } catch { /* no haptics */ }
}
