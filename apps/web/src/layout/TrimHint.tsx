import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { compactFor, lanesSpan, RULER } from "../timeline/view";
import type { Project } from "@app/engine-client";
import { useI18n } from "../i18n";
import { Icon } from "../icons";
import { useProjectStore } from "../store/projectStore";
import { setHintBelow, setHintFoot } from "../timeline/hintSlot";
import { noticeSlot, phoneShell, rowSlot, touchRow } from "./NoticeHost";

/** The hint's height: one row with its 44 px close button. */
const HINT_H = 44;

/** Set once the hint has been shown: it never comes back, not after a reload, not in another project. */
export const TRIM_HINT_KEY = "overcut.hint.trim";

/** Every picture clip's id and length: a trim or a split changes it. Sound clips are left out (M5 BL-4: music that comes in with the video is cut to it by itself, which is not the person's trim). */
export const clipShape = (p: Project | null | undefined): string =>
  (p?.sequences ?? []).flatMap((s) => s.tracks.filter((t) => t.kind !== "audio").flatMap((t) => t.clips.map((c) => `${c.id}:${c.duration}`))).sort().join(",");
/** A clip that was there before has a new length (a trim, or the left part of a split): not just more clips arriving (a second file of the same import). */
const trimmed = (before: string, now: string): boolean => {
  if (before === now) return false;
  const was = new Map(before ? before.split(",").map((e) => e.split(":") as [string, string]) : []);
  return (now ? now.split(",") : []).some((e) => { const [id, d] = e.split(":"); const w = was.get(id!); return w !== undefined && w !== d; });
};
const clipCount = (p: Project | null | undefined): number => (p?.sequences ?? []).reduce((n, s) => n + s.tracks.reduce((m, t) => m + t.clips.length, 0), 0);

const seen = (): boolean => { try { return localStorage.getItem(TRIM_HINT_KEY) === "1"; } catch { return true; } }; // no storage: never nag on every visit
/** How long the hint must stay on screen before it counts as seen. */
const SEEN_AFTER_MS = 1000;
/** How long the hint stays on screen. */
const HINT_MS = 3000;
const markSeen = (): void => { try { localStorage.setItem(TRIM_HINT_KEY, "1"); } catch { /* private mode */ } };

/**
 * First run (M2.1-UX-24, audit C-4): when the first clip lands on an empty timeline, one small line says how to cut it shorter. It is a notice
 * (M2.1-UX-39): on touch (phone, tablet) it sits in the notice row at the timeline's foot (NoticeHost rowSlot); with a mouse in the timeline's
 * empty space under the last lane (measured, and the "Drop media here" zone moves down under it: hintSlot), else in a free notice slot. Never on a
 * lane, the picture, the transport or a toolbar control: with no free place it waits. It steps aside while a notice is up, goes away for good after
 * a trim or a split, or its close button; it is marked seen only once it was really on screen (audit BR-3), so it is shown once, ever.
 */
