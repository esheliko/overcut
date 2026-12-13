/** The phone's bottom tool strip (UX r14): which tools it offers for what is selected. Pure; the view is `ToolStrip.tsx`. */

/** Asks the shell to show a Details tab for the selected clip: the toolbar's Speed and Crop, the phone strip's Edit tools. `focus: "crop"` also puts the cursor on the first crop field. */
export const DETAILS_EVENT = "overcut:details";
export interface DetailsRequest { tab: "video" | "audio" | "speed" | "text"; focus?: "crop" }
let pending: DetailsRequest | null = null;
/** Ask for a Details tab. The panel may not be on screen yet (a phone sheet that is closed), so the request also waits for it: `takeDetailsRequest`. */
export function requestDetails(d: DetailsRequest): void { pending = d; window.dispatchEvent(new CustomEvent(DETAILS_EVENT, { detail: d })); }
/** The request nobody has shown yet (the panel took it when it mounted), once. */
export function takeDetailsRequest(): DetailsRequest | null { const d = pending; pending = null; return d; }

/** Names from `icons.tsx` (this file stays free of the React icon module so the unit tests can load it; the strip checks the names at compile time). */
export type StripIcon = "media" | "text" | "captions" | "overlay" | "split" | "canvas" | "edit" | "chevronLeft" | "speed" | "crop" | "duplicate" | "trash" | "unlink" | "link" | "keyframe" | "film" | "toolRoll" | "audio" | "mic" | "effects" | "activity";
export type StripId = "media" | "text" | "captions" | "audio" | "record" | "effects" | "overlay" | "split" | "canvas" | "edit" | "back" | "speed" | "crop" | "duplicate" | "delete" | "detach" | "attach" | "group" | "ungroup" | "keyframe" | "replace" | "extend" | "volume" | "beats";
export interface StripTool { id: StripId; icon: StripIcon; /** i18n key of the visible label (and the accessible name). */ label: string; /** i18n key of a shorter visible text when the label is long (the accessible name stays the full label). */ short?: string; /** A narrow slot (52 px) with a small label: the full label stays the accessible name and the tooltip. */ compact?: boolean; /** Registry id of the shortcut, when it has one (the tooltip shows it). */ key?: string }

const T: Record<StripId, StripTool> = {
  media: { id: "media", icon: "media", label: "tool.media.label" },
  text: { id: "text", icon: "text", label: "tool.text.label", short: "strip.text" },
  // M3 T1-02: auto captions (`docs/features/captions.md`) in a sheet.
  captions: { id: "captions", icon: "captions", label: "tool.captions.label" },
  // M3 AU-02: the mixer (one strip per audio track, `docs/features/mixer.md`) in a sheet.
  audio: { id: "audio", icon: "audio", label: "tool.audio.label" },
  // M3 T2-05: record a voice-over (`docs/features/voice-over.md`) in a sheet; the shortcut starts and stops it.
  record: { id: "record", icon: "mic", label: "tool.record.label", key: "record.voiceOver" },
  // M4 UX-2: effects, transitions and looks, one sheet with three tabs (the journeys audit: nothing on the strip led there).
  effects: { id: "effects", icon: "effects", label: "tool.effects.label" },
  overlay: { id: "overlay", icon: "overlay", label: "timeline.addMedia.overlay", short: "timeline.addMedia.overlay.short" },
  split: { id: "split", icon: "split", label: "timeline.split", short: "strip.split", key: "edit.split" },
  canvas: { id: "canvas", icon: "canvas", label: "strip.canvas" },
  edit: { id: "edit", icon: "edit", label: "tool.edit.label" },
  // W1A-4: "‹ Tools", not a bare chevron, so the way back to Media, Audio, Text and Captions is visible while a clip is selected (two taps to Text).
  back: { id: "back", icon: "chevronLeft", label: "strip.back", short: "strip.back.short", compact: true },
  speed: { id: "speed", icon: "speed", label: "timeline.speed" },
  crop: { id: "crop", icon: "crop", label: "timeline.crop" },
  duplicate: { id: "duplicate", icon: "duplicate", label: "timeline.duplicate", key: "edit.duplicate" },
  delete: { id: "delete", icon: "trash", label: "timeline.delete", key: "edit.delete" },
  detach: { id: "detach", icon: "unlink", label: "timeline.detachAudio", short: "strip.detach", key: "clip.detachAudio" },
  attach: { id: "attach", icon: "link", label: "timeline.attachAudio", short: "strip.attach" },
  group: { id: "group", icon: "link", label: "cmd.clip.group", short: "strip.group", key: "clip.group" },
  ungroup: { id: "ungroup", icon: "unlink", label: "cmd.clip.ungroup", short: "strip.ungroup", key: "clip.ungroup" },
  keyframe: { id: "keyframe", icon: "keyframe", label: "strip.keyframe", key: "clip.keyframeAtPlayhead" },
  // Classic edits (T2-03): the selected clip's media swapped (a picker of the library), its nearest edge to the playhead. Insert and overwrite
  // are in a library card's menu (a long press on the phone).
  replace: { id: "replace", icon: "film", label: "timeline.replaceWith", short: "strip.replace" },
  extend: { id: "extend", icon: "toolRoll", label: "timeline.extendEdit", short: "strip.extend", key: "edit.extend" },
  // M3 B-01: the sound's Volume and fades in one tap (the Details Audio tab), like CapCut's Volume button; "Edit" then a drag was 4-5 steps.
  volume: { id: "volume", icon: "audio", label: "strip.volume.label", short: "strip.volume" },
  // Audit 6 (N2: "nothing helps me cut to the song"): CapCut's Beats on the selected music; beat detection was only in the timeline's More menu.
  beats: { id: "beats", icon: "activity", label: "cmd.marker.detectBeats", short: "strip.beats", key: "marker.detectBeats" },
};

