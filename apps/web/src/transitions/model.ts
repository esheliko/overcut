// Transition picker model (M4 T1-05): pure logic, no React. The catalogue comes from the engine (`Engine.effects.catalog`); a choice is what the
// timeline will store for a transition between two clips (id + version + flat values in UI units, ADR 0022) plus duration and easing.
import type { EffectManifest, EffectParam } from "@app/engine-client";

export type Easing = "linear" | "ease-in" | "ease-out" | "ease-in-out";
export const EASINGS: readonly Easing[] = ["linear", "ease-in", "ease-out", "ease-in-out"];
export const DURATION_MIN = 0.1;
export const DURATION_MAX = 3;
export const DURATION_DEFAULT = 1;

/** What the picker hands over: the transition, its values (flat, UI units), how long it runs (seconds) and how progress eases. */
export interface TransitionChoice { id: string; version: string; values: number[]; duration: number; easing: Easing }

/** Maps linear time 0..1 to shader progress 0..1; 0 and 1 are fixed points so a transition always starts and ends exactly on a clip. */
export function ease(e: Easing, t: number): number {
  const x = Math.min(1, Math.max(0, t));
  switch (e) {
    case "ease-in": return x * x * x;
    case "ease-out": return 1 - (1 - x) ** 3;
    case "ease-in-out": return x * x * (3 - 2 * x);
    default: return x;
  }
}

export const transitionsOf = (catalog: readonly EffectManifest[]): EffectManifest[] => catalog.filter((m) => m.kind === "transition");

/** Audit 7 (Avi: "Fade is what I asked for and there is no Fade"; Maya: one half-hidden row at 1280x800): the transitions people use most, shown
 *  first as "Popular" when nothing is searched or filtered, Dissolve (the classic fade) leading. Ids without the pack prefix. */
export const POPULAR = ["dissolve", "dip-colour", "slide", "zoom-in", "whip", "iris-circle"] as const;
export const popularOf = (list: readonly EffectManifest[]): EffectManifest[] =>
  POPULAR.map((p) => list.find((m) => m.id.replace(/^[^.]*\./, "") === p)).filter((m): m is EffectManifest => !!m);

/** Categories in first-seen (pack) order. */
export function categoriesOf(list: readonly EffectManifest[]): string[] {
  const seen: string[] = [];
  for (const m of list) if (!seen.includes(m.category)) seen.push(m.category);
  return seen;
}

/** Filters by category (`null` = all) and by a case-insensitive match on name, category or description. */
export function filterTransitions(list: readonly EffectManifest[], category: string | null, query: string): EffectManifest[] {
  // Audit 4 (M6): "crossfade" finds Dissolve ("a smooth cross-fade"): spaces and hyphens do not count.
  const flat = (x: string) => x.toLowerCase().replace(/[\s-]+/g, "");
  const q = flat(query.trim());
  return list.filter((m) => (category === null || m.category === category) && (!q || flat(`${m.name} ${m.category} ${m.description ?? ""}`).includes(q)));
}

export function valueLen(ty: EffectParam["type"]): number {
  return ty === "colour" ? 4 : ty === "point" ? 2 : ty === "lut" ? 0 : 1;
}

/** `#rrggbb[aa]` to sRGB 0..1 `[r, g, b, a]`. */
export function hexToRgba(hex: string): [number, number, number, number] {
  const h = hex.replace("#", "");
  const n = (i: number, d: number) => (h.length >= i + 2 ? parseInt(h.slice(i, i + 2), 16) / 255 : d);
  return [n(0, 0), n(2, 0), n(4, 0), n(6, 1)];
}
export function rgbToHex(r: number, g: number, b: number): string {
  const c = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}

/** The manifest's defaults as the flat value list. */
export function defaultValues(m: EffectManifest): number[] {
  const out: number[] = [];
  for (const p of m.params) {
    const d = p.default;
    if (p.type === "colour") out.push(...hexToRgba(String(d)));
    else if (p.type === "point") out.push(...(Array.isArray(d) ? d : [0.5, 0.5]));
    else if (p.type === "bool") out.push(d === true ? 1 : 0);
    else if (p.type === "choice") out.push(Math.max(0, (p.options ?? []).findIndex((o) => o.id === d)));
    else if (p.type !== "lut") out.push(Number(d));
  }
  return out;
}

/** Values of parameter `i` (a slice of the flat list); a short list reads as defaults. */
export function sliceOf(m: EffectManifest, values: readonly number[], i: number): number[] {
  const at = m.params.slice(0, i).reduce((n, p) => n + valueLen(p.type), 0);
  const len = valueLen(m.params[i]!.type);
  const dflt = defaultValues(m);
  return Array.from({ length: len }, (_, k) => values[at + k] ?? dflt[at + k] ?? 0);
}

/** Replaces parameter `i`'s numbers. */
export function withParam(m: EffectManifest, values: readonly number[], i: number, next: readonly number[]): number[] {
  const out = defaultValues(m).map((d, k) => values[k] ?? d);
  const at = m.params.slice(0, i).reduce((n, p) => n + valueLen(p.type), 0);
  next.forEach((v, k) => { out[at + k] = v; });
  return out;
}

export const clampDuration = (s: number): number => Math.min(DURATION_MAX, Math.max(DURATION_MIN, Number.isFinite(s) ? s : DURATION_DEFAULT));
