/** "Select several" (W5-3): a touch way to build a multi-selection. While on, a tap on a clip adds it to the selection or takes it out, and a tap on
 *  empty space keeps the selection. Turned on from the timeline's More menu; lasts for this visit only (off after a reload). */
let on = false;
const subs = new Set<() => void>();

export const multiSelectStore = {
  get: (): boolean => on,
  subscribe: (cb: () => void): (() => void) => { subs.add(cb); return () => { subs.delete(cb); }; },
  set(next: boolean): void {
    if (next === on) return;
    on = next;
    subs.forEach((f) => f());
  },
};
