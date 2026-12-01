/**
 * Copy and paste of keyframes (M2-048 rest, `docs/features/keyframes.md`). Copy takes the selected keys of one property (or all of them) with times
 * relative to the first copied key; paste writes them onto any clip's property starting at the playhead, as one `batch` = one undo step.
 * Pure: no DOM, no store (the graph keeps the copied keys in `keyClipboard`). Tested in `tests/unit/keyframe-graph.test.ts`.
 */
import type { ClipTransform, Keyframe, Op, TransformProp } from "@app/engine-client";

/** One graph property: what the inspector calls a field. `scale_x` is the uniform scale (both axes, like the inspector's field). */
export type GraphField = "position_x" | "position_y" | "scale_x" | "rotation" | "opacity" | "crop_left" | "crop_top" | "crop_right" | "crop_bottom";
export const GRAPH_FIELDS: readonly GraphField[] = ["position_x", "position_y", "scale_x", "rotation", "opacity", "crop_left", "crop_top", "crop_right", "crop_bottom"];
/** The transform props one field writes (scale keys both axes together). */
export const propsOfField = (f: GraphField): readonly TransformProp[] => (f === "scale_x" ? ["scale_x", "scale_y"] : [f]);
/** The values the engine accepts for each field (the static ranges of `rangeOf`; opposite crop edges are checked by the engine). */
export const FIELD_RANGE: Readonly<Record<GraphField, readonly [number, number]>> = {
  position_x: [-5, 5],
  position_y: [-5, 5],
  scale_x: [0.01, 20],
  rotation: [-3600, 3600],
  opacity: [0, 1],
  crop_left: [0, 0.95],
  crop_top: [0, 0.95],
  crop_right: [0, 0.95],
  crop_bottom: [0, 0.95],
};

export interface KeyClipboard {
  /** The field the keys came from (paste can target another one). */
  field: GraphField;
  /** Keys with `t` relative to the first copied key (so the first is at 0), ascending. */
  keys: Keyframe[];
}

/** The keys of `field` at the times in `pick` (all keys when `pick` is empty or absent), re-based to start at 0. Null when there is nothing to copy. */
export function copyKeys(tr: ClipTransform | undefined, field: GraphField, pick?: ReadonlySet<number>): KeyClipboard | null {
  const all = tr?.[field]?.keys ?? [];
  const keys = pick && pick.size > 0 ? all.filter((k) => pick.has(k.t)) : all;
  const first = keys[0];
  if (!first) return null;
  return { field, keys: keys.map((k) => ({ t: k.t - first.t, v: k.v, easing: k.easing ?? { kind: "linear" } })) };
}

/**
 * The ops that paste `cb` onto `field` of clip `clip` with its first key at clip-relative `at` ticks: one `set_keyframe` per key and prop (a key
 * already at that time is replaced), values clamped to the target field's range, keys that would fall outside [0, `duration`] left out. The
 * whole paste is one `batch`, so it is one undo step and an error anywhere in it changes nothing. Null when no key lands on the clip.
 */
export function pasteKeyOps(clip: string, field: GraphField, cb: KeyClipboard, at: number, duration: number): Op | null {
  const [lo, hi] = FIELD_RANGE[field];
  const ops: Op[] = [];
  for (const k of cb.keys) {
    const t = Math.round(at + k.t);
    if (t < 0 || t > duration) continue;
    const v = Math.min(hi, Math.max(lo, k.v));
    for (const prop of propsOfField(field)) ops.push({ op: "set_keyframe", clip, prop, key: { t, v, easing: k.easing ?? { kind: "linear" } } });
  }
  return ops.length ? { op: "batch", ops } : null;
}
