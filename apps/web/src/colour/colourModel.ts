/**
 * Pure logic of the Colour panel and the Looks browser (M4 T1-03 / T1-04, `docs/features/effects.md`). No React, no engine: tested in
 * `tests/unit/colour-model.test.ts`. A colour tool is an ordinary effect of category `colour`; a look is an effect of category `look` with one
 * `strength` value; "my looks" are presets tagged `look` in the same device-local store as the effect presets (`../effects/presets`).
 */
import type { Clip, EffectInstance, EffectManifest, Op } from "@app/engine-client";
import { MAX_EFFECTS, addEffectOp, defaultOf, newEffect, removeEffectOp, replaceWithPresetOps, setValueOp, slotsOf, type Preset } from "../effects/effectsModel";

export const COLOUR_CATEGORY = "colour";
export const LOOK_CATEGORY = "look";
/** Tag on a saved preset that makes it one of "my looks". */
export const LOOK_TAG = "look";

/** Effects of category `colour`, except those that read a LUT (`overcut.lut`): a LUT needs a file, so it belongs to LUT import (T1-08). */
export const colourTools = (catalog: readonly EffectManifest[]): EffectManifest[] =>
  catalog.filter((m) => m.kind === "effect" && m.category === COLOUR_CATEGORY && !m.params.some((p) => p.type === "lut"));
export const starterLooks = (catalog: readonly EffectManifest[]): EffectManifest[] => catalog.filter((m) => m.kind === "effect" && m.category === LOOK_CATEGORY);

const isLook = (e: EffectInstance, looks: readonly EffectManifest[]): boolean => looks.some((m) => m.id === e.effect);

/** The starter look on the clip (at most one: a look is one choice, not a pile) with its stack index. */
export function lookOnClip(clip: Pick<Clip, "effects">, looks: readonly EffectManifest[]): { effect: EffectInstance; index: number } | null {
  const effects = clip.effects ?? [];
  const index = effects.findIndex((e) => isLook(e, looks));
  const effect = effects[index];
  return effect ? { effect, index } : null;
}

/** The look's strength (0..1) as stored; an unreadable value reads as full. */
export function strengthOf(effect: EffectInstance): number {
  const v = effect.values?.[0]?.value;
  return typeof v === "number" && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1;
}

/**
 * Ops that put `look` on the clip at `strength`: it takes the place of the clip's current starter look (same position in the stack) or goes
 * last. Returns null when the stack is full and there is no look to replace.
 */
export function applyLookOps(clip: Pick<Clip, "id" | "effects">, look: EffectManifest, looks: readonly EffectManifest[], strength: number, id: string): Op[] | null {
  const have = lookOnClip(clip, looks);
  const e = newEffect(look, id);
  e.values = [{ value: Math.min(1, Math.max(0, strength)) }];
  if (have) return [removeEffectOp(clip.id, have.effect.id), addEffectOp(clip.id, e, have.index)];
  if ((clip.effects?.length ?? 0) >= MAX_EFFECTS) return null;
  return [addEffectOp(clip.id, e)];
}

export const lookStrengthOp = (clip: Pick<Clip, "id">, effect: EffectInstance, strength: number): Op => setValueOp(clip.id, effect.id, 0, { value: Math.min(1, Math.max(0, strength)) });
export const removeLookOps = (clip: Pick<Clip, "id" | "effects">, looks: readonly EffectManifest[]): Op[] => {
  const have = lookOnClip(clip, looks);
  return have ? [removeEffectOp(clip.id, have.effect.id)] : [];
};

/** Saved presets that are "my looks". */
export const myLooks = (presets: readonly Preset[]): Preset[] => presets.filter((p) => p.tag === LOOK_TAG);

/** Colour tools currently on the clip, in stack order, each with its manifest. */
export function colourOnClip(clip: Pick<Clip, "effects">, tools: readonly EffectManifest[]): { effect: EffectInstance; manifest: EffectManifest }[] {
  const out: { effect: EffectInstance; manifest: EffectManifest }[] = [];
  for (const e of clip.effects ?? []) {
    const manifest = tools.find((m) => m.id === e.effect);
    if (manifest) out.push({ effect: e, manifest });
  }
  return out;
}

/**
 * A saved look at `strength` (W2-5): 1 = the effects as saved, 0 = a clip with no change. An effect with a `strength` value (the starter looks)
 * scales that value; every other number (and each keyframe) moves from its manifest default toward the saved value, so a neutral set of values
 * is a no-op for colour tools. Switches and choices are kept as saved. A saved effect whose manifest is not in the catalogue is kept as it is.
 */