export function TrimHint({ toastUp }: { toastUp: boolean }) {
  const { t } = useI18n();
  const project = useProjectStore((s) => s.project);
  const [shown, setShown] = useState(false);
  const was = useRef<{ id: string; count: number; shape: string } | null>(null);
  const id = project?.id ?? "", count = clipCount(project), shape = clipShape(project);
  useEffect(() => {
    const prev = was.current?.id === id && id !== "" ? was.current : null; // another project opened (or the first load): its clips were not just added
    was.current = { id, count, shape };
    if (shown) { if (prev && trimmed(prev.shape, shape)) { markSeen(); setShown(false); } return; } // a trim or a split: the hint did its job (more clips landing is not one)
    if (prev && prev.count === 0 && count > 0 && !seen()) setShown(true);
  }, [id, count, shape, shown]);
  const [at, setAt] = useState<{ x: number; y: number; w: number; slot: "below" | "row" | "free" | "none" } | null>(null);
  const tracks = (project?.sequences[0]?.tracks.length ?? 0);
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!shown || toastUp) return;
    const cv = document.querySelector<HTMLElement>('[data-testid="timeline-canvas"]');
    if (!cv) return;
    const place = () => {
      const r = cv.getBoundingClientRect();
      const g = Number(cv.dataset.gutter ?? 48);
      const w = r.width - g - 16;
      const el = ref.current;
      const ready = !!el && el.offsetWidth > 0;
      // M5 lane N (M5A-11, Rina: "Edge? Playhead?" over her picture): on a phone the hint is one short line in the timeline's own foot (the overview
      // strip's row, which a notice may cover), never on the picture or a lane; no room there, it waits.
      if (phoneShell()) {
        const p = ready ? rowSlot(el!, tracks) : null;
        const nx: typeof at = p ? { x: p.x + el!.offsetWidth / 2, y: p.y, w: Math.min(r.width - 8, 360), slot: "row" } : { x: r.left + r.width / 2, y: r.top, w: Math.min(r.width - 8, 360), slot: "none" };
        setAt((o) => (o && o.x === nx.x && o.y === nx.y && o.w === nx.w && o.slot === nx.slot ? o : nx));
        setHintBelow(0); setHintFoot(p ? Math.max(0, Math.ceil(r.bottom - p.y) + 4) : 0); // the drop zone ends above it (or gives way) while it shows
        return;
      }
      const row = ready ? rowSlot(el!, tracks) : null;
      const top = r.top + RULER + lanesSpan(tracks, r.height, compactFor(r.width)) + 8;
      let next: typeof at = null;
      if (r.height <= 0) next = null;
      else if (row) next = { x: row.x + el!.offsetWidth / 2, y: row.y, w: r.width - 16, slot: "row" };
      else if (!touchRow() && top + HINT_H <= r.bottom - 4) next = { x: r.left + g + (r.width - g) / 2, y: top, w, slot: "below" };
      else {
        // No room in the notice row or under the lanes: a free notice slot (never on a lane, a control, the picture or the transport), else it waits.
        const p = ready ? noticeSlot(el!, tracks, false) : null; // it stays until used: not on the picture
        next = p ? { x: p.x + el!.offsetWidth / 2, y: p.y, w, slot: "free" } : { x: r.left + r.width / 2, y: r.top, w, slot: "none" };
      }
      setAt((o) => (o && next && o.x === next.x && o.y === next.y && o.w === next.w && o.slot === next.slot ? o : next));
      setHintBelow(next?.slot === "below" ? HINT_H + 8 : 0);
      setHintFoot(next?.slot === "row" ? Math.max(0, Math.ceil(r.bottom - next.y) + 4) : 0);
    };
    place();
    const raf = requestAnimationFrame(place); // once more with its own size (its slot form changes it)
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    ro?.observe(cv);
    const tl = cv.closest(".timeline");
    if (tl) ro?.observe(tl);
    addEventListener("resize", place);
    // Waiting for a place (a phone sheet up, the layout settling): look again now and then; nothing else tells it the sheet went away.
    const iv = setInterval(() => { if (ref.current?.dataset.slot === "none") place(); }, 300);
    return () => { cancelAnimationFrame(raf); clearInterval(iv); ro?.disconnect(); removeEventListener("resize", place); setHintBelow(0); setHintFoot(0); };
  }, [shown, tracks, toastUp]);
  const onScreen = shown && !!at && at.slot !== "none" && !toastUp;
  // Seen once it stayed on screen for a moment (full UX pass: with the one-row player a first frame could give it a slot that the next layout took
  // away, and it was marked seen without anyone seeing it). Close, a trim or a split mark it seen at once: the person saw it and acted.
  useEffect(() => { if (!onScreen) return; const h = setTimeout(markSeen, SEEN_AFTER_MS); return () => clearTimeout(h); }, [onScreen]);
  // M5 BL-2 (B0-28): shown once per install for about 3 s, then it goes by itself.
  useEffect(() => { if (!onScreen) return; const h = setTimeout(() => { markSeen(); setShown(false); }, HINT_MS); return () => clearTimeout(h); }, [onScreen]);
  if (!shown) return null;
  return (
    <div className="toast-hint" role="note" data-testid="trim-hint" ref={ref} data-compact={phoneShell() || undefined} data-slot={at?.slot ?? "none"} hidden={!shown || toastUp || !at} style={at ? { left: at.x, top: at.y, maxInlineSize: at.w } : undefined}>
      <span>{t(typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches ? "hint.trim.touch" : "hint.trim")}</span> {/* M5F-19: the same plain sentence on every screen: Tap on touch (phone, tablet), Click with a mouse */}
      <button type="button" className="icon-btn" aria-label={t("hint.close")} title={t("hint.close")} data-testid="trim-hint-close" onClick={() => { markSeen(); setShown(false); }}><Icon name="close" size={16} /></button>
    </div>
  );
}
