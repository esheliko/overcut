/** The phone's bottom tool strip (UX r14): which tools it offers for what is selected. Pure; the view is `ToolStrip.tsx`. */

/** Asks the shell to show a Details tab for the selected clip: the toolbar's Speed and Crop, the phone strip's Edit tools. `focus: "crop"` also puts the cursor on the first crop field. */
export const DETAILS_EVENT = "overcut:details";
/** `focus: "keyframe"` (M5 B0-18) brings the Transform keyframe control (its diamond, prev / next) into view and focuses it. */
export interface DetailsRequest { tab: "video" | "audio" | "speed" | "text"; focus?: "crop" | "keyframe" }
let pending: DetailsRequest | null = null;
/** Ask for a Details tab. The panel may not be on screen yet (a phone sheet that is closed), so the request also waits for it: `takeDetailsRequest`. */
export function requestDetails(d: DetailsRequest): void { pending = d; window.dispatchEvent(new CustomEvent(DETAILS_EVENT, { detail: d })); }
/** The request nobody has shown yet (the panel took it when it mounted), once. */
export function takeDetailsRequest(): DetailsRequest | null { const d = pending; pending = null; return d; }

/** Names from `icons.tsx` (this file stays free of the React icon module so the unit tests can load it; the strip checks the names at compile time). */
export type StripIcon = "media" | "text" | "captions" | "overlay" | "split" | "canvas" | "edit" | "chevronLeft" | "speed" | "crop" | "duplicate" | "trash" | "unlink" | "link" | "keyframe" | "film" | "toolRoll" | "audio" | "volume" | "mic" | "effects" | "activity" | "more" | "timing" | "blank";
export type StripId = "media" | "text" | "captions" | "audio" | "record" | "effects" | "overlay" | "split" | "canvas" | "edit" | "back" | "speed" | "crop" | "duplicate" | "delete" | "detach" | "attach" | "group" | "ungroup" | "keyframe" | "replace" | "extend" | "volume" | "beats" | "more" | "length" | "blank" | "spaceBefore" | "spaceAfter" | "scenes" | "silence" | "beatEdit";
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
  volume: { id: "volume", icon: "volume", label: "strip.volume.label", short: "strip.volume" },
  // Audit 6 (N2: "nothing helps me cut to the song"): CapCut's Beats on the selected music; beat detection was only in the timeline's More menu.
  beats: { id: "beats", icon: "activity", label: "cmd.marker.detectBeats", short: "strip.beats", key: "marker.detectBeats" },
  // M5 lane N (M5A-1, Rina 72: "nothing says shorter"): Length, seconds only, in a bar that takes the strip's place; the white ends still drag.
  length: { id: "length", icon: "timing", label: "strip.length.label", short: "strip.length" },
  // M5 B0-13: the clip's other tools, in one panel above the strip (the strip showed 5 of 12 and scrolled the rest out of sight).
  more: { id: "more", icon: "more", label: "strip.more.label", short: "strip.more" },
  // M5 lane AG (Eshel, APK 3: "a blank empty space between, before or after the videos"): a black blank at the playhead, from the global More.
  blank: { id: "blank", icon: "blank", label: "timeline.blank.add", short: "strip.blank" },
  // M5 lane AG (lead: a findable way to leave space with Magnetic on): blank space right before / after the selected main-track clip, from the clip's More.
  spaceBefore: { id: "spaceBefore", icon: "blank", label: "timeline.space.before", short: "strip.space.before" },
  spaceAfter: { id: "spaceAfter", icon: "blank", label: "timeline.space.after", short: "strip.space.after" },
  // M5 lane AQ (AI-11, AI-07 pulled into M5): a long phone video in scenes, its pauses out; each shows what it found before changing anything.
  scenes: { id: "scenes", icon: "film", label: "smart.scenes", short: "smart.strip.scenes" },
  silence: { id: "silence", icon: "volume", label: "smart.silence", short: "smart.strip.silence" },
  // AI-12: the clips laid on the song's beats (beatEdit.ts); offered when the project has a song and a picture is selected.
  beatEdit: { id: "beatEdit", icon: "audio", label: "smart.beat", short: "smart.strip.beat" },
};

/** Nothing selected: the tools on the strip itself; Split (at the playhead), Edit and Add as overlay open from More. */
const GLOBAL_FIRST: StripTool[] = [T.media, T.audio, T.text, T.effects, T.captions, T.canvas];

/** M5 B0-13: how many of a clip's tools the strip shows before More (CapCut's bar showed five of twelve and hid the rest behind a scroll). */
export const STRIP_FIRST = 5;

