/** "Trim one side" (M5P-5): the touch way to a J or L cut. While on, dragging an edge at a cut of a linked clip (picture and sound together) moves that
 *  side only, as Alt-drag does with a mouse, so sound can start before the picture or end after it. Turned on from the timeline's More menu; lasts for this
 *  visit only (off after a reload). */
let on = false;
const subs = new Set<() => void>();

export const soloTrimStore = {
  get: (): boolean => on,
  subscribe: (cb: () => void): (() => void) => { subs.add(cb); return () => { subs.delete(cb); }; },
  set(next: boolean): void {
    if (next === on) return;
    on = next;
    subs.forEach((f) => f());
  },
};
