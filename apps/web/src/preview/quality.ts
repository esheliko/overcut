/**
 * The "Full quality" switch of the preview (PV-02 / T1-02, docs/features/preview.md "Quality ladder"), kept on this device only. Off (the default):
 * paused frames and stills come from the lighter copy when one is complete (fast scrubbing, ADR 0016). On: paused frames and stills always come from
 * the original file at full resolution. Playback is never affected: while playing, the quality ladder picks the pictures.
 */
const KEY = "overcut.previewFullQuality";
export const QUALITY_EVENT = "overcut:preview-quality";

export function loadFullQuality(): boolean {
  try { return localStorage.getItem(KEY) === "on"; } catch { return false; }
}

export function saveFullQuality(on: boolean): void {
  try { if (on) localStorage.setItem(KEY, "on"); else localStorage.removeItem(KEY); } catch { /* not persisted */ }
  try { window.dispatchEvent(new Event(QUALITY_EVENT)); } catch { /* no window */ }
}

// --- the ladder's rung, for the indicator (published by the preview host, read by `QualityControls`) ---------------------------------------------
type Rung = { rung: number; name: string };
let current: Rung = { rung: 0, name: "full" };
const subs = new Set<() => void>();
export function publishRung(rung: number, name: string): void {
  if (rung === current.rung && name === current.name) return;
  current = { rung, name };
  for (const s of subs) s();
}
export const getRung = (): Rung => current;
export function subscribeRung(cb: () => void): () => void { subs.add(cb); return () => subs.delete(cb); }
