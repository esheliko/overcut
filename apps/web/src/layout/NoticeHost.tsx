/**
 * The one notice on screen (M2.1-UX-30, UX r17 L5a). It draws the head of the queue (`notices.ts`) and, in the editor, puts it in a free slot:
 * on the timeline's toolbar row where no toolbar control is, else in the timeline's empty space under the last lane, else in the gap between the
 * player bar and the timeline. Never on the ruler, the player bar (transport) or a lane, never on a control. With nothing free (or a phone sheet
 * over the timeline) it goes on the picture's foot (editing polish audit 2: CapCut's place, where nobody is touching; touches pass through it).
 * On a touch layout (phone, tablet) the notice row at the timeline's foot comes first (M2.1-UX-38, `rowSlot`).
 * Fails soft: no measurement, the CSS default place.
 */
import { useCallback, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { RULER, compactFor, lanesSpan } from "../timeline/view";
import { useProjectStore } from "../store/projectStore";
import { findSlot, meets, notices, type Rect } from "./notices";

const WAIT_MS = 1500;
/** The compact notice's widths, tried in turn when the full notice finds no free slot (0: as wide as its one line). */
const COMPACT_WIDTHS = [0, 320, 260] as const;
const CONTROLS = "button, input, select, textarea, a[href], [role=slider], [role=tab], .tl-sel, .chip";
const rect = (r: DOMRect): Rect => ({ x: r.left, y: r.top, w: r.width, h: r.height });
const shown = (el: Element | null): Rect | null => {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? rect(r) : null;
};

/** A phone sheet over the timeline (offsetTop: its place without the slide-in transform), or null. */
const sheetTopOf = (ws: HTMLElement): number | null => {
  const sheetEl = ws.dataset.sheet === undefined ? ws.querySelector<HTMLElement>('.library[data-open="true"][data-detent]') : null;
  return sheetEl && sheetEl.offsetTop > 0 ? sheetEl.offsetTop : null;
};

/** Lanes in view and every control the notice `el` must not cover (its own buttons aside; the timeline canvas is a slider: its lanes count, not it). */
function blockers(ws: HTMLElement, el: HTMLElement, tracks: number): { lanes: Rect; controls: Rect[] } | null {
  const cv = shown(ws.querySelector('[data-testid="timeline-canvas"]'));
  if (!cv) return null;
  const lanesTop = cv.y + RULER, lanesEnd = Math.min(cv.y + cv.h, lanesTop + lanesSpan(tracks, cv.h, compactFor(cv.w)));
  const controls: Rect[] = [];
  for (const c of ws.querySelectorAll(CONTROLS)) { if (el.contains(c) || c.tagName === "CANVAS") continue; const r = shown(c); if (r) controls.push(r); }
  return { lanes: { x: cv.x, y: lanesTop, w: cv.w, h: Math.max(0, lanesEnd - lanesTop) }, controls };
}

/** A phone shell (portrait or landscape) on a touch screen: notices go on the picture's foot only, never on the timeline (M5 BL-2). */
export const phoneShell = (): boolean => {
  if (typeof matchMedia !== "function" || !matchMedia("(pointer: coarse)").matches) return false;
  return /^phone/.test(document.querySelector(".editor")?.getAttribute("data-profile") ?? "");
};

/** Touch (phone, tablet) and no phone sheet over the timeline: notices go in the notice row (M2.1-UX-38). */
export const touchRow = (): boolean => {
  if (typeof matchMedia !== "function" || !matchMedia("(pointer: coarse)").matches) return false;
  const ws = document.querySelector<HTMLElement>(".workspace");
  return !!ws && sheetTopOf(ws) === null;
};

/**
 * Touch layouts (phone and tablet, M2.1-UX-38): the notice row is the timeline's foot, just above the tool strip or the tab bar: the overview strip's
 * row (on a tablet it is always there, empty while the strip has nothing to show: App's data-notice-row), else the foot's last 44 px. The `el`
 * box goes there, centred on the timeline (inside the window), centred in the row (taller than the row, it ends at its foot), if it touches no
 * lane in view and no control; else null (then the free-slot search). The overview strip is non-essential: a notice may cover it.
 */
export function rowSlot(el: HTMLElement, tracks: number): { x: number; y: number } | null {
  if (!touchRow()) return null;
  const ws = document.querySelector<HTMLElement>(".workspace")!;
  const w = el.offsetWidth, h = el.offsetHeight;
  const tl = shown(ws.querySelector(".timeline"));
  if (!tl || !w || !h) return null;
  const strip = shown(ws.querySelector(".timeline .tl-overview"));
  const target = parseFloat(getComputedStyle(ws).getPropertyValue("--target")) || 44;
  const row: Rect = strip ?? { x: tl.x, y: tl.y + tl.h - target, w: tl.w, h: target };
  const pad = 4, vw = window.innerWidth;
  const at = { x: Math.round(Math.max(pad, Math.min(tl.x + (tl.w - w) / 2, vw - pad - w))), y: Math.round(h <= row.h ? row.y + (row.h - h) / 2 : row.y + row.h - h) };
  const box: Rect = { ...at, w, h };
  const b = blockers(ws, el, tracks);
  if (!b || meets(box, b.lanes) || b.controls.some((c) => meets(box, c))) return null;
  return at;
}

/**
 * Editing polish audit 2 (L13, L14): on touch, the picture's foot, CapCut's place. A phone sheet leaves the timeline a sliver (its toolbar, ruler and
 * a lane's top): a notice there covered the very clip being edited ("Nothing to split" over the playhead), and waited 1.5 s unseen for a slot.
 * The picture is what nobody is touching while a sheet is up, and the notice lets touches through (pointer-events: none but its action). Centred on
 * the picture, 8 px above its foot; null when the picture is too short for it.
 */
export function pictureSlot(el: HTMLElement): { x: number; y: number } | null {
  const st = shown(document.querySelector(".workspace .stage-view"));
  const w = el.offsetWidth, h = el.offsetHeight;
  if (!st || !w || !h || h + 16 > st.h) return null;
  const pad = 4, vw = window.innerWidth;
  // M5F-6 (lane AA): inside the picture's own column, never over the landscape phone's tool rail at its left (the notice was centred on a column narrower than it).
  const left = Math.max(pad, st.x + pad);
  return { x: Math.round(Math.max(left, Math.min(st.x + (st.w - w) / 2, Math.min(vw, st.x + st.w) - pad - w))), y: Math.round(st.y + st.h - h - 8) };
}

/** Where the notice goes (its top-left), or null to leave it at the CSS default. Exported for the smoke tests' sake of reading the rule. */
export function noticeSlot(el: HTMLElement, tracks: number, picture = true): { x: number; y: number } | null {
  const ws = document.querySelector<HTMLElement>(".workspace");
  if (!ws) return null;
  // A phone sheet over the timeline: it is an obstacle like the picture.
  const sheetTop = sheetTopOf(ws);
  const tl = shown(ws.querySelector(".timeline"));
  const cv = shown(ws.querySelector('[data-testid="timeline-canvas"]'));
  if (!tl || !cv) return null;
  const w = el.offsetWidth, h = el.offsetHeight;
  if (!w || !h) return null;
  const lanesTop = cv.y + RULER, lanesEnd = Math.min(cv.y + cv.h, lanesTop + lanesSpan(tracks, cv.h, compactFor(cv.w)));
  const lanes: Rect = { x: cv.x, y: lanesTop, w: cv.w, h: Math.max(0, lanesEnd - lanesTop) };
  const obstacles: Rect[] = [lanes];
  for (const sel of [".stage-view", ".player-bar", ".tl-overview:not([hidden])"]) { const r = shown(ws.querySelector(sel)); if (r) obstacles.push(r); }
  // The timeline canvas is a slider: its lanes are the obstacle, not its empty space.
  for (const c of ws.querySelectorAll(CONTROLS)) { if (el.contains(c) || c.tagName === "CANVAS") continue; const r = shown(c); if (r) obstacles.push(r); }
  const bar = shown(ws.querySelector(".player-bar"));
  const pad = 4, vw = window.innerWidth;
  const inView = (r: Rect): Rect => { const x = Math.max(r.x, pad), right = Math.min(r.x + r.w, vw - pad); return { x, y: r.y, w: Math.max(0, right - x), h: r.h }; };
  const regions: Rect[] = [
    // The toolbar row. Not the ruler (audit 2, R18): its time numbers are what a click or a drag on it moves the playhead to.
    inView({ x: tl.x, y: tl.y + 2, w: tl.w, h: cv.y - tl.y - 2 }),
    inView({ x: cv.x, y: lanesEnd + pad, w: cv.w, h: tl.y + tl.h - lanesEnd - 2 * pad }), // under the last lane (and the overview strip's row while it is hidden)
  ];
  if (bar && bar.y + bar.h < tl.y) regions.push(inView({ x: tl.x, y: bar.y + bar.h, w: tl.w, h: tl.y - bar.y - bar.h })); // between the player bar and the timeline
  if (sheetTop === null) return findSlot(regions, obstacles, w, h, tl.x + tl.w / 2);
  obstacles.push({ x: 0, y: sheetTop, w: vw, h: window.innerHeight - sheetTop });
  const free = findSlot(regions, obstacles, w, h, tl.x + tl.w / 2);
  if (free) return free;
  const foot = picture ? pictureSlot(el) : null;
  if (foot) return foot;
  // With a sheet up the timeline shows only its toolbar, ruler and a lane's top: never on that lane, the notice takes the toolbar and ruler rows,
  // ending at the ruler's foot (it may cover toolbar buttons for its few seconds). No room even there: App's --toast-bottom, above the sheet.
  const y = Math.min(lanesTop, sheetTop) - h - 2;
  return y >= tl.y ? { x: Math.round(Math.max(pad, Math.min(tl.x + (tl.w - w) / 2, vw - pad - w))), y: Math.round(y) } : null;
}

export function NoticeHost({ place }: { place: boolean }) {
  const n = useSyncExternalStore(notices.subscribe, notices.get, notices.get);
  const ref = useRef<HTMLDivElement>(null);
  const tracks = useProjectStore((s) => s.project?.sequences[0]?.tracks.length ?? 0);
  const shownAt = useRef(0);
  const put = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    // Touch: the notice row, in its compact one-row form (set before measuring: it changes the notice's size); no room there, the free-slot search.
    let at: { x: number; y: number } | null = null;
    // M5 BL-2: on a phone the notice goes on the picture's foot or nowhere: the lanes, the ruler and the toolbar are never covered, and a notice
    // with no room (a short picture under a tall sheet) is dropped after the layout settled rather than drawn over the timeline.
    if (place && n && phoneShell()) {
      el.dataset.slot = "row";
      const stageW = document.querySelector(".workspace .stage-view")?.getBoundingClientRect().width ?? window.innerWidth;
      el.style.setProperty("max-inline-size", `${Math.max(150, Math.min(window.innerWidth - 24, 360, stageW - 8))}px`);
      at = pictureSlot(el);
      if (!at) {
        if (performance.now() - shownAt.current < WAIT_MS) { el.dataset.wait = ""; return; }
        delete el.dataset.placed; el.dataset.wait = ""; queueMicrotask(() => notices.drop(n.key)); return;
      }
      delete el.dataset.wait;
      el.dataset.placed = "";
      el.style.setProperty("--notice-x", `${at.x + el.offsetWidth / 2}px`);
      el.style.setProperty("--notice-y", `${at.y}px`);
      return;
    }
    if (place && n && touchRow()) { el.dataset.slot = "row"; at = rowSlot(el, tracks); }
    if (!at) { delete el.dataset.slot; el.style.removeProperty("max-inline-size"); at = place && n ? noticeSlot(el, tracks) : null; }
    // Full UX pass (2026-12-11): no room for the full notice (a desktop timeline full of lanes put it over More and the selection count, a phone's over
    // Undo): try the compact one-row form, then narrower (two lines), before giving up on a free slot. It sits in a toolbar gap at the buttons' height.
    for (const max of COMPACT_WIDTHS) {
      if (at || !place || !n) break;
      el.dataset.slot = "row";
      if (max) el.style.setProperty("max-inline-size", `${max}px`);
      at = noticeSlot(el, tracks);
    }
    if (!at) { delete el.dataset.slot; el.style.removeProperty("max-inline-size"); }
    // Every slot taken (lanes fill the timeline): the picture's foot, not over the lanes, the ruler or the toolbar (L13, L14, R18).
    if (!at && place && n) at = pictureSlot(el);
    // No free slot yet (the layout is still settling under a first clip): the notice waits, unseen, up to WAIT_MS, then takes the default spot.
    if (place && n && !at && performance.now() - shownAt.current < WAIT_MS) { el.dataset.wait = ""; return; }
    delete el.dataset.wait;
    if (place && n && !at && n.optional) { el.dataset.wait = ""; queueMicrotask(() => notices.drop(n.key)); return; } // an offer with no free slot is not drawn over controls
    if (!at) { delete el.dataset.placed; el.style.removeProperty("--notice-x"); el.style.removeProperty("--notice-y"); return; }
    el.dataset.placed = "";
    el.style.setProperty("--notice-x", `${at.x + el.offsetWidth / 2}px`); // the toast is centred on its x (translate -50%)
    el.style.setProperty("--notice-y", `${at.y}px`);
  }, [place, n, tracks]);
  useLayoutEffect(() => {
    shownAt.current = performance.now();
    put();
    if (!n || !place) return;
    // Re-placed when the shell moves under it: a resize, the toolbar's tools changing (a selection), and every frame of its first 0.8 s (the first
    // clip landing settles the layout). Not every frame after that: reading the layout while playing costs frame time.
    let raf = 0;
    const until = performance.now() + 800;
    const tick = () => { put(); raf = performance.now() < until || ref.current?.dataset.wait !== undefined ? requestAnimationFrame(tick) : 0; };
    raf = requestAnimationFrame(tick);
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(put);
    for (const sel of [".workspace", ".workspace .timeline", ".workspace .tl-bar", ".workspace .stage", ".workspace .library"]) { const e = document.querySelector(sel); if (e) ro?.observe(e); }
    const bar = document.querySelector(".workspace .tl-bar");
    const mo = typeof MutationObserver === "undefined" || !bar ? null : new MutationObserver(put);
    mo?.observe(bar!, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "hidden", "disabled", "style"] });
    addEventListener("resize", put);
    return () => { cancelAnimationFrame(raf); ro?.disconnect(); mo?.disconnect(); removeEventListener("resize", put); };
  }, [put, n, place]);
  return (
    <div className="toast" role="status" data-testid={n?.testid ?? "toast"} data-host={place ? "" : undefined} ref={ref}>
      {n && <span className="toast-text">{n.text}</span>}
      {n?.action && <button type="button" className="toast-act" onClick={() => notices.act()} data-testid={n.action.testid ?? "toast-action"}>{n.action.label}</button>}
    </div>
  );
}

