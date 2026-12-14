/**
 * M5 lane AN: F6 / Shift+F6 move keyboard focus to the next / previous region of the editor (top bar, media, preview, timeline, details),
 * as in browsers and desktop apps, so a keyboard user does not Tab through a whole panel to reach the next one. Hidden regions (a phone's
 * closed sheet, a folded panel) are skipped; the order wraps. Focus lands on the region's first control (the timeline's canvas).
 */
import { announce } from "./announcer";

export const REGIONS = [".topbar", '[data-testid="panel-tool"]', '[data-testid="panel-preview"]', '[data-testid="panel-timeline"]', '[data-testid="panel-inspector"]'] as const;
const FOCUSABLE = 'canvas[tabindex], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"], a[href]';

const shown = (e: Element): boolean => {
  const r = e.getBoundingClientRect();
  if (r.width < 1 || r.height < 1) return false;
  const s = getComputedStyle(e);
  return s.visibility !== "hidden" && s.display !== "none" && !e.closest("[inert], [aria-hidden='true']");
};

/** The region elements that are on screen now, in F6 order. */
export function liveRegions(doc: Document = document): HTMLElement[] {
  return REGIONS.map((s) => doc.querySelector<HTMLElement>(s)).filter((e): e is HTMLElement => !!e && shown(e));
}

/** Index of the next region from `from` (-1: focus is in none of them) going `back` or forward, wrapping. */
export function nextRegion(from: number, count: number, back: boolean): number {
  if (count === 0) return -1;
  if (from < 0) return back ? count - 1 : 0;
  return (from + (back ? count - 1 : 1)) % count;
}

export function jumpRegion(back = false): void {
  if (document.querySelector("dialog[open], [role='dialog'][aria-modal='true']")) return; // a dialog keeps focus until it closes
  const regions = liveRegions();
  const at = regions.findIndex((r) => r.contains(document.activeElement));
  const i = nextRegion(at, regions.length, back);
  const region = regions[i];
  if (!region) return;
  const target = [...region.querySelectorAll<HTMLElement>(FOCUSABLE)].find(shown);
  if (target) target.focus({ preventScroll: false });
  else { if (!region.hasAttribute("tabindex")) region.tabIndex = -1; region.focus(); }
  const name = region.getAttribute("aria-label") ?? region.querySelector("h1, h2")?.textContent ?? "";
  if (name) announce(name);
}
