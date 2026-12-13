/**
 * Pure logic of the Effects panel (M4 T1-01 / T1-02, `docs/features/effects.md`): the flat value list of a manifest, the ops that edit a clip's
 * stack, keyframes on single values, and presets. No React, no engine: tested in `tests/unit/effects-model.test.ts`.
 */
import type { Animated, Clip, ClipTransition, Easing, EffectInstance, EffectManifest, EffectParam, Keyframe, Op, Project } from "@app/engine-client";
import type { Easing as PickerEasing, TransitionChoice } from "../transitions/model";

/** Numbers one parameter takes in the flat value list (a colour is r, g, b, a; a point x, y; a LUT none: it is data the renderer holds). */
export function valueLen(type: EffectParam["type"]): number {
  return type === "colour" ? 4 : type === "point" ? 2 : type === "lut" ? 0 : 1;
}

/** Index in the flat list of each parameter's first number. */
export function slotsOf(m: Pick<EffectManifest, "params">): number[] {
  const out: number[] = [];
  let n = 0;
  for (const p of m.params) {
    out.push(n);
    n += valueLen(p.type);
  }
  return out;
}

/** `#rrggbb[aa]` (sRGB) -> [r, g, b, a] in 0..1. Anything unreadable is opaque black. */
export function parseColour(hex: string): [number, number, number, number] {
  const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(hex);
  if (!m) return [0, 0, 0, 1];
  const n = parseInt(m[1]!, 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, m[2] ? parseInt(m[2], 16) / 255 : 1];
}

/** [r, g, b] in 0..1 -> `#rrggbb`. */
export function colourHex(r: number, g: number, b: number): string {
  const h = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0");
  return `#${h(r)}${h(g)}${h(b)}`;
}

/** One parameter's default as numbers in the flat list. */
export function defaultOf(p: EffectParam): number[] {
  switch (p.type) {
    case "colour": return parseColour(String(p.default));
    case "point": return Array.isArray(p.default) ? [p.default[0], p.default[1]] : [0.5, 0.5];
    case "bool": return [p.default ? 1 : 0];
    case "choice": return [Math.max(0, (p.options ?? []).findIndex((o) => o.id === p.default))];
    case "lut": return [];
    default: return [typeof p.default === "number" ? p.default : 0];
  }
}

/** The whole flat list of defaults. */
export function defaultValues(m: Pick<EffectManifest, "params">): number[] {
  return m.params.flatMap(defaultOf);
}

/** A new effect with plain defaults. `id` is a fresh effect id (the host makes it). */
export function newEffect(m: EffectManifest, id: string): EffectInstance {
  return { id, effect: m.id, version: m.version, values: defaultValues(m).map((value) => ({ value })) };
}

/**
 * Owner journeys 2026-12-13: the colour tools' plain defaults change nothing, so a first-timer who adds "Contrast" or "Saturation" from the
 * Effects catalogue saw no change at all and thought it was broken. Added from the catalogue they start at a clear, gentle setting instead
 * (the Colour tab's sliders still start from neutral, where the person moves them). Values by param id; anything not listed keeps its default.
 */
const STARTER: Record<string, Record<string, number | number[]>> = {
  "overcut.colour-contrast": { contrast: 0.25 },
  "overcut.colour-exposure": { exposure: 0.5 },
  "overcut.colour-saturation": { saturation: 0.35 },
  "overcut.colour-temperature": { temperature: 0.6 },
  "overcut.colour-tonal": { shadows: 0.35, highlights: -0.3 },
  "overcut.colour-hsl": { red_sat: 0.3, yellow_sat: 0.3, green_sat: 0.3, cyan_sat: 0.3, blue_sat: 0.3, magenta_sat: 0.3 },
  // M5F-14: the midtones move too (a warm tint and a lift), so the first pick changes most of the picture, not only its whites and blacks.
  "overcut.colour-wheels": { shadows: [0.4, 0.65, 1, 1], shadows_level: -0.05, mids: [1, 0.78, 0.55, 1], mids_level: 0.12, highs: [1, 0.75, 0.45, 1], highs_level: 0.05 },
  "overcut.curves": { m1: 0.27, m2: 0.73 },
};