export type StripSel = { count: number; linked: boolean; overlay: boolean; detach?: boolean; attach?: boolean; group?: boolean; grouped?: boolean; sound?: boolean; picture?: boolean; still?: boolean; /** M5 lane AG: the selection holds a clip on the main track (Space before / after). */ main?: boolean; /** M5 lane AQ: one video clip (Scenes) / one clip with sound (Silence). */ video?: boolean; audible?: boolean; /** AI-12: the project has a song and a picture is selected (Cut to the beat). */ beatEdit?: boolean };

/** Every tool for the selected clip(s), most used first (UX r15 PHONE-6, M4 UX-2, audit 6 N2/N17). */
export function clipTools(sel: StripSel): StripTool[] {
  const pic = sel.picture !== false, onlySound = !pic && !!sel.sound;
  return [T.split, T.length, ...(sel.still ? [] : [T.speed]), ...(sel.sound ? [T.volume] : []), ...(pic ? [T.effects] : []), ...(onlySound && sel.count === 1 ? [T.beats] : []), T.delete, T.edit, ...(pic ? [T.crop] : []), T.duplicate, ...(sel.video ? [T.scenes] : []), ...(sel.audible ? [T.silence] : []), ...(sel.beatEdit ? [T.beatEdit] : []), ...(sel.main ? [T.spaceBefore, T.spaceAfter] : []), T.replace, T.extend, ...((sel.detach ?? sel.linked) ? [T.detach] : []), ...(sel.attach ? [T.attach] : []), ...(sel.group ? [T.group] : []), ...(sel.grouped ? [T.ungroup] : []), T.keyframe];
}

/**
 * M5 B0-13: the five a clip strip shows. Split, Length, Volume, Effects (Beats for a sound on its own) and Delete, in that order; a photo or a silent
 * clip, which lacks one, gets the next most used (Speed, Edit, Crop, Duplicate) before Delete, so the row is always five. M5 lane N (M5A-1): Length took
 * Speed's place (a first-timer's most wanted edit is "make it shorter"); Speed is More's first tool. M5F-9 (lane AA): and it is that for EVERY clip (a silent clip or a title had Speed on the strip, a clip with sound under More: its place moved), so the fill no longer holds Speed.
 */
function firstFive(sel: StripSel): StripTool[] {
  const all = clipTools(sel);
  const lead = all.filter((x) => x.id === "split" || x.id === "length" || x.id === "volume" || x.id === "effects" || x.id === "beats");
  const fill = ["edit", "crop", "duplicate"].flatMap((id) => all.filter((x) => x.id === id));
  return [...lead, ...fill].slice(0, STRIP_FIRST - 1).concat(T.delete);
}

/**
 * Nothing selected: the global tools. A clip selected (M5 B0-13): its five most used tools, More (the rest, `stripMore`) and, last, "‹ Tools", the way
 * back to Media, Audio, Text and Captions (it was the first item, before Split). Edit is in both sets (it is the Details sheet).
 */
/** `detach`: the selection holds a video picture (T2-02; defaults to `linked`); `attach`: it is one picture and one sound of the same file that are not linked. */
/** `group`: the selection can become one group; `grouped`: it holds a grouped clip (T2-01). */
/** `sound`: one clip with sound is selected (a sound, or a picture with its linked sound): Volume is offered (M3 B-01, BP-3). */
/** `picture`: the selection holds a picture or a title (M4 UX-2: Effects is offered for those; absent = true). */
/** `still`: the selection is a photo (audit 6, N17: Speed was offered greyed out); `picture === false` with `sound`: only sound is selected, so Crop
 *  and Effects are not offered and Beats is (N2, D13). */
export function stripTools(sel: StripSel): StripTool[] {
  // Full UX pass: Voice-over opens from Audio (its first two buttons are Add music and Voice-over), like CapCut; one entry fewer to scroll past.
  // M5 lane N (M5A-29, Rina at 360 px: "Captio" cut, Split / Canvas / Edit past the arrow): six tools and More share the width, nothing scrolls; Split moved to the timeline's bar.
  // Split at the playhead is in the timeline's bar while nothing is selected (Timeline.tsx tl-split-free), so it is not here.
  if (sel.count === 0) return [...GLOBAL_FIRST, T.more];
  return [...firstFive(sel), ...(stripMore(sel).length > 0 ? [T.more] : []), T.back];
}

/** M5 B0-13: the selected clip's tools that are not on the strip, in the order they had there (they open from More). */
export function stripMore(sel: StripSel): StripTool[] {
  if (sel.count === 0) return [T.blank, T.edit, ...(sel.overlay ? [T.overlay] : [])];
  const shown = new Set(firstFive(sel).map((x) => x.id));
  return clipTools(sel).filter((x) => !shown.has(x.id));
}
