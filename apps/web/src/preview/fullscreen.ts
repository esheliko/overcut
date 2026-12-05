/** Full-screen preview helpers (M3 T3-05, PV-03). The full-screen switch itself lives in `PreviewPanel.tsx` (Fullscreen API, else an in-page overlay). */
import { useEffect, useState } from "react";

/** How long the controls stay after the last pointer move, tap or key while full screen. */
export const IDLE_HIDE_MS = 2000;

/**
 * True once nothing moved for `ms` while `active` (full screen): the player bar fades out and the pointer hides. Any pointer move, tap,
 * wheel or key shows them again (the key still does its job). Keyboard focus inside the bar keeps it visible (CSS `:has(:focus-visible)`).
 */
export function useIdleHide(active: boolean, ms = IDLE_HIDE_MS): boolean {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    if (!active) { setIdle(false); return; }
    let timer = 0;
    const wake = () => { setIdle(false); window.clearTimeout(timer); timer = window.setTimeout(() => setIdle(true), ms); };
    const events = ["pointermove", "pointerdown", "keydown", "wheel", "touchstart"] as const;
    for (const e of events) window.addEventListener(e, wake, { capture: true, passive: true });
    wake();
    return () => { window.clearTimeout(timer); for (const e of events) window.removeEventListener(e, wake, { capture: true }); };
  }, [active, ms]);
  return active && idle;
}