/** A new effect as the Effects catalogue adds it: plain defaults, except that a colour tool starts at a visible setting (`STARTER`). */
export function newEffectFromCatalogue(m: EffectManifest, id: string): EffectInstance {
  const start = STARTER[m.id];
  if (!start) return newEffect(m, id);
  const values = m.params.flatMap((p) => {
    const v = start[p.id];
    return v === undefined ? defaultOf(p) : typeof v === "number" ? [v] : [...v];
  });
  return { id, effect: m.id, version: m.version, values: values.map((value) => ({ value })) };
}

/** The most effects the engine accepts on one clip (`app_model::MAX_EFFECTS`). */
export const MAX_EFFECTS = 32;

/** "After the last": the engine clamps `at` to the stack (a `usize`, 32 bits in WebAssembly, so not `MAX_SAFE_INTEGER`). */
const END = 1_000_000;
export const addEffectOp = (clip: string, effect: EffectInstance, at = END): Op => ({ op: "add_effect", clip, at, effect });
export const removeEffectOp = (clip: string, effect: string): Op => ({ op: "remove_effect", clip, effect });
export const moveEffectOp = (clip: string, effect: string, to: number): Op => ({ op: "move_effect", clip, effect, to });
export const enableEffectOp = (clip: string, effect: string, enabled: boolean): Op => ({ op: "set_effect_enabled", clip, effect, enabled });
export const setValueOp = (clip: string, effect: string, value: number, to: Animated): Op => ({ op: "set_effect_value", clip, effect, value, to });

/** Is there a key on `a` within `tol` ticks of clip-relative time `rel`? Returns it. */
export function keyAt(a: Animated | undefined, rel: number, tol: number): Keyframe | undefined {
  return a?.keys?.find((k) => Math.abs(k.t - rel) <= tol);
}

/** The value of `a` at clip-relative `rel` (linear between keys; the clip's own curves are evaluated by the engine, this only drives the field). */
export function valueAt(a: Animated, rel: number): number {
  const ks = a.keys;
  if (!ks?.length) return a.value;
  if (rel <= ks[0]!.t) return ks[0]!.v;
  const last = ks[ks.length - 1]!;
  if (rel >= last.t) return last.v;
  for (let i = 1; i < ks.length; i++) {
    const k1 = ks[i]!;
    if (rel > k1.t) continue;
    const k0 = ks[i - 1]!;
    if (k0.easing?.kind === "hold") return k0.v;
    const x = (rel - k0.t) / (k1.t - k0.t);
    return k0.v * (1 - x) + k1.v * x; // the display reads linear; the render uses the key's easing
  }
  return last.v;
}

const LINEAR: Easing = { kind: "linear" };

/** `a` with a key at `rel` holding `v` (replaces the key there, else inserts in order). The static value follows so a clip without the keys still reads it. */
export function withKey(a: Animated, rel: number, v: number, easing: Easing = LINEAR): Animated {
  const keys = (a.keys ?? []).filter((k) => k.t !== rel);
  const at = (a.keys ?? []).find((k) => k.t === rel);
  keys.push({ t: rel, v, easing: at?.easing ?? easing });
  keys.sort((x, y) => x.t - y.t);
  return { value: a.value, keys };
}

/** `a` without the key at `rel`. Dropping the last key keeps the value it had there, so the number does not jump. */
export function withoutKey(a: Animated, rel: number): Animated {
  const keys = (a.keys ?? []).filter((k) => k.t !== rel);
  if (keys.length > 0) return { value: a.value, keys };
  return { value: valueAt(a, rel) };
}

/**
 * What typing a number does: on an animated value it writes the key at the playhead (so the animation follows the edit), on a plain one it
 * sets the value. `rel` is clip-relative ticks, `tol` half a frame.
 */
export function editedValue(a: Animated, v: number, rel: number, tol: number): Animated {
  if (!a.keys?.length) return { value: v };
  const near = keyAt(a, rel, tol);
  return withKey(a, near ? near.t : Math.round(rel), v);
}

/** The diamond: add a key holding the current value at the playhead, or remove the key there. */
export function toggledKey(a: Animated, rel: number, tol: number): Animated {
  const near = keyAt(a, rel, tol);
  if (near) return withoutKey(a, near.t);
  return withKey(a, Math.round(rel), valueAt(a, rel));
}

