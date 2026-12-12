/**
 * EP-10: a number field selects its whole text when it gets focus (click, tap or Tab), so typing replaces the value instead of appending to it
 * ("20" over 100 gave 10020 / 200 %). One window-level listener covers every numeric field in the panels (inspector, text, shapes, mixer, ramp,
 * canvas size) without each one remembering to ask. A field opts out with `data-keep-caret`.
 */

/** Which fields count as numeric: `type=number`, or a text field that asks for a numeric on-screen keyboard. */
export function isNumericField(el: unknown): el is HTMLInputElement {
  if (typeof HTMLInputElement === "undefined" || !(el instanceof HTMLInputElement)) return false;
  if (el.disabled || el.readOnly || el.dataset.keepCaret !== undefined) return false;
  return el.type === "number" || ((el.type === "text" || el.type === "") && (el.inputMode === "decimal" || el.inputMode === "numeric"));
}

let installed = false;
/** Install once. A mouse or finger releasing on the field right after it took focus would drop the caret in and undo the selection: that one release is cancelled. A second select a frame later covers iOS, which places its own caret after focus; it is skipped once anything was typed. */
export function installSelectOnFocus(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  let fresh: HTMLInputElement | null = null;
  window.addEventListener("focusin", (e) => {
    const el = e.target;
    if (!isNumericField(el)) return;
    fresh = el;
    el.select();
    setTimeout(() => { if (fresh === el) fresh = null; }, 400);
    requestAnimationFrame(() => { if (document.activeElement === el && fresh === el) el.select(); }); // iOS applies its own caret after focus
  }, true);
  window.addEventListener("input", (e) => { if (e.target === fresh) fresh = null; }, true); // typing has begun: never select again under the person's fingers
  window.addEventListener("mouseup", (e) => { if (fresh && e.target === fresh) { e.preventDefault(); fresh = null; } }, true);
}
