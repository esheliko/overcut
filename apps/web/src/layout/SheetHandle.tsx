import { useEffect, useRef, type KeyboardEvent as RKeyboardEvent, type PointerEvent as RPointerEvent } from "react";
import { useI18n } from "../i18n";
import { LANE, RULER } from "../timeline/view";
import { DETENTS, detentHeights, fitHeights, mediaDetentHeights, phoneToolHeights, settle, stepDetent, type Detent, type SheetRoom } from "./sheet";

/** What "half" measured last (EP-12): the room under the player row, and how much the picture can give up for "full". Measured only at half, where the
 *  picture has its no-sheet size; the other detents reuse it. */
const halfSeen = { room: 0, give: 0, top: 0, keep: 0, picture: 0 };
/** A phone tool sheet's detents (EP-12): it lies over the tool strip, "half" reaches up to the ruler under the player row (the timeline toolbar
 *  steps aside at half and full, styles.css), keeping the ruler and one whole lane (the selected clip's, UX-19). Before anything was measured (or on a layout
 *  without a bottom strip) the older heights apply. */
function toolHeights(vh: number, detent: Detent): Record<Detent, number> {
  const strip = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--strip-h")) || 0;
  if (strip <= 0) return detentHeights(vh);
  if (detent === "half") {
    const bar = document.querySelector<HTMLElement>(".stage .player-bar")?.getBoundingClientRect();
    const pic = document.querySelector<HTMLElement>(".stage .canvas")?.getBoundingClientRect();
    // M5 B0-2: a sheet that grew past the old half takes from the picture, so only a picture at its full (sheet-closed) size is measured: the first
    // measure after the sheet opens, or one no smaller than that.
    if (bar && bar.height > 0 && pic && pic.height > 0 && pic.height >= halfSeen.picture - 1) {
      halfSeen.room = vh - bar.bottom; halfSeen.give = pic.height - Math.min(160, pic.height * 0.64);
      const ws = document.querySelector<HTMLElement>(".workspace")?.getBoundingClientRect();
      if (ws) {
        const hs = phoneToolHeights(vh, strip, halfSeen.room, halfSeen.give, RULER + LANE + 1);
        halfSeen.top = ws.top; halfSeen.picture = pic.height; halfSeen.keep = vh - hs.half - ws.top - pic.height;
      }
    }
  }
  return phoneToolHeights(vh, strip, halfSeen.room, halfSeen.give, RULER + LANE + 1);
}
/** What fitHeights needs (once measured). */
const roomSeen = (vh: number): SheetRoom | undefined => (halfSeen.picture > 0 ? { vh, top: halfSeen.top, keep: halfSeen.keep, picture: halfSeen.picture } : undefined);

/**
 * M5 B0-2: the open sheet's height with nothing scrolled away. The sheet is laid out once at its content's height (no paint happens in between) and put
 * back; its transition is off for that instant so nothing animates. `keepScroll`: put back any scroll inside it (false the first time for a tool: it
 * opens at its top). Fails soft: 0 (not measured) keeps the detents as they are.
 */
export function naturalHeight(el: HTMLElement, keepScroll = true): number {
  try {
    // Laying the sheet out at full height clamps every scroll inside it to 0: keep where each was (typing in a search must not jump the list).
    const kept: [Element, number][] = [];
    if (keepScroll) for (const x of el.querySelectorAll("*")) if (x.scrollTop > 0) kept.push([x, x.scrollTop]);
    const s = el.style;
    s.setProperty("transition", "none", "important");
    s.setProperty("height", "auto", "important");
    s.setProperty("max-block-size", "none", "important");
    const h = el.getBoundingClientRect().height;
    s.removeProperty("height");
    s.removeProperty("max-block-size");
    void el.offsetHeight; // settle at the detent's height before the transition comes back, so the restore does not animate
    s.removeProperty("transition");
    for (const [x, top] of kept) x.scrollTop = top;
    return h;
  } catch { return 0; }
}

