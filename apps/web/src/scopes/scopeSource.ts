/**
 * The bridge between the preview and the scopes panel (T2-05), like `posterSource.ts`: the preview registers a function that asks its Worker for the
 * scopes of the presented frame; the panel calls `requestScope` only while it is open. Fails soft: no preview, no frame or a timeout all mean `null`.
 */
import { useSyncExternalStore } from "react";
import type { ScopeFrame } from "./scopeMath";

type Source = () => Promise<ScopeFrame | null>;
let source: Source | null = null;
export function setScopeSource(next: Source | null): void { source = next; }

export async function requestScope(ms = 1500): Promise<ScopeFrame | null> {
  const get = source;
  if (!get) return null;
  try {
    return await Promise.race([get(), new Promise<null>((r) => setTimeout(() => r(null), ms))]);
  } catch {
    return null;
  }
}

/** Open or closed, and which scope is shown (kept for the session; off by default so a closed panel costs nothing). */
export type ScopeKind = "waveform" | "parade" | "vector" | "histogram";
export interface ScopeView { open: boolean; kind: ScopeKind }
let view: ScopeView = { open: false, kind: "waveform" };
const subs = new Set<() => void>();
const set = (v: ScopeView) => { view = v; subs.forEach((f) => f()); };
export const scopeView = (): ScopeView => view;
export const setScopesOpen = (open: boolean): void => { if (open !== view.open) set({ ...view, open }); };
export const toggleScopes = (): void => set({ ...view, open: !view.open });
export const setScopeKind = (kind: ScopeKind): void => { if (kind !== view.kind) set({ ...view, kind }); };
export function useScopeView(): ScopeView {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, scopeView, scopeView);
}
