/**
 * Which mask the person is editing on the canvas, and the outline being drawn (M4 T2-02). The Masks section writes it, the preview's handles read
 * it; both live in different parts of the tree, so it is a tiny store instead of props. Not part of the project and never saved.
 */
import { useSyncExternalStore } from "react";

export interface ActiveMask {
  clip: string;
  mask: string | null;
  /** Corner being edited by keyboard / the corner buttons (polygons). */
  corner: number | null;
  /** Points clicked so far while drawing a freehand outline (0..1 of the picture); null when not drawing. */
  drawing: { x: number; y: number }[] | null;
}

let state: ActiveMask | null = null;
const listeners = new Set<() => void>();

export const getActiveMask = (): ActiveMask | null => state;
export function setActiveMask(next: ActiveMask | null): void {
  state = next;
  listeners.forEach((f) => f());
}
export const patchActiveMask = (p: Partial<ActiveMask>): void => {
  if (state) setActiveMask({ ...state, ...p });
};
const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => { listeners.delete(f); };
};
export const useActiveMask = (): ActiveMask | null => useSyncExternalStore(subscribe, getActiveMask, getActiveMask);