/** A saved stack: effects without their ids (ids are made when it is applied), plus the name the person gave it. */
export interface Preset {
  /** Stable id (a look, T1-04, keeps its own). */
  id: string;
  name: string;
  /** Free tag so other features (looks) keep their presets apart from the effect stacks. */
  tag?: string;
  effects: Omit<EffectInstance, "id">[];
  /** Optional transition (a preset may be a whole "style"). */
  transition?: ClipTransition;
}

/** A preset made from a clip's current stack (keyframes included, clip-relative). */
export function presetOf(clip: Pick<Clip, "effects">, id: string, name: string, tag?: string): Preset {
  const effects = (clip.effects ?? []).map((e) => {
    const copy: Partial<EffectInstance> = structuredClone(e);
    delete copy.id;
    return copy as Omit<EffectInstance, "id">;
  });
  return { id, name: name.trim(), ...(tag ? { tag } : {}), effects };
}

/** Ops that put a preset's effects on `clip` after its own stack, with fresh ids from `newId`. Stops at the stack limit. */
export function applyPresetOps(clip: Pick<Clip, "id" | "effects">, preset: Preset, newId: () => string): Op[] {
  const have = clip.effects?.length ?? 0;
  const room = Math.max(0, MAX_EFFECTS - have);
  return preset.effects.slice(0, room).map((e) => addEffectOp(clip.id, { ...structuredClone(e), id: newId() }));
}

/** Ops that replace a clip's whole stack by the preset's (a look is one choice, not a pile). */
export function replaceWithPresetOps(clip: Pick<Clip, "id" | "effects">, preset: Preset, newId: () => string): Op[] {
  const removes = (clip.effects ?? []).map((e) => removeEffectOp(clip.id, e.id));
  return [...removes, ...applyPresetOps({ id: clip.id, effects: [] }, preset, newId)];
}

const TICKS = 705_600_000;
const CURVES: Record<Exclude<PickerEasing, "linear">, Easing> = {
  "ease-in": { kind: "bezier", x1: 0.42, y1: 0, x2: 1, y2: 1 },
  "ease-out": { kind: "bezier", x1: 0, y1: 0, x2: 0.58, y2: 1 },
  "ease-in-out": { kind: "bezier", x1: 0.42, y1: 0, x2: 0.58, y2: 1 },
};

/** The picker's named easing as the engine's curve. */
export const easingOfPicker = (e: PickerEasing): Easing => (e === "linear" ? { kind: "linear" } : CURVES[e]);

/** The picker's name for a stored curve (anything it did not make reads as ease-in-out, the picker's default). */
export function pickerEasingOf(e: Easing | undefined): PickerEasing {
  if (!e || e.kind === "linear") return "linear";
  if (e.kind === "bezier") for (const [name, c] of Object.entries(CURVES)) if (c.kind === "bezier" && c.x1 === e.x1 && c.y1 === e.y1 && c.x2 === e.x2 && c.y2 === e.y2) return name as PickerEasing;
  return "ease-in-out";
}

/** The clip before `clip` on its track when it touches it (the outgoing picture of a transition across a cut), else null. */
export function touchingBefore(project: Project | null, clip: Pick<Clip, "id">): Clip | null {
  for (const tr of project?.sequences[0]?.tracks ?? []) {
    const i = tr.clips.findIndex((c) => c.id === clip.id);
    if (i < 0) continue;
    const prev = tr.clips[i - 1];
    const here = tr.clips[i]!;
    return prev && !prev.text && prev.start + prev.duration === here.start ? prev : null;
  }
  return null;
}

/**
 * Ticks the clip before `clip` can still be read past its end (its handle) when `clip` touches it; `Infinity` when it can be read for ever (a still,
 * a freeze frame, unknown length) and for a transition over a clip below (no cut). A longer transition still works: past the handle the engine holds
 * that clip's edge frame (M4 UX-1, `held_frame` in `crates/timeline/src/evaluate.rs`); the panel only says so.
 */
