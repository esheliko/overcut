/**
 * Where a key is typing (M3 P-03): a text field, a text area, a select or editable content. Global shortcuts stay out of these. Inputs that take
 * no text (the colour well, a checkbox, a radio, a range, a button, a file picker) are not typing: before, Tab from a Details number field landed on
 * the text's colour well and Ctrl/Cmd+K (and every other global key) did nothing there.
 */
const NO_TEXT = new Set(["button", "checkbox", "color", "file", "image", "radio", "range", "reset", "submit"]);

export function isTyping(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return true;
  if (t instanceof HTMLInputElement) return !NO_TEXT.has(t.type);
  return !!t.closest("[contenteditable=true]");
}
