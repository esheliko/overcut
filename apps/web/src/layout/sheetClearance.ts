/**
 * W3-6: the phone Media sheet sits above the bottom tab bar at a fixed offset (68 px plus the safe area, styles.css). When the bar is taller than
 * that (larger text settings, a wrapped label) or the browser's own bottom bar covers part of the page, the end of the sheet's scroll area slid
 * under it: a refusal card's last line and its "Details" could not be reached. This measures how much of the open sheet is covered (by the tab
 * bar or by the visual viewport's bottom edge) and publishes it as `--sheet-clear` on the sheet, which pads its scroll area (media.css).
 * Measuring the real geometry makes it safe-area and font-size aware without duplicating the bar's size in CSS. Fails soft: nothing set.
 */
import { useEffect } from "react";

/** Pixels of `sheet` hidden at its bottom by `bar` (when it overlaps horizontally) or by the visible viewport's bottom edge. */
export function coveredBottom(sheet: { top: number; bottom: number; left: number; right: number }, bar: { top: number; left: number; right: number } | null, viewportBottom: number): number {
  let cover = 0;
  if (bar && bar.left < sheet.right && bar.right > sheet.left && bar.top < sheet.bottom) cover = sheet.bottom - Math.max(bar.top, sheet.top);
  if (viewportBottom < sheet.bottom) cover = Math.max(cover, sheet.bottom - Math.max(viewportBottom, sheet.top));
  return Math.max(0, Math.round(cover));
}

/** Keeps `--sheet-clear` on the open phone sheet that contains `el` up to date (pass the element from a callback ref: it may mount later). */
export function useSheetClearance(el: HTMLElement | null): void {
  useEffect(() => {
    const sheet = el?.closest<HTMLElement>(".library");
    if (!el || !sheet || typeof window === "undefined") return;
    let raf = 0;
    const update = () => {
      raf = 0;
      try {
        if (sheet.dataset.open !== "true" || getComputedStyle(sheet).position !== "fixed") { sheet.style.removeProperty("--sheet-clear"); return; }
        const bar = document.querySelector<HTMLElement>("nav.tools, .tools");
        const vv = window.visualViewport;
        const px = coveredBottom(sheet.getBoundingClientRect(), bar && bar.offsetParent !== null ? bar.getBoundingClientRect() : null, vv ? vv.offsetTop + vv.height : window.innerHeight);
        if (px > 0) sheet.style.setProperty("--sheet-clear", `${px}px`);
        else sheet.style.removeProperty("--sheet-clear");
      } catch { /* decorative: never take the bin down */ }
    };
    const queue = () => { if (!raf) raf = requestAnimationFrame(update); };
    update();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(queue) : undefined;
    ro?.observe(sheet);
    const bar = document.querySelector<HTMLElement>("nav.tools, .tools");
    if (bar) ro?.observe(bar);
    const mo = typeof MutationObserver === "function" ? new MutationObserver(queue) : undefined;
    mo?.observe(sheet, { attributes: true, attributeFilter: ["data-open", "data-detent"] });
    window.addEventListener("resize", queue);
    window.visualViewport?.addEventListener("resize", queue);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      ro?.disconnect();
      mo?.disconnect();
      window.removeEventListener("resize", queue);
      window.visualViewport?.removeEventListener("resize", queue);
      sheet.style.removeProperty("--sheet-clear");
    };
  }, [el]);
}
