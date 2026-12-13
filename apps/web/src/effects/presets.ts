/**
 * Saved effect stacks ("presets", M4 T1-02). They live on this device only (localStorage; no account, no server) as a small versioned JSON
 * list, so a person's own looks survive reloads and can be copied out as text. Looks (T1-04) keep theirs here too, apart by `tag`.
 */
import type { Preset } from "./effectsModel";

export const PRESETS_KEY = "overcut.effect-presets.v1";
/** More than this would be a pile nobody scrolls; the oldest stay, new saves are refused with a note. */
export const MAX_PRESETS = 200;

interface Store {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}

const isPreset = (p: unknown): p is Preset => {
  const o = p as Partial<Preset> | null;
  return !!o && typeof o.id === "string" && typeof o.name === "string" && Array.isArray(o.effects) && o.effects.every((e) => !!e && typeof e.effect === "string" && typeof e.version === "string" && Array.isArray(e.values));
};

/** Every saved preset (a damaged or newer store reads as empty; it never throws). */
export function loadPresets(store: Store | null = safeStorage()): Preset[] {
  try {
    const doc = JSON.parse(store?.getItem(PRESETS_KEY) ?? "null") as { v?: number; presets?: unknown[] } | null;
    if (!doc || doc.v !== 1 || !Array.isArray(doc.presets)) return [];
    return doc.presets.filter(isPreset);
  } catch {
    return [];
  }
}

/** Writes the list; false when the browser refuses (private mode, full). */
export function savePresets(presets: readonly Preset[], store: Store | null = safeStorage()): boolean {
  try {
    if (!store) return false;
    store.setItem(PRESETS_KEY, JSON.stringify({ v: 1, presets }));
    return true;
  } catch {
    return false;
  }
}

/** The list with `preset` added (a same-id preset is replaced), or null when full. */
export function withPreset(list: readonly Preset[], preset: Preset): Preset[] | null {
  const rest = list.filter((p) => p.id !== preset.id);
  return rest.length >= MAX_PRESETS ? null : [...rest, preset];
}

/** The list with preset `id` renamed (trimmed, at most 60 characters); the list as it was when the name is empty or the id is unknown. */
export function renamedPreset(list: readonly Preset[], id: string, name: string): Preset[] {
  const n = name.trim().slice(0, 60);
  return n && list.some((p) => p.id === id) ? list.map((p) => (p.id === id ? { ...p, name: n } : p)) : [...list];
}

export const withoutPreset = (list: readonly Preset[], id: string): Preset[] => list.filter((p) => p.id !== id);

function safeStorage(): Store | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** Effects this device added last (lane R, FP4-7: the picker shows them first), newest first. Ids only; on this device only. */
export const RECENT_KEY = "overcut.effect-recent.v1";
export const MAX_RECENT = 6;

/** The recent list with `id` moved to the front, at most `MAX_RECENT` long. */
export function withRecent(list: readonly string[], id: string): string[] {
  return [id, ...list.filter((x) => x !== id)].slice(0, MAX_RECENT);
}

/** The recent effect ids (a damaged store reads as empty; it never throws). */
export function loadRecent(store: Store | null = safeStorage()): string[] {
  try {
    const v = JSON.parse(store?.getItem(RECENT_KEY) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
}

/** Puts `id` first in the stored recent list (best effort: a refusing browser keeps the old list). */
export function noteRecent(id: string, store: Store | null = safeStorage()): void {
  try { store?.setItem(RECENT_KEY, JSON.stringify(withRecent(loadRecent(store), id))); } catch { /* private mode: no recents */ }
}