export function cutHandleTicks(project: Project | null, clip: Pick<Clip, "id">): number {
  const prev = touchingBefore(project, clip);
  if (!prev) return Infinity;
  const num = prev.speed?.num ?? 1;
  if (num === 0) return Infinity;
  const total = project?.media.find((m) => m.id === prev.media)?.duration;
  if (total === undefined || total === null) return Infinity;
  const read = Math.floor((prev.duration * num) / (prev.speed?.den ?? 1));
  const left = prev.reverse ? -(prev.source_in + read) : total - (prev.source_in + read);
  return Math.max(0, Math.floor((left * (prev.speed?.den ?? 1)) / num));
}

/** The clip right after `clip` on its track, touching it (a cut where `clip` is the outgoing side), or null. Titles are left out like `touchingBefore`. */
export function touchingAfter(project: Project | null, clip: Pick<Clip, "id">): Clip | null {
  for (const tr of project?.sequences[0]?.tracks ?? []) {
    if (tr.kind !== "video") continue;
    const i = tr.clips.findIndex((c) => c.id === clip.id);
    if (i < 0) continue;
    const here = tr.clips[i]!, next = tr.clips[i + 1];
    return next && !next.text && !here.text && here.start + here.duration === next.start ? next : null;
  }
  return null;
}

/** What the picker chose as the clip's stored transition: whole ticks, at least 1, at most the clip (no handle limit since M4 UX-1: the engine holds the edge frame). */
export function transitionOfChoice(c: TransitionChoice, clipDuration: number): ClipTransition {
  const ticks = Math.max(1, Math.min(clipDuration, Math.round(c.duration * TICKS)));
  return { effect: c.id, version: c.version, duration: ticks, easing: easingOfPicker(c.easing), values: c.values.map((value) => ({ value })) };
}

/** A stored transition as the picker's starting choice. */
export function choiceOfTransition(t: ClipTransition): TransitionChoice {
  return { id: t.effect, version: t.version, values: (t.values ?? []).map((v) => v.value), duration: t.duration / TICKS, easing: pickerEasingOf(t.easing) };
}

/** The effect manifests (not transitions) grouped by their `category`, groups and members in catalogue order of first appearance, "look" last. */
export function groupByCategory<T extends { kind: string; category: string }>(catalog: readonly T[]): { category: string; items: T[] }[] {
  const groups = new Map<string, T[]>();
  for (const m of catalog) {
    if (m.kind !== "effect" || m.category === "mask") continue; // masks are drawn by the Masks section, not picked as effects
    const list = groups.get(m.category);
    if (list) list.push(m); else groups.set(m.category, [m]);
  }
  return [...groups].map(([category, items]) => ({ category, items })).sort((a, b) => Number(a.category === "look") - Number(b.category === "look"));
}

/**
 * The effect picker's search (M4 UX-2): every typed word must appear (any order, any case) in the effect's name, description, category id or the
 * category's shown name (`catName`), so "green", "blur sharpen" or "look" all find something. `category` null = all.
 */