export function scaledPreset(preset: Preset, strength: number, catalog: readonly EffectManifest[]): Preset {
  const s = Math.min(1, Math.max(0, strength));
  const effects = preset.effects.map((e) => {
    const m = catalog.find((x) => x.id === e.effect);
    if (!m || s === 1) return e;
    const slots = slotsOf(m);
    const values = (e.values ?? []).map((a) => ({ ...a }));
    m.params.forEach((p, i) => {
      const at = slots[i]!;
      const base = defaultOf(p);
      const scale = (n: number, d: number) => (p.id === "strength" ? n * s : d + s * (n - d));
      if (p.type === "bool" || p.type === "choice" || p.type === "lut") return;
      base.forEach((d, k) => {
        const a = values[at + k];
        if (!a) return;
        values[at + k] = { ...a, value: scale(a.value, d), ...(a.keys ? { keys: a.keys.map((key) => ({ ...key, v: scale(key.v, d) })) } : {}) };
      });
    });
    return { ...e, values };
  });
  return { ...preset, effects };
}

/** Ops that replace the clip's stack with saved look `preset` at `strength`. */
export const savedLookOps = (clip: Pick<Clip, "id" | "effects">, preset: Preset, strength: number, catalog: readonly EffectManifest[], newId: () => string): Op[] =>
  replaceWithPresetOps(clip, scaledPreset(preset, strength, catalog), newId);

/**
 * EP-16: the four corrections people reach for most, as sliders always at the top of Colour (CapCut's Adjust): each moves the first value of
 * an ordinary colour tool, added on the first move. `span` is the slider's reach either side of 0 (Exposure's manifest allows 4 stops; a
 * "Brightness" slider that far is unusable, so it reaches 1.5). The rest of each tool (gamma, pivot, vibrance, tint) is one tap away.
 */
export const QUICK_TOOLS: readonly { id: string; label: string; span: number }[] = [
  { id: "overcut.colour-exposure", label: "colour.quick.brightness", span: 1.5 },
  { id: "overcut.colour-contrast", label: "colour.quick.contrast", span: 1 },
  { id: "overcut.colour-saturation", label: "colour.quick.saturation", span: 1 },
  { id: "overcut.colour-temperature", label: "colour.quick.warmth", span: 1 },
];
export const isQuickTool = (id: string): boolean => QUICK_TOOLS.some((q) => q.id === id);

/** The quick slider's position, -100..100, for a tool's first value (absent tool = 0). */
export const quickPos = (value: number, span: number): number => Math.round(Math.max(-1, Math.min(1, value / span)) * 100);

/** One quick slider move: sets the tool's first value, or adds the tool with it (`have` = its instance on the clip, or the one this gesture added). */
export function quickOp(clip: Pick<Clip, "id">, m: EffectManifest, have: EffectInstance | { id: string } | null, pos: number, span: number, id: string): Op {
  const value = Math.round((Math.max(-100, Math.min(100, pos)) / 100) * span * 1000) / 1000;
  if (have) return setValueOp(clip.id, have.id, 0, { value });
  const e = newEffect(m, id);
  return addEffectOp(clip.id, { ...e, values: [{ value }, ...(e.values ?? []).slice(1)] });
}

/** EP-16: starter looks grouped as people ask for them ("warmer", "colder", "black and white"), instead of alphabetical. */
export const LOOK_GROUPS = ["warm", "cool", "mono", "film", "bright"] as const;
export type LookGroup = (typeof LOOK_GROUPS)[number];
const GROUP_OF: Record<string, LookGroup> = {
  "overcut.look-warm-film": "warm", "overcut.look-golden-hour": "warm", "overcut.look-sunset-glow": "warm", "overcut.look-autumn": "warm", "overcut.look-dusty-rose": "warm",
  "overcut.look-cool-night": "cool", "overcut.look-cold-steel": "cool", "overcut.look-moody-green": "cool", "overcut.look-neon-night": "cool",
  "overcut.look-noir": "mono", "overcut.look-silver": "mono", "overcut.look-sepia": "mono",
  "overcut.look-teal-orange": "film", "overcut.look-faded-vintage": "film", "overcut.look-matte": "film", "overcut.look-bleach-bypass": "film", "overcut.look-cross-process": "film",
  "overcut.look-vivid-pop": "bright", "overcut.look-clean-bright": "bright", "overcut.look-pastel-dream": "bright",
};
/** A look's group; a look this list does not know (a new one) goes with Film. */
export const lookGroup = (id: string): LookGroup => GROUP_OF[id] ?? "film";
/** Looks in group order (Warm first), the catalogue order kept inside a group; `only` keeps one group. */
export function groupedLooks(looks: readonly EffectManifest[], only: LookGroup | null = null): EffectManifest[] {
  const rank = (m: EffectManifest) => LOOK_GROUPS.indexOf(lookGroup(m.id));
  return looks.map((m, i) => ({ m, i })).filter(({ m }) => only === null || lookGroup(m.id) === only).sort((a, b) => rank(a.m) - rank(b.m) || a.i - b.i).map(({ m }) => m);
}

/** Lane R (M5A-2): one batch (one undo step) that puts `look` at `strength` on every clip, each replacing its own look; a clip with a full stack is skipped. */
export function lookToClipsOps(clips: readonly Pick<Clip, "id" | "effects">[], look: EffectManifest, looks: readonly EffectManifest[], strength: number, newId: () => string): Op[] {
  return clips.flatMap((c) => applyLookOps(c, look, looks, strength, newId()) ?? []);
}
