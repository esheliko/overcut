/**
 * What the History list and the Undo / Redo controls call a step (M2.1-UX-34 h, audit A-16): never just "Edit".
 * A timeline command names its step from what it said (`SAY_LABELS`); an edit made without a name (adding a clip or an overlay track from the
 * Media panel, a relink) is named from its operations (`OP_LABELS`, one entry per operation kind, so a new kind cannot be left unnamed).
 * Values are i18n keys (en/timeline.json).
 */
import type { Op } from "@app/engine-client";
import { TRACK_SAY_KEYS } from "./tracks";

/** The timeline's spoken result of a command -> the name of its history step. */
export const SAY_LABELS: Readonly<Record<string, string>> = {
  "timeline.say.beats.found": "timeline.label.beats", "timeline.say.beats.cut": "timeline.label.beatCut", "timeline.say.beats.cutShort": "timeline.label.beatCut",
  "timeline.say.beats.cleared": "timeline.label.beatsCleared", "timeline.say.markers.cleared": "timeline.label.markersCleared",
  "timeline.say.split": "timeline.label.split", "timeline.say.deleted": "timeline.label.deleted", "timeline.say.moved": "timeline.label.moved",
  "timeline.say.nudged": "timeline.label.nudged", "timeline.say.trimmed": "timeline.label.trimmed", "timeline.say.duplicated": "timeline.label.duplicated",
  "timeline.say.cut": "timeline.label.cut", "timeline.say.unlinked": "timeline.label.unlinked", "timeline.say.detached": "timeline.label.detached",
  "timeline.say.attached": "timeline.label.attached", "timeline.say.linked": "timeline.label.linked", "timeline.say.pasted": "timeline.label.pasted",
  "timeline.say.timed": "timeline.label.timed", "timeline.say.laneMoved": "timeline.label.laneMoved", "timeline.say.volume": "timeline.label.volume",
  "timeline.say.fadeIn": "timeline.label.fade", "timeline.say.fadeOut": "timeline.label.fade", "timeline.say.rippled": "timeline.label.rippled",
  "timeline.say.rolled": "timeline.label.rolled", "timeline.say.slipped": "timeline.label.slipped", "timeline.say.slid": "timeline.label.slid",
  "timeline.say.rippleDeleted": "timeline.label.rippleDeleted", "timeline.say.gapClosed": "timeline.label.gapClosed", "timeline.say.fitted": "timeline.label.fitted",
  "timeline.say.replaced": "timeline.label.replaced", "timeline.say.inserted": "timeline.label.inserted", "timeline.say.overwritten": "timeline.label.overwritten",
  "timeline.say.extended": "timeline.label.extended", "timeline.say.track.added": "timeline.label.track.added", "timeline.say.track.removed": "timeline.label.track.removed",
  "timeline.say.track.moved": "timeline.label.track.edited", "timeline.say.track.renamed": "timeline.label.track.edited",
  "smart.say.scenes": "smart.label.scenes", "smart.say.silenceRemoved": "smart.label.silence", "smart.say.silenceSplit": "smart.label.silence", "smart.say.beat": "smart.label.beat",
  "timeline.say.grouped": "history.op.group", "timeline.say.ungrouped": "history.op.ungroup", "timeline.say.edited": "history.op.set_clip",
  ...Object.fromEntries(TRACK_SAY_KEYS.map((k) => [k, "timeline.label.track.edited"])),
};

