import { useSyncExternalStore } from "react";

/**
 * UX-6: "pick a colour from the picture" (chroma key's eyedropper). The preview registers a sampler (it asks its Worker for the pixel the canvas
 * presents); the effect's control calls `startPick()`, the preview shows a click-catching layer while it is pending and calls `finishPick(u, v)`
 * with the tap's place as fractions of the picture. A pick that is cancelled (Esc, the button again) resolves with `null`.
 */
export type Rgb = [number, number, number];
type Sampler = (u: number, v: number) => Promise<Rgb | null>;

let sampler: Sampler | null = null;
let pending: ((c: Rgb | null) => void) | null = null;
const listeners = new Set<() => void>();
const emit = (): void => listeners.forEach((l) => l());

export function setPixelSampler(next: Sampler | null): void { sampler = next; emit(); }
export const canPick = (): boolean => sampler !== null;

/** Starts a pick; a pick already running is cancelled first. */
export function startPick(): Promise<Rgb | null> {
  cancelPick();
  return new Promise((resolve) => { pending = resolve; emit(); });
}

export function cancelPick(): void {
  const p = pending;
  pending = null;
  if (p) { p(null); emit(); }
}

/** The tap at fractions (u, v) of the picture: samples it and ends the pick. */
export async function finishPick(u: number, v: number): Promise<void> {
  const p = pending;
  if (!p) return;
  pending = null;
  emit();
  let c: Rgb | null = null;
  try { c = sampler ? await sampler(Math.min(1, Math.max(0, u)), Math.min(1, Math.max(0, v))) : null; } catch { c = null; }
  p(c);
}

const subscribe = (l: () => void): (() => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const usePicking = (): boolean => useSyncExternalStore(subscribe, () => pending !== null, () => false);
export const useCanPick = (): boolean => useSyncExternalStore(subscribe, () => sampler !== null, () => false);