export function filterEffects<T extends { kind: string; category: string; name: string; description?: string | null }>(catalog: readonly T[], category: string | null, query: string, catName: (c: string) => string = (c) => c): T[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return catalog.filter((m) => {
    if (m.kind !== "effect" || (category !== null && m.category !== category)) return false;
    const text = `${m.name} ${m.description ?? ""} ${m.category} ${catName(m.category)}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/** One batch (one undo step) that adds the effect to every clip that still has room; each clip gets its own instance id. */
export function addToClipsOps(clips: readonly Pick<Clip, "id" | "effects">[], m: EffectManifest, newId: () => string): Op[] {
  return clips.filter((c) => (c.effects?.length ?? 0) < MAX_EFFECTS).map((c) => addEffectOp(c.id, newEffectFromCatalogue(m, newId())));
}

/** One batch that gives every clip the preset's stack in place of its own (UX-7: applying twice must not pile the stack up twice). */
export function presetToClipsOps(clips: readonly Pick<Clip, "id" | "effects">[], preset: Preset, newId: () => string): Op[] {
  return clips.flatMap((c) => replaceWithPresetOps(c, preset, newId));
}

/** The effects "Copy effects" holds: a preset-shaped copy of the clip's stack (keyframes included), or null when the clip has none. */
export function copiedEffects(clip: Pick<Clip, "effects">): Preset | null {
  return (clip.effects?.length ?? 0) === 0 ? null : presetOf(clip, "copied", "copied");
}

/** One batch that takes every effect off every clip. */
export function clearClipsOps(clips: readonly Pick<Clip, "id" | "effects">[]): Op[] {
  return clips.flatMap((c) => (c.effects ?? []).map((e) => removeEffectOp(c.id, e.id)));
}

/**
 * M4 drawer rethink: what a newcomer looks for first (sim8: the catalogue opened on blurs; looks hid under Colour). Ids the catalogue lacks are
 * skipped, so an older engine still works.
 */
export const POPULAR_EFFECTS: readonly string[] = [
  "overcut.look-noir", "overcut.look-faded-vintage", "overcut.look-warm-film", "overcut.look-teal-orange", "overcut.look-vivid-pop",
  "overcut.blur-gaussian", "overcut.vignette", "overcut.digital-glitch", "overcut.vhs", "overcut.grain", "overcut.old-film", "overcut.zoom-pulse",
];
/** Category order in the catalogue and its chips: the friendly ones first, the technical ones (key, distort) last; unknown ones after them. */
export const CATEGORY_ORDER: readonly string[] = ["look", "colour", "retro", "glitch", "blur", "light", "stylize", "motion", "distort", "key", "basic"];
const rank = (c: string) => { const i = CATEGORY_ORDER.indexOf(c); return i < 0 ? CATEGORY_ORDER.length : i; };

/**
 * The picker's groups. Nothing typed and no chip: a "popular" group first, then every category in `CATEGORY_ORDER` without the popular ones (each
 * effect shows once, so its `fx-pick-<id>` stays unique). The "popular" chip: that group alone. A category chip or a search: as `filterEffects`.
 */
export function pickerGroups<T extends { id: string; kind: string; category: string; name: string; description?: string | null }>(catalog: readonly T[], category: string | null, query: string, catName: (c: string) => string = (c) => c): { category: string; items: T[] }[] {
  const byRank = (g: { category: string; items: T[] }[]) => [...g].sort((a, b) => rank(a.category) - rank(b.category));
  const searching = query.trim() !== "";
  if (searching || (category !== null && category !== "popular")) return byRank(groupByCategory(filterEffects(catalog, category === "popular" ? null : category, query, catName)));
  const popular = POPULAR_EFFECTS.flatMap((id) => catalog.filter((m) => m.id === id && m.kind === "effect"));
  const head = popular.length ? [{ category: "popular", items: popular }] : [];
  if (category === "popular") return head;
  const taken = new Set(popular.map((m) => m.id));
  return [...head, ...byRank(groupByCategory(catalog.filter((m) => !taken.has(m.id))))];
}

/** Lane R (M5A-2): the clips "Apply to all" reaches: every picture clip on a video track (titles and adjustment layers keep their own look). */
export function pictureClips(project: Project | null): Clip[] {
  return (project?.sequences[0]?.tracks ?? []).filter((tr) => tr.kind === "video").flatMap((tr) => tr.clips.filter((c) => !c.text && !c.adjustment));
}

/** One batch that copies one effect (values and keyframes as they are) onto every other clip that has room, each with its own instance id. */
export function effectToClipsOps(clips: readonly Pick<Clip, "id" | "effects">[], from: { id: string; effect: EffectInstance }, newId: () => string): Op[] {
  return clips.filter((c) => c.id !== from.id && (c.effects?.length ?? 0) < MAX_EFFECTS).map((c) => addEffectOp(c.id, { ...structuredClone(from.effect), id: newId() }));
}

/** The clips that start at a cut (a clip right after another on its track): where "Apply to all cuts" puts the transition. */
export function cutClips(project: Project | null): Clip[] {
  return pictureClips(project).filter((c) => touchingBefore(project, c) !== null);
}

/** One batch that gives every cut the chosen transition (its length kept within the clip it leads into). */
export function transitionToCutsOps(project: Project | null, choice: TransitionChoice): Op[] {
  return cutClips(project).map((c): Op => ({ op: "set_clip_transition", clip: c.id, transition: transitionOfChoice(choice, c.duration) }));
}