/** Every operation kind -> the name of a step made of it. A `Record` over the union: a new kind fails the type check until it is named here. */
export const OP_LABELS: Readonly<Record<Exclude<Op["op"], "batch">, string>> = {
  insert_clip: "history.op.insert_clip", split: "history.op.split", trim_in: "history.op.trim", trim_out: "history.op.trim", move: "history.op.move",
  set_link: "history.op.set_link", set_clip_transform: "history.op.set_clip_transform", set_clip_audio: "history.op.set_clip_audio", add_effect: "history.op.add_effect", remove_effect: "history.op.remove_effect", move_effect: "history.op.move_effect", set_effect_value: "history.op.set_effect_value", set_effect_enabled: "history.op.set_effect_enabled", set_clip_transition: "history.op.set_clip_transition", set_clip_blend: "history.op.set_clip_blend", set_clip_ramp: "history.op.set_clip_ramp", add_mask: "history.op.add_mask", remove_mask: "history.op.remove_mask", move_mask: "history.op.move_mask", set_mask: "history.op.set_mask", set_effect_lut: "history.op.set_effect_lut", set_clip_text: "history.op.set_clip_text", set_subtitle_style: "history.op.set_subtitle_style",
  set_keyframe: "history.op.keyframe", move_keyframe: "history.op.keyframe", delete_keyframe: "history.op.keyframe", set_easing: "history.op.keyframe",
  delete: "history.op.delete", add_marker: "history.op.marker", move_marker: "history.op.marker", set_marker_props: "history.op.marker", delete_marker: "history.op.marker",
  set_range: "history.op.set_range", set_clip: "history.op.set_clip", set_clip_speed: "history.op.set_clip_speed", set_clip_reverse: "history.op.set_clip_speed",
  set_media: "history.op.media", set_media_tags: "history.op.media", add_media: "history.op.add_media", remove_media: "history.op.media", replace_media: "history.op.replace_media",
  set_sequence_format: "history.op.canvas", set_canvas: "history.op.canvas", set_background: "history.op.background",
  add_track: "history.op.add_track", remove_track: "history.op.remove_track", add_sequence: "history.op.add_sequence", remove_sequence: "history.op.remove_sequence", move_track: "history.op.track", set_track_props: "history.op.track",
  ripple_trim: "history.op.trim", roll: "history.op.trim", slip: "history.op.trim", slide: "history.op.move", ripple_delete: "history.op.delete", close_gap: "history.op.close_gap",
  insert_edit: "history.op.insert_clip", overwrite_edit: "history.op.insert_clip", extend_edit: "history.op.trim", reorder: "history.op.move",
  detach_audio: "history.op.detach_audio", attach_audio: "history.op.attach_audio", set_group: "history.op.group", group: "history.op.group", ungroup: "history.op.ungroup",
};

/** Kinds that only ride along with the edit that matters (a link set after a paste, a file note): they name a step only when nothing else is in it. */
const MINOR = new Set<Op["op"]>(["set_link", "set_media", "set_media_tags", "add_media"]);

const flat = (ops: readonly Op[], out: Op[] = []): Op[] => { for (const o of ops) { if (o.op === "batch") flat(o.ops, out); else out.push(o); } return out; };

/** The i18n key naming a step made of `ops`: the first operation that matters, else the first one; "history.op.other" for an empty list. */
export function opsLabelKey(ops: Op | readonly Op[]): string {
  const all = flat(Array.isArray(ops) ? ops : [ops as Op]);
  const main = all.find((o) => !MINOR.has(o.op)) ?? all[0];
  if (!main || main.op === "batch") return "history.op.other";
  return OP_LABELS[main.op];
}

/** FU-9 (lane L): the history step names in this device's local storage, one small record per project (names are short; a failed write is ignored). */
const LABELS_KEY = "overcut.history.";
export const localLabelStorage = (store: Pick<Storage, "getItem" | "setItem"> | undefined = typeof localStorage === "undefined" ? undefined : localStorage) => ({
  load(id: string): { undo: (string | null)[]; redo: (string | null)[] } | null {
    try {
      const v = JSON.parse(store?.getItem(LABELS_KEY + id) ?? "null") as { undo?: unknown; redo?: unknown } | null;
      const ok = (a: unknown): a is (string | null)[] => Array.isArray(a) && a.every((x) => x === null || typeof x === "string");
      return v && ok(v.undo) && ok(v.redo) ? { undo: v.undo, redo: v.redo } : null;
    } catch { return null; }
  },
  save(id: string, v: { undo: (string | null)[]; redo: (string | null)[] }): void {
    try { store?.setItem(LABELS_KEY + id, JSON.stringify({ undo: v.undo.slice(-500), redo: v.redo.slice(-500) })); } catch { /* quota: unnamed steps */ }
  },
});