/** Nothing selected: the global tools. A clip selected: a compact way back, then the tools of that clip. Edit is in both (it is the Details sheet). */
/** `detach`: the selection holds a video picture (T2-02; defaults to `linked`); `attach`: it is one picture and one sound of the same file that are not linked. */
/** `group`: the selection can become one group; `grouped`: it holds a grouped clip (T2-01). */
/** `sound`: one clip with sound is selected (a sound, or a picture with its linked sound): Volume follows Delete (M3 B-01, BP-3). */
/** `picture`: the selection holds a picture or a title (M4 UX-2: Effects is offered for those; absent = true). */
/** `still`: the selection is a photo (audit 6, N17: Speed was offered greyed out); `picture === false` with `sound`: only sound is selected, so Crop
 *  and Effects are not offered and Beats is (N2, D13). */
export function stripTools(sel: { count: number; linked: boolean; overlay: boolean; detach?: boolean; attach?: boolean; group?: boolean; grouped?: boolean; sound?: boolean; picture?: boolean; still?: boolean }): StripTool[] {
  // Full UX pass: Voice-over opens from Audio (its first two buttons are Add music and Voice-over), like CapCut; one entry fewer to scroll past.
  if (sel.count === 0) return [T.media, T.audio, T.text, T.effects, T.captions, ...(sel.overlay ? [T.overlay] : []), T.split, T.canvas, T.edit];
  // Most-used first (UX r15 PHONE-6): Split and Delete are in the first visible slots; Back is a compact chevron, not a full slot.
  // M4 UX-2: Effects right after the edits, in the first screenful at 360 px.
  const pic = sel.picture !== false, onlySound = !pic && !!sel.sound;
  return [T.back, T.split, T.delete, ...(sel.sound ? [T.volume] : []), ...(onlySound && sel.count === 1 ? [T.beats] : []), ...(pic ? [T.effects] : []), ...(sel.still ? [] : [T.speed]), T.edit, ...(pic ? [T.crop] : []), T.duplicate, T.replace, T.extend, ...((sel.detach ?? sel.linked) ? [T.detach] : []), ...(sel.attach ? [T.attach] : []), ...(sel.group ? [T.group] : []), ...(sel.grouped ? [T.ungroup] : []), T.keyframe];
}
