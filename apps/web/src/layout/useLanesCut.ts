import { useEffect, useState, type RefObject } from "react";
import { compactFor, lanesSpan, RULER } from "../timeline/view";

/**
 * Whether the timeline shows fewer lanes than the project has (M2.1-UX-25, audit B-12: the third lane is cut off on a phone and nothing says the lanes
 * scroll). The shell draws a fade on the timeline's bottom edge while it is true (styles.css `[data-lanes-cut]`). Measured from the canvas, on resize.
 */
export function useLanesCut(root: RefObject<HTMLElement | null>, tracks: number): boolean {
  const [cut, setCut] = useState(false);
  useEffect(() => {
    const cv = root.current?.querySelector<HTMLElement>('[data-testid="timeline-canvas"]');
    if (!cv || typeof ResizeObserver === "undefined") return;
    const check = () => { const r = cv.getBoundingClientRect(), h = r.height; setCut(h > 0 && RULER + lanesSpan(tracks, h, compactFor(r.width)) > h + 1); };
    check();
    const ro = new ResizeObserver(check);
    ro.observe(cv);
    return () => ro.disconnect();
  }, [root, tracks]);
  return cut;
}
