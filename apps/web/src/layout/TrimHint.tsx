import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { LANE, RULER } from "../timeline/view";
import type { Project } from "@app/engine-client";
import { useI18n } from "../i18n";
import { Icon } from "../icons";
import { useProjectStore } from "../store/projectStore";
import { setHintBelow } from "../timeline/hintSlot";

/** The hint's height: one row with its 44 px close button. */
const HINT_H = 44;

/** Set once the hint has been shown: it never comes back, not after a reload, not in another project. */
export const TRIM_HINT_KEY = "overcut.hint.trim";

/** Every clip's id and length: a trim or a split changes it. */
export const clipShape = (p: Project | null | undefined): string =>
  (p?.sequences ?? []).flatMap((s) => s.tracks.flatMap((t) => t.clips.map((c) => `${c.id}:${c.duration}`))).sort().join(",");
/** A clip that was there before has a new length (a trim, or the left part of a split): not just more clips arriving (a second file of the same import). */
const trimmed = (before: string, now: string): boolean => {
  if (before === now) return false;
  const was = new Map(before ? before.split(",").map((e) => e.split(":") as [string, string]) : []);
  return (now ? now.split(",") : []).some((e) => { const [id, d] = e.split(":"); const w = was.get(id!); return w !== undefined && w !== d; });
};
const clipCount = (p: Project | null | undefined): number => (p?.sequences ?? []).reduce((n, s) => n + s.tracks.reduce((m, t) => m + t.clips.length, 0), 0);

const seen = (): boolean => { try { return localStorage.getItem(TRIM_HINT_KEY) === "1"; } catch { return true; } }; // no storage: never nag on every visit
const markSeen = (): void => { try { localStorage.setItem(TRIM_HINT_KEY, "1"); } catch { /* private mode */ } };

/**
 * First run (M2.1-UX-24, audit C-4): when the first clip lands on an empty timeline, one small line says how to cut it shorter. It sits in the
 * timeline's empty space under the last lane (measured), and the "Drop media here" zone moves down under it (hintSlot). With no room there (three
 * lanes on a phone, 360x640) it sits on the lowest lane, over the clip it talks about (M2.1-UX-34 b). Never over the picture, the transport, the
 * toolbar or the ruler. It steps aside while a toast is up, goes away for good after a trim or a split, or its close button; it is marked seen only
 * once it was really on screen (audit BR-3), so it is shown once, ever.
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
    if (shown) { if (prev && trimmed(prev.shape, shape)) setShown(false); return; } // a trim or a split: the hint did its job (more clips landing is not one)
    if (prev && prev.count === 0 && count > 0 && !seen()) setShown(true);
  }, [id, count, shape, shown]);
  const [at, setAt] = useState<{ x: number; y: number; w: number; lane: boolean } | null>(null);
  const tracks = (project?.sequences[0]?.tracks.length ?? 0);
  useLayoutEffect(() => {
    if (!shown) return;
    const cv = document.querySelector<HTMLElement>('[data-testid="timeline-canvas"]');
    if (!cv) return;
    const place = () => {
      const r = cv.getBoundingClientRect();
      const g = Number(cv.dataset.gutter ?? 48);
      const top = r.top + RULER + tracks * LANE + 8, x = r.left + g + (r.width - g) / 2, w = r.width - g - 16;
      const lane = Math.min(r.top + RULER + tracks * LANE, r.bottom) - LANE + (LANE - HINT_H) / 2; // centred on the lowest lane in view
      const next = r.height <= 0 ? null : top + HINT_H <= r.bottom - 4 ? { x, y: top, w, lane: false } : lane >= r.top + RULER ? { x, y: lane, w, lane: true } : null;
      setAt(next);
      setHintBelow(next && !next.lane ? HINT_H + 8 : 0);
    };
    place();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    ro?.observe(cv);
    addEventListener("resize", place);
    return () => { ro?.disconnect(); removeEventListener("resize", place); setHintBelow(0); };
  }, [shown, tracks]);
  const onScreen = shown && !!at && !toastUp;
  useEffect(() => { if (onScreen) markSeen(); }, [onScreen]);
  if (!shown) return null;
  return (
    <div className="toast-hint" role="note" data-testid="trim-hint" data-slot={at?.lane ? "lane" : "below"} hidden={!onScreen} style={at ? { left: at.x, top: at.y, maxInlineSize: at.w } : undefined}>
      <span>{t("hint.trim")}</span>
      <button type="button" className="icon-btn" aria-label={t("hint.close")} title={t("hint.close")} data-testid="trim-hint-close" onClick={() => setShown(false)}><Icon name="close" size={16} /></button>
    </div>
  );
}
