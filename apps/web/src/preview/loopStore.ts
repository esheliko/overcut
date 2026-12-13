/** Loop playback on or off (not saved). Shared so the phone timeline's More menu can show and flip it: the phone player bar has no Loop button since
 *  the full UX pass (one row, like CapCut). The preview reads it when playback reaches the end. */
let on = false;
const subs = new Set<() => void>();
export const loopStore = {
  get: (): boolean => on,
  set(v: boolean): void { if (v === on) return; on = v; for (const s of subs) s(); },
  subscribe(cb: () => void): () => void { subs.add(cb); return () => { subs.delete(cb); }; },
};