/**
 * The grab handle of the phone tool sheet: drag it to any height (the sheet follows the finger), let go and it snaps to the detent the motion was
 * heading for (small / half / full; flick down from small to close). Keyboard: up / down arrows change the detent, Escape closes. The parent
 * `.library` carries the height in `--sheet-h` and the detent in `data-detent` (styles.css); the transition is off while dragging.
 */
export function SheetHandle({ detent, onDetent, onClose, media = false, tool = "" }: { detent: Detent; onDetent(d: Detent): void; onClose(): void; /** The Media sheet: its peek ends under the timeline ruler (sheet.ts). */ media?: boolean; /** Which tool the sheet holds: a new tool is measured afresh (B0-2). */ tool?: string }) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  /** B0-2: the tallest natural height seen while this tool is open. It only grows while the tool stays open, so flipping between a short and a long
   *  tab does not make the picture and the timeline bounce; a new tool starts again. */
  const fit = useRef({ tool, h: 0 });
  useEffect(() => () => { halfSeen.picture = 0; }, []); // the next sheet measures the picture afresh (the grab bar may have resized it)
  if (fit.current.tool !== tool) fit.current = { tool, h: 0 };
  const drag = useRef<{ id: number; y: number; h: number; samples: { y: number; t: number }[]; moved: boolean } | null>(null);
  const sheet = () => ref.current?.parentElement ?? null;
  const heights = () => {
    if (!media) return fitHeights(toolHeights(window.innerHeight, detent), fit.current.h, roomSeen(window.innerHeight));
    // The Media sheet does not reflow the shell, so the ruler stays where it is: the room under it is measured, not assumed.
    const ruler = document.querySelector<HTMLElement>('[data-testid="timeline-canvas"]')?.getBoundingClientRect();
    const el = ref.current?.parentElement;
    const bottom = el ? window.innerHeight - parseFloat(getComputedStyle(el).bottom) : NaN; // the computed edge, not the box: the sheet slides in with a transform
    const room = ruler && ruler.height > 0 && Number.isFinite(bottom) ? bottom - (ruler.top + RULER) : undefined;
    return mediaDetentHeights(window.innerHeight, room);
  };

  // The detent sets the height (a pixel value, so the drag can start from it and CSS can transition between detents).
  useEffect(() => {
    // The workspace (the sheet's parent) gets the same height, so the picture and the timeline reflow into what is left above the sheet (it follows the detent, not every drag frame).
    const set = () => {
      const px = `${heights()[detent]}px`; const el = sheet();
      if (!el) return;
      el.style.setProperty("--sheet-h", px); el.parentElement?.style.setProperty("--sheet-h", px);
      // M5 B0-2: what stays between the picture and the sheet (player row, ruler, one lane): a taller sheet takes it from the picture (styles.css).
      if (!media && halfSeen.picture > 0) el.parentElement?.style.setProperty("--sheet-keep", `${Math.max(0, Math.round(halfSeen.keep))}px`);
    };
    set();
    // EP-12: a tool sheet's half is measured from the player row, which settles in the frame after the sheet opens; measure again then.
    // The picture may still be easing back from "full", so measure once more when that transition is over.
    const again = media ? 0 : requestAnimationFrame(() => { if (!sheet()?.dataset.dragging) set(); });
    const settled = media ? 0 : window.setTimeout(() => { if (!sheet()?.dataset.dragging) set(); }, 360);
    window.addEventListener("resize", set);
    // The Media sheet's peek follows the ruler: an import that resizes the picture moves the timeline, so its canvas is watched too (its height changes with it).
    const cv = media && typeof ResizeObserver !== "undefined" ? document.querySelector<HTMLElement>('[data-testid="timeline-canvas"]') : null;
    const ro = cv ? new ResizeObserver(() => { if (!sheet()?.dataset.dragging) set(); }) : null;
    if (cv) ro?.observe(cv);
    // B0-2: a tool sheet follows its content. Measured when it opens and whenever its content changes (a tab, a section opening, a list filling in);
    // only while the handle is shown (the landscape drawer has none), never during a drag, and not while a finger or button is down in the sheet (a
    // keyframe or slider drag re-renders the content: a sheet growing under it would move what is being dragged); it catches up on release.
    let raf = 0, pressed = false;
    const measure = () => {
      raf = 0;
      const el = sheet();
      if (!el || pressed || el.dataset.dragging || !ref.current || ref.current.offsetParent === null) return;
      const h = naturalHeight(el, fit.current.h > 0);
      if (h > fit.current.h + 1) { fit.current.h = h; set(); }
    };
    const queue = () => { if (!raf) raf = requestAnimationFrame(measure); };
    const mo = !media && typeof MutationObserver === "function" ? new MutationObserver(queue) : null;
    const body = sheet();
    if (mo && body) { mo.observe(body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-open", "aria-expanded", "aria-selected", "hidden", "data-on"] }); queue(); }
    const down = () => { pressed = true; }, up = () => { if (pressed) { pressed = false; queue(); } };
    if (mo && body) { body.addEventListener("pointerdown", down, true); window.addEventListener("pointerup", up, true); window.addEventListener("pointercancel", up, true); }
    return () => { cancelAnimationFrame(again); cancelAnimationFrame(raf); mo?.disconnect(); body?.removeEventListener("pointerdown", down, true); window.removeEventListener("pointerup", up, true); window.removeEventListener("pointercancel", up, true); window.clearTimeout(settled); ro?.disconnect(); const el = sheet(); window.removeEventListener("resize", set); el?.style.removeProperty("--sheet-h"); el?.parentElement?.style.removeProperty("--sheet-h"); el?.parentElement?.style.removeProperty("--sheet-keep"); };
  }, [detent, media, tool]);
  // Escape closes the sheet from anywhere (a dialog or menu that is open handles its own Escape first: it stops the event).
  useEffect(() => {
    const on = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector("dialog[open]")) onClose(); };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [onClose]);

  const down = (e: RPointerEvent<HTMLDivElement>) => {
    const el = sheet();
    if (!el) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, y: e.clientY, h: el.getBoundingClientRect().height, samples: [{ y: e.clientY, t: e.timeStamp }], moved: false };
  };
  const move = (e: RPointerEvent<HTMLDivElement>) => {
    const d = drag.current, el = sheet();
    if (!d || !el || d.id !== e.pointerId) return;
    if (Math.abs(e.clientY - d.y) > 3) { d.moved = true; el.dataset.dragging = "true"; }
    const hs = heights();
    el.style.setProperty("--sheet-h", `${Math.min(hs.full, Math.max(hs.peek * 0.6, d.h - (e.clientY - d.y)))}px`);
    d.samples.push({ y: e.clientY, t: e.timeStamp });
    if (d.samples.length > 6) d.samples.shift();
  };
  const up = (e: RPointerEvent<HTMLDivElement>) => {
    const d = drag.current, el = sheet();
    if (!d || !el || d.id !== e.pointerId) return;
    drag.current = null;
    delete el.dataset.dragging;
    if (!d.moved) { onDetent(detent === "full" ? "half" : DETENTS[DETENTS.indexOf(detent) + 1] ?? "half"); return; } // a tap steps up (full goes back to half)
    const first = d.samples[0]!;
    const dt = Math.max(1, e.timeStamp - first.t);
    const v = (e.clientY - first.y) / dt;
    const h = el.getBoundingClientRect().height;
    const to = settle(h, v, heights());
    if (to === "close") onClose();
    else { el.style.setProperty("--sheet-h", `${heights()[to]}px`); el.parentElement?.style.setProperty("--sheet-h", `${heights()[to]}px`); onDetent(to); }
  };
  const key = (e: RKeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      const to = stepDetent(detent, e.key === "ArrowUp" ? 1 : -1);
      if (to) onDetent(to); else if (e.key === "ArrowDown") onClose();
    }
  };
  return (
    <div ref={ref} className="sheet-handle" role="slider" tabIndex={0} aria-label={t("sheet.handle")} aria-orientation="vertical"
      aria-valuemin={0} aria-valuemax={DETENTS.length - 1} aria-valuenow={DETENTS.indexOf(detent)} aria-valuetext={t(`sheet.detent.${detent}`)}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onKeyDown={key} data-testid="sheet-handle">
      <span aria-hidden="true" />
    </div>
  );
}
