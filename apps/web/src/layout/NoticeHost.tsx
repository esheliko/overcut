/**
 * The one notice on screen (M2.1-UX-30, UX r17 L5a). It draws the head of the queue (`notices.ts`) and, in the editor, puts it in a free slot:
 * on the timeline's toolbar and ruler rows where no toolbar control is, else in the timeline's empty space under the last lane, else in the gap
 * between the player bar and the timeline. Never on the picture, the player bar (transport) or a lane, never on a control. With nothing free it
 * falls back to the old spot (the timeline's top, centred). A phone sheet over the timeline: it rides above the sheet (App's --toast-bottom).
 * Fails soft: no measurement, the CSS default place.
 */
import { useCallback, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { RULER, LANE } from "../timeline/view";
import { useProjectStore } from "../store/projectStore";
import { findSlot, notices, type Rect } from "./notices";

const WAIT_MS = 1500;
const CONTROLS = "button, input, select, textarea, a[href], [role=slider], [role=tab], .tl-sel, .chip";
const rect = (r: DOMRect): Rect => ({ x: r.left, y: r.top, w: r.width, h: r.height });
const shown = (el: Element | null): Rect | null => {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? rect(r) : null;
};

/** Where the notice goes (its top-left), or null to leave it at the CSS default. Exported for the smoke tests' sake of reading the rule. */
export function noticeSlot(el: HTMLElement, tracks: number): { x: number; y: number } | null {
  const ws = document.querySelector<HTMLElement>(".workspace");
  if (!ws) return null;
  // A phone sheet over the timeline (offsetTop: its place without the slide-in transform): it is an obstacle like the picture.
  const sheetEl = ws.dataset.sheet === undefined ? ws.querySelector<HTMLElement>('.library[data-open="true"][data-detent]') : null;
  const sheetTop = sheetEl && sheetEl.offsetTop > 0 ? sheetEl.offsetTop : null;
  const tl = shown(ws.querySelector(".timeline"));
  const cv = shown(ws.querySelector('[data-testid="timeline-canvas"]'));
  if (!tl || !cv) return null;
  const w = el.offsetWidth, h = el.offsetHeight;
  if (!w || !h) return null;
  const lanesTop = cv.y + RULER, lanesEnd = Math.min(cv.y + cv.h, lanesTop + tracks * LANE);
  const lanes: Rect = { x: cv.x, y: lanesTop, w: cv.w, h: Math.max(0, lanesEnd - lanesTop) };
  const obstacles: Rect[] = [lanes];
  for (const sel of [".stage-view", ".player-bar", ".tl-overview:not([hidden])"]) { const r = shown(ws.querySelector(sel)); if (r) obstacles.push(r); }
  // The timeline canvas is a slider: its lanes are the obstacle, not its empty space.
  for (const c of ws.querySelectorAll(CONTROLS)) { if (el.contains(c) || c.tagName === "CANVAS") continue; const r = shown(c); if (r) obstacles.push(r); }
  const bar = shown(ws.querySelector(".player-bar"));
  const pad = 4, vw = window.innerWidth;
  const inView = (r: Rect): Rect => { const x = Math.max(r.x, pad), right = Math.min(r.x + r.w, vw - pad); return { x, y: r.y, w: Math.max(0, right - x), h: r.h }; };
  const regions: Rect[] = [
    inView({ x: tl.x, y: tl.y + 2, w: tl.w, h: lanesTop - tl.y - 2 }), // the toolbar and ruler rows
    inView({ x: cv.x, y: lanesEnd + pad, w: cv.w, h: tl.y + tl.h - lanesEnd - 2 * pad }), // under the last lane (and the overview strip's row while it is hidden)
  ];
  if (bar && bar.y + bar.h < tl.y) regions.push(inView({ x: tl.x, y: bar.y + bar.h, w: tl.w, h: tl.y - bar.y - bar.h })); // between the player bar and the timeline
  if (sheetTop === null) return findSlot(regions, obstacles, w, h, tl.x + tl.w / 2);
  obstacles.push({ x: 0, y: sheetTop, w: vw, h: window.innerHeight - sheetTop });
  const free = findSlot(regions, obstacles, w, h, tl.x + tl.w / 2);
  if (free) return free;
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
    const at = place && n ? noticeSlot(el, tracks) : null;
    // No free slot yet (the layout is still settling under a first clip): the notice waits, unseen, up to WAIT_MS, then takes the default spot.
    if (place && n && !at && performance.now() - shownAt.current < WAIT_MS) { el.dataset.wait = ""; return; }
    delete el.dataset.wait;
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
      {n?.text}
      {n?.action && <button type="button" className="toast-act" onClick={() => notices.act()} data-testid={n.action.testid ?? "toast-action"}>{n.action.label}</button>}
    </div>
  );
}