/** Which saved-work note shows: a danger note first (saving is failing), then "Recovered unsaved changes" (it leaves on its own), else the first. */
const notePick = (notes: HTMLElement[]): HTMLElement | undefined =>
  notes.find((n) => n.classList.contains("danger")) ?? notes.find((n) => n.dataset.testid === "recovery-note") ?? notes[0];

/**
 * The saved-work notes (`.persist-notes`: recovered changes, files to choose again, a save problem) follow the notice rules too (UX r17 UX-43):
 * one at a time (the others are held, `data-held`, and show when it goes), placed like the notice: on touch the notice row at the timeline's foot,
 * else a free slot; never on a lane. Stacked at the timeline's top they covered the lanes on a phone after a reload. No slot: the CSS place.
 */
export function usePlacedNotes(ref: { current: HTMLElement | null }, active: boolean): void {
  const tracks = useProjectStore((s) => s.project?.sequences[0]?.tracks.length ?? 0);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box || !active) return;
    let busy = false;
    const put = () => {
      if (busy) return;
      busy = true;
      try {
        const notes = [...box.querySelectorAll<HTMLElement>(":scope > .persist-note")];
        const keep = notePick(notes);
        for (const n of notes) { if (n === keep) delete n.dataset.held; else n.dataset.held = ""; }
        delete box.dataset.placed;
        const at = keep ? rowSlot(box, tracks) ?? noticeSlot(box, tracks) : null;
        if (!at) { box.style.removeProperty("--notes-x"); box.style.removeProperty("--notes-y"); return; }
        box.dataset.placed = "";
        box.style.setProperty("--notes-x", `${at.x}px`);
        box.style.setProperty("--notes-y", `${at.y}px`);
      } finally { busy = false; }
    };
    put();
    const mo = typeof MutationObserver === "undefined" ? null : new MutationObserver(put);
    mo?.observe(box, { childList: true });
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(put);
    for (const sel of [".workspace", ".workspace .timeline", ".workspace .stage", ".workspace .library"]) { const e = document.querySelector(sel); if (e) ro?.observe(e); }
    let raf = 0;
    const until = performance.now() + 800; // the layout settles under a reopened project's first frames
    const tick = () => { put(); raf = performance.now() < until ? requestAnimationFrame(tick) : 0; };
    raf = requestAnimationFrame(tick);
    addEventListener("resize", put);
    return () => { cancelAnimationFrame(raf); mo?.disconnect(); ro?.disconnect(); removeEventListener("resize", put); };
  }, [ref, active, tracks]);
}
