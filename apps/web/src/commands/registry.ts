/**
 * The command and shortcut registry (UX-03). One table of every keyboard command: id, label key, context, default keys.
 * Pure data and pure functions: key event + keymap in, command out. Presets ("like X") only re-bind a few commands on top of the defaults;
 * the user's own remaps sit on top of the preset and are stored locally (`keymap.ts`).
 */

/** What a command does. Timeline commands carry the payload the timeline already understood before the registry existed. */
export type Command =
  | { c: "palette" }
  /** Open the Help panel (M3 T3-07): articles and the keyboard cheat sheet. Handled by the shell (App), which listens for COMMAND_EVENT. */
  | { c: "help"; tab?: "articles" | "keys" }
  | { c: "undo" } | { c: "redo" } | { c: "split" } | { c: "delete" } | { c: "selectAll" } | { c: "clear" } | { c: "pick" } | { c: "copy" } | { c: "cut" } | { c: "paste" } | { c: "duplicate" } | { c: "unlink" } | { c: "link" }
  /** Detach a picture's sound into a clip of its own, or attach a picture and its sound back (T2-02). */
  | { c: "detachAudio" } | { c: "attachAudio" }
  /** Open "Start and length" for the one selected clip (EP-17: Details' Length row sends it). */
  | { c: "timing" }
  /** M5 lane N (M5A-1): the phone strip's Length. `reveal`: bring the selected clip's both ends into view; `seconds`: set its length; `by`: lengthen
   *  (or, negative, shorten) it by that many seconds. The end moves, like a dragged end (Magnetic on: the clips after it follow). */
  | { c: "length"; reveal?: boolean; seconds?: number; by?: number }
  /** Group the selected clips so they select, move, trim and delete together, or dissolve their group (T2-01). */
  | { c: "group" } | { c: "ungroup" }
  /** Add an empty video or audio track (UX r15); switch snapping or the magnetic main track on or off; open the file picker; put keyboard focus on the timeline. */
  | { c: "addTrack"; kind: "video" | "audio" } | { c: "toggle"; what: "snap" | "magnetic" } | { c: "import" } | { c: "focus" }
  /** M5 lane AN: F6 / Shift+F6, keyboard focus to the next or previous region (top bar, media, preview, timeline, details). */
  | { c: "region"; back: boolean }
  /** Ripple delete (pull the rest of the track in) and close the empty gap before the selection. */
  | { c: "rippleDelete" } | { c: "closeGap" }
  /** Pick the edit tool (the toolbar's), or edit the selection by whole frames: slip the source window, slide between neighbours, roll its end cut. */
  | { c: "tool"; tool: "select" | "ripple" | "roll" | "slip" | "slide" }
  /** Move the selection one lane up or down (same kind of track). */
  | { c: "lane"; dir: "up" | "down" }
  /** Keyboard reorder: hop over the neighbouring clip; and the track switches of the selected clip's track. */
  | { c: "hop"; dir: 1 | -1 } | { c: "trackToggle"; part: "mute" | "solo" | "lock" | "hide" }
  | { c: "slip"; frames: number } | { c: "slide"; frames: number } | { c: "roll"; frames: number }
  | { c: "go"; dir: "left" | "right" | "up" | "down" }
  /** Move the selection by whole frames. */
  | { c: "nudge"; frames: number }
  /** Trim the selected clip's edge to the playhead. */
  | { c: "trimToPlayhead"; edge: "start" | "end" }
  /** Trim the selected clip's edge by whole frames. */
  | { c: "trimBy"; edge: "start" | "end"; frames: number }
  /** Step the playhead (Alt + arrows, used while a selection owns the plain arrows). */
  | { c: "playhead"; frames: number }
  /** Playhead steps in the timeline: `frames` whole frames, or `seconds` seconds, or jump to the start or end. */
  | { c: "step"; frames?: number; seconds?: number; to?: "start" | "end" }
  /** Markers (M2-046): add one at the playhead, open the menu of the one at the playhead. */
  | { c: "marker" } | { c: "markerEdit" }
  /** M5 lane AG: remove every marker (beats included), one undo step; put a black blank on the main track at the playhead (`timeline/blank.ts`). */
  | { c: "clearMarkers" } | { c: "blank"; at?: "before" | "after" }
  /** Beats (M3 T3-03): detect them in the selected music (beat markers), cut the selected clips to every 1st/2nd/4th beat, clear them. */
  | { c: "beats"; act: "detect" | "clear" } | { c: "beats"; act: "cut"; every: 1 | 2 | 4 }
  /** M5 lane AQ (`docs/features/scenes-silence.md`): split the selected video into scenes; remove the silent parts of the selected clip. Each opens a sheet that shows what was found first. */
  | { c: "scenes" } | { c: "silence" } | { c: "beatEdit" }
  /** Open the marker list (UX r17); end sound that runs past the last picture at the picture's end (UX r17 "Trim to the video"). */
  | { c: "markerList" } | { c: "fitToVideo"; all?: boolean }
  /** Copy the selected clip's effects / paste them onto the selected clips (replacing theirs, UX-7). Handled by `EffectClipboard`. */
  | { c: "fxClipboard"; act: "copy" | "paste" }
  /** Jump the playhead to the previous or next edit point (a clip start or end on any track) or marker (UX r16). */
  | { c: "jump"; to: "prevCut" | "nextCut" | "prevMarker" | "nextMarker" }
  /** The in/out range (M2-046): set in / out at the playhead, clear it, loop it, play it. */
  | { c: "range"; what: "in" | "out" | "clear" | "loop" | "play" }
  | { c: "zoom"; how: "in" | "out" | "fit" | "selection" }
  /** Put a media item on the timeline at the playhead (the selected clip's media, else the newest in the bin): on its track, or as an overlay on a new video track. */
  | { c: "addMedia"; overlay: boolean }
  /** Classic edits (T2-03): insert or overwrite a media item at the playhead (`media` absent = the bin's picked card, else its newest), replace the
   *  selected clip's media (`media` absent = ask which; `clip` absent = the selection), extend the selected clip's nearest edge to the playhead. */
  | { c: "place"; mode: "insert" | "overwrite"; media?: string } | { c: "replace"; media?: string; clip?: string } | { c: "extend" }
  /** Playback speed of the selected clip (a linked sound follows), one undo step: the Speed tab's preset, from the keyboard. */
  | { c: "speed"; x: number }
  /** Add (or remove) an opacity keyframe at the playhead on the selected picture clip: the inspector's diamond, from the keyboard. */
  | { c: "keyframe" }
  /** Open the Export dialog (the top bar's button). */
  | { c: "export" }
  /** Open the mixer (M3 AU-02): the Audio tool's panel or sheet. Handled by the shell (App), which listens for COMMAND_EVENT. */
  | { c: "mixer" }
  /** M4 T2-05: show or hide the video scopes (waveform, vectorscope, histogram). Handled by `scopes/useScopeCommands.ts`. */
  | { c: "scopes" }
  /** Open a tool panel (or Details) and put focus on its first control (M3 FD-7). Handled by the shell (App), which listens for COMMAND_EVENT and the key. */
  | { c: "panel"; panel: PanelId }
  /** M4 UX-2: open the Effects tool on a tab (`open`: with its picker open and the search focused). Handled by `effects/useEffectCommands.ts`. */
  | { c: "effects"; tab: "effects" | "transition" | "colour" | "mask"; open?: boolean; /** false: open without putting the cursor in the search (a timeline click: Space must still play). */ focus?: boolean }
  /** M4 UX rethink: the speed ramp presets live with Speed (Details' Speed tab), not in the Effects tool. Handled by `effects/useEffectCommands.ts`. */
  | { c: "ramp" }
  /** M4 UX-2: put one catalogue effect on the selected pictures and titles (one undo step), then show its controls. */
  | { c: "addEffect"; effect: string }
  /** M4 T2-03: add an adjustment layer at the playhead and open its effects. Handled by `nested/useNestedCommands.ts`. */
  | { c: "addAdjustment" }
  /** M4 T2-03: make a nested clip of the selection, open the selected nested clip to edit it, or go back out. Handled by `nested/useNestedCommands.ts`. */
  | { c: "nest"; act: "make" | "open" | "close" }
  /** Record a voice-over (M3 T2-05): open the Voice-over panel and start, or stop the take. Sent on by the timeline's runner to the shell (`record/events.ts`). */
  | { c: "record" }
  | { c: "scroll"; how: "pageLeft" | "pageRight" | "up" | "down" }
  /** The preview (M2 UX): full-screen picture, loop playback on or off. Handled by the preview panel (it listens for COMMAND_EVENT and reads the keys itself). */
  | { c: "preview"; what: "fullscreen" | "loop" }
  /** Move the selected picture on the preview by `px` canvas pixels (the arrows with the picture's frame focused): `dx` / `dy` are the direction. */
  | { c: "pictureNudge"; dx: -1 | 0 | 1; dy: -1 | 0 | 1; px: number }
  /** Transport keys, handled by the preview panel. */
  | { c: "play" } | { c: "shuttle"; key: "J" | "K" | "L" } | { c: "seek"; frames: number } | { c: "seek"; to: "start" | "end" };

/** The panels a key can open (M3 FD-7): the rail's tools in rail order, then Details; Effects (M4 UX-2) last, so Alt+6 stays Details. */
export const PANELS = ["media", "audio", "text", "captions", "record", "details", "effects"] as const;
export type PanelId = (typeof PANELS)[number];

/** Where a command is live. `global` works anywhere except typing in a field; `canvas` only with the timeline canvas focused; `transport` is the player's window-level keys; `preview` only with the selected picture's frame focused on the preview. */
export type Context = "global" | "canvas" | "transport" | "preview";
/** `selection`: only while clips are selected (selection owns the arrows); `noSelection`: only without. */
export type When = "selection" | "noSelection";

export interface CommandDef {
  id: string;
  /** i18n key of the visible and accessible name. */
  label: string;
  context: Context;
  /** Default chords, e.g. `Mod+Shift+Z`, `Alt+ArrowLeft`, `Comma`. */
  keys: readonly string[];
  command: Command;
  when?: When;
  /** The preview panel still reads its keys itself (lane B owns that file), so these are listed but cannot be changed yet. */
  fixed?: boolean;
  /** i18n key of more words the palette's search matches (not shown), e.g. "filter" for Add an effect (M4 UX-2). */
  keywords?: string;
}

const D = (id: string, context: Context, keys: readonly string[], command: Command, extra: { when?: When; fixed?: boolean; keywords?: string } = {}): CommandDef =>
  ({ id, label: `cmd.${id}`, context, keys, command, ...extra });
/** A command the palette also finds by the words of `keywords` (an i18n key). */
const K = (id: string, keywords: string, command: Command): CommandDef => D(id, "global", [], command, { keywords });

export const COMMANDS: readonly CommandDef[] = [
  /** Opens the command palette (Ctrl/Cmd+K; also a button in the top bar and a menu row). */
  D("app.palette", "global", ["Mod+K"], { c: "palette" }),
  /** `?` (Shift+/ on most layouts): Help. A symbol key, so Shift is not part of the binding. */
  D("app.help", "global", ["?"], { c: "help", tab: "keys" }),
  /** EP-9: the palette finds the shortcut list by "shortcuts", "keys", "keyboard", "hotkeys" (no key of its own: `?` opens the same tab). */
  D("app.shortcuts", "global", [], { c: "help", tab: "keys" }, { keywords: "cmdk.app.shortcuts" }),
  D("edit.undo", "global", ["Mod+Z"], { c: "undo" }),
  D("edit.redo", "global", ["Mod+Shift+Z", "Mod+Y"], { c: "redo" }),
  D("edit.copy", "global", ["Mod+C"], { c: "copy" }),
  D("edit.cut", "global", ["Mod+X"], { c: "cut" }),
  D("edit.paste", "global", ["Mod+V"], { c: "paste" }),
  D("edit.duplicate", "global", ["Mod+D"], { c: "duplicate" }),
  /** No default key on m2 (a button in the timeline toolbar); registered so the palette and the remap list can reach it. */
  D("edit.unlink", "global", [], { c: "unlink" }),
  /** Select a picture clip and a sound clip, then link them so they move, trim and delete together (UX r15). */
  D("edit.link", "global", ["Mod+L"], { c: "link" }),
  /** T2-02: the picture's sound becomes a clip of its own (Final Cut's key); attach has no default key (palette, clip menu, phone strip). */
  D("clip.detachAudio", "global", ["Mod+Shift+S"], { c: "detachAudio" }),
  D("clip.attachAudio", "global", [], { c: "attachAudio" }),
  /** T2-01: no preset binds G with Ctrl/Cmd, so the common editor keys work everywhere. */
  D("clip.group", "global", ["Mod+G"], { c: "group" }),
  D("clip.ungroup", "global", ["Mod+Shift+G"], { c: "ungroup" }),
  D("track.addVideo", "global", [], { c: "addTrack", kind: "video" }),
  D("track.addAudio", "global", [], { c: "addTrack", kind: "audio" }),
  D("view.snap", "global", ["Alt+S"], { c: "toggle", what: "snap" }),
  D("view.magnetic", "global", ["Alt+G"], { c: "toggle", what: "magnetic" }),
  D("media.import", "global", ["Mod+I"], { c: "import" }),
  D("view.focusTimeline", "global", ["Alt+T"], { c: "focus" }),
  /** M5 lane AN: F6 is free in every preset (no F-key is bound anywhere). */
  D("view.nextRegion", "global", ["F6"], { c: "region", back: false }),
  D("view.prevRegion", "global", ["Shift+F6"], { c: "region", back: true }),
  /** EP-9: S, Ctrl/Cmd+B (CapCut, Final Cut, Resolve) and C (the razor in Premiere) all split. */
  D("edit.split", "global", ["S", "Mod+B", "C"], { c: "split" }),
  D("edit.delete", "global", ["Delete", "Backspace"], { c: "delete" }),

  D("edit.rippleDelete", "global", ["Shift+Delete", "Shift+Backspace"], { c: "rippleDelete" }),
  D("edit.closeGap", "global", ["Mod+Delete", "Mod+Backspace"], { c: "closeGap" }),

  D("tool.select", "global", ["V"], { c: "tool", tool: "select" }),
  D("tool.ripple", "global", ["B"], { c: "tool", tool: "ripple" }),
  D("tool.roll", "global", ["N"], { c: "tool", tool: "roll" }),
  D("tool.slip", "global", ["Y"], { c: "tool", tool: "slip" }),
  D("tool.slide", "global", ["U"], { c: "tool", tool: "slide" }),

  D("track.mute", "global", ["Shift+M"], { c: "trackToggle", part: "mute" }),
  D("track.solo", "global", ["Shift+O"], { c: "trackToggle", part: "solo" }), // M3 B-03: "O" of sOlo; Shift+S splits, Shift+L is playback
  D("track.lock", "global", [], { c: "trackToggle", part: "lock" }),
  D("track.hide", "global", ["Shift+H"], { c: "trackToggle", part: "hide" }),

  D("select.all", "canvas", ["Mod+A"], { c: "selectAll" }),
  D("select.clear", "canvas", ["Escape"], { c: "clear" }),
  D("select.pick", "canvas", ["Enter"], { c: "pick" }),
  D("select.left", "canvas", ["Mod+ArrowLeft"], { c: "go", dir: "left" }, { when: "selection" }),
  D("select.right", "canvas", ["Mod+ArrowRight"], { c: "go", dir: "right" }, { when: "selection" }),
  // UX r17 (A-10): plain Up / Down are edit points and Shift+Up / Down markers, with or without a selection; moving the selection to the lane above / below is Mod+Up / Down.
  D("select.up", "canvas", ["Mod+ArrowUp"], { c: "go", dir: "up" }, { when: "selection" }),
  D("select.down", "canvas", ["Mod+ArrowDown"], { c: "go", dir: "down" }, { when: "selection" }),
  D("clip.nudgeBack", "canvas", ["Comma"], { c: "nudge", frames: -1 }, { when: "selection" }),
  D("clip.nudgeForward", "canvas", ["Period"], { c: "nudge", frames: 1 }, { when: "selection" }),
  D("clip.nudgeBack10", "canvas", ["Shift+Comma"], { c: "nudge", frames: -10 }, { when: "selection" }),
  D("clip.nudgeForward10", "canvas", ["Shift+Period"], { c: "nudge", frames: 10 }, { when: "selection" }),
  D("clip.trimStartToPlayhead", "canvas", ["Q", "BracketLeft"], { c: "trimToPlayhead", edge: "start" }),
  D("clip.trimEndToPlayhead", "canvas", ["W", "BracketRight"], { c: "trimToPlayhead", edge: "end" }),
  D("clip.trimEndBack", "canvas", ["Alt+Comma"], { c: "trimBy", edge: "end", frames: -1 }),
  D("clip.trimEndForward", "canvas", ["Alt+Period"], { c: "trimBy", edge: "end", frames: 1 }),
  D("clip.trimStartBack", "canvas", ["Alt+Shift+Comma"], { c: "trimBy", edge: "start", frames: -1 }),
  D("clip.trimStartForward", "canvas", ["Alt+Shift+Period"], { c: "trimBy", edge: "start", frames: 1 }),

  D("clip.laneUp", "canvas", ["Alt+ArrowUp"], { c: "lane", dir: "up" }),
  D("clip.laneDown", "canvas", ["Alt+ArrowDown"], { c: "lane", dir: "down" }),
  D("clip.hopBack", "canvas", ["Mod+Alt+ArrowLeft"], { c: "hop", dir: -1 }),
  D("clip.hopForward", "canvas", ["Mod+Alt+ArrowRight"], { c: "hop", dir: 1 }),
  D("clip.slipBack", "canvas", ["Mod+Comma"], { c: "slip", frames: -1 }),
  D("clip.slipForward", "canvas", ["Mod+Period"], { c: "slip", frames: 1 }),
  D("clip.slideBack", "canvas", ["Mod+Shift+Comma"], { c: "slide", frames: -1 }),
  D("clip.slideForward", "canvas", ["Mod+Shift+Period"], { c: "slide", frames: 1 }),
  D("clip.rollBack", "canvas", ["Mod+Alt+Comma"], { c: "roll", frames: -1 }),
  D("clip.rollForward", "canvas", ["Mod+Alt+Period"], { c: "roll", frames: 1 }),

  D("clip.speed2x", "global", ["T"], { c: "speed", x: 2 }),
  D("clip.speedHalf", "global", ["Shift+T"], { c: "speed", x: 0.5 }),
  D("clip.speedNormal", "global", [], { c: "speed", x: 1 }),
  D("clip.keyframeAtPlayhead", "global", ["Shift+D"], { c: "keyframe" }),
  D("app.export", "global", ["Mod+E"], { c: "export" }),
  D("view.mixer", "global", [], { c: "mixer" }),
  D("view.scopes", "global", ["Alt+V"], { c: "scopes" }, { keywords: "cmdk.view.scopes" }),
  D("record.voiceOver", "global", ["Shift+R"], { c: "record" }),
  // M3 FD-7: Alt+1..Alt+6 open the panels in rail order (no preset or default binds Alt+digit; matched on the physical key too, since Option+digit
  // types another character on a Mac).
  ...PANELS.map((panel, i) => D(`view.panel.${panel}`, "global", [`Alt+${i + 1}`], { c: "panel", panel })),
  // M4 UX-2: effects, transitions and looks from the palette (the journeys audit found 0 hits for 20 such queries).
  K("fx.addEffect", "cmdk.fx.addEffect", { c: "effects", tab: "effects", open: true }),
  K("fx.addTransition", "cmdk.fx.addTransition", { c: "effects", tab: "transition", open: true }),
  K("fx.look", "cmdk.fx.look", { c: "effects", tab: "colour" }),
  K("fx.blur", "cmdk.fx.blur", { c: "addEffect", effect: "overcut.blur-gaussian" }),
  K("fx.chromaKey", "cmdk.fx.chromaKey", { c: "addEffect", effect: "overcut.chroma-key" }),
  K("fx.vignette", "cmdk.fx.vignette", { c: "addEffect", effect: "overcut.vignette" }),
  K("fx.mask", "cmdk.fx.mask", { c: "effects", tab: "mask" }),
  K("fx.ramp", "cmdk.fx.ramp", { c: "ramp" }),
  K("nest.addAdjustment", "cmdk.nest.addAdjustment", { c: "addAdjustment" }),
  K("nest.make", "cmdk.nest.make", { c: "nest", act: "make" }),
  K("nest.open", "cmdk.nest.open", { c: "nest", act: "open" }),
  K("nest.close", "cmdk.nest.close", { c: "nest", act: "close" }),

  D("media.addAtPlayhead", "global", [], { c: "addMedia", overlay: false }),
  D("media.addOverlay", "global", [], { c: "addMedia", overlay: true }),
  D("edit.addBlank", "global", [], { c: "blank" }),
  // Classic edits (T2-03): W insert and D overwrite like Final Cut, E extend edit like Premiere (EP-9: W is trim end in the default keys like CapCut and Premiere, so insert has no default key and takes W only in the Final Cut preset).
  D("edit.insert", "global", [], { c: "place", mode: "insert" }),
  D("edit.overwrite", "global", ["D"], { c: "place", mode: "overwrite" }),
  D("edit.extend", "global", ["E"], { c: "extend" }),
  D("clip.replace", "global", [], { c: "replace" }),

  D("marker.add", "global", ["M"], { c: "marker" }),
  D("marker.edit", "global", [], { c: "markerEdit" }),
  D("marker.clearAll", "global", [], { c: "clearMarkers" }),
  D("marker.list", "global", ["Alt+M"], { c: "markerList" }), // UX r17 (A-11): Alt+M is free in every preset (M adds, Shift+M mutes)
  // M3 T3-03: Alt+B is free in every preset (B is the ripple tool, Mod+B splits in some).
  D("marker.detectBeats", "global", ["Alt+B"], { c: "beats", act: "detect" }),
  D("marker.cutToBeat1", "global", [], { c: "beats", act: "cut", every: 1 }),
  D("marker.cutToBeat2", "global", [], { c: "beats", act: "cut", every: 2 }),
  D("marker.cutToBeat4", "global", [], { c: "beats", act: "cut", every: 4 }),
  D("marker.clearBeats", "global", [], { c: "beats", act: "clear" }),
  D("clip.fitToVideo", "global", [], { c: "fitToVideo" }),
  K("clip.scenes", "cmdk.clip.scenes", { c: "scenes" }),
  K("clip.beatEdit", "cmdk.clip.beatEdit", { c: "beatEdit" }),
  K("clip.silence", "cmdk.clip.silence", { c: "silence" }),
  D("clip.copyEffects", "global", [], { c: "fxClipboard", act: "copy" }),
  D("clip.pasteEffects", "global", [], { c: "fxClipboard", act: "paste" }),
  D("range.in", "global", ["I"], { c: "range", what: "in" }),
  D("range.out", "global", ["O"], { c: "range", what: "out" }),
  D("range.play", "global", ["Alt+P"], { c: "range", what: "play" }),
  D("range.loop", "global", [], { c: "range", what: "loop" }),
  D("range.clear", "global", ["Alt+X"], { c: "range", what: "clear" }),

  D("playhead.back", "canvas", ["Alt+ArrowLeft"], { c: "playhead", frames: -1 }),
  D("playhead.forward", "canvas", ["Alt+ArrowRight"], { c: "playhead", frames: 1 }),
  D("playhead.back30", "canvas", ["Alt+Shift+ArrowLeft"], { c: "playhead", frames: -30 }),
  D("playhead.forward30", "canvas", ["Alt+Shift+ArrowRight"], { c: "playhead", frames: 30 }),
  D("view.stepBack", "canvas", ["ArrowLeft"], { c: "step", frames: -1 }),
  D("view.stepForward", "canvas", ["ArrowRight"], { c: "step", frames: 1 }),
  D("view.secondBack", "canvas", ["Shift+ArrowLeft"], { c: "step", seconds: -1 }),
  D("view.secondForward", "canvas", ["Shift+ArrowRight"], { c: "step", seconds: 1 }),
  D("view.toStart", "canvas", ["Home"], { c: "step", to: "start" }),
  D("view.toEnd", "canvas", ["End"], { c: "step", to: "end" }),
  D("view.fullscreen", "global", ["F"], { c: "preview", what: "fullscreen" }),
  D("view.loop", "global", ["R"], { c: "preview", what: "loop" }),
  D("view.zoomIn", "canvas", ["+", "="], { c: "zoom", how: "in" }),
  D("view.zoomOut", "canvas", ["-", "_"], { c: "zoom", how: "out" }),
  D("view.zoomFit", "canvas", ["0"], { c: "zoom", how: "fit" }),
  D("view.zoomSelection", "canvas", ["Shift+Z"], { c: "zoom", how: "selection" }),
  D("view.pageRight", "canvas", ["PageDown"], { c: "scroll", how: "pageRight" }),
  D("view.pageLeft", "canvas", ["PageUp"], { c: "scroll", how: "pageLeft" }),
  /** Up / Down jump between edit points (Premiere, Resolve); Shift+Up / Down between markers, also while clips are selected (UX r17 A-10: they were dead right after every edit).
   *  Scrolling the tracks is the wheel or the scroll bar (UX r16). */
  D("view.prevCut", "canvas", ["ArrowUp"], { c: "jump", to: "prevCut" }),
  D("view.nextCut", "canvas", ["ArrowDown"], { c: "jump", to: "nextCut" }),
  D("marker.prev", "canvas", ["Shift+ArrowUp"], { c: "jump", to: "prevMarker" }),
  D("marker.next", "canvas", ["Shift+ArrowDown"], { c: "jump", to: "nextMarker" }),
  D("view.tracksDown", "canvas", [], { c: "scroll", how: "down" }, { when: "noSelection" }),
  D("view.tracksUp", "canvas", [], { c: "scroll", how: "up" }, { when: "noSelection" }),

  D("picture.nudgeLeft", "preview", ["ArrowLeft"], { c: "pictureNudge", dx: -1, dy: 0, px: 1 }),
  D("picture.nudgeRight", "preview", ["ArrowRight"], { c: "pictureNudge", dx: 1, dy: 0, px: 1 }),
  D("picture.nudgeUp", "preview", ["ArrowUp"], { c: "pictureNudge", dx: 0, dy: -1, px: 1 }),
  D("picture.nudgeDown", "preview", ["ArrowDown"], { c: "pictureNudge", dx: 0, dy: 1, px: 1 }),
  D("picture.nudgeLeft10", "preview", ["Shift+ArrowLeft"], { c: "pictureNudge", dx: -1, dy: 0, px: 10 }),
  D("picture.nudgeRight10", "preview", ["Shift+ArrowRight"], { c: "pictureNudge", dx: 1, dy: 0, px: 10 }),
  D("picture.nudgeUp10", "preview", ["Shift+ArrowUp"], { c: "pictureNudge", dx: 0, dy: -1, px: 10 }),
  D("picture.nudgeDown10", "preview", ["Shift+ArrowDown"], { c: "pictureNudge", dx: 0, dy: 1, px: 10 }),

  D("transport.play", "transport", ["Space"], { c: "play" }, { fixed: true }),
  D("transport.reverse", "transport", ["J"], { c: "shuttle", key: "J" }, { fixed: true }),
  D("transport.pause", "transport", ["K"], { c: "shuttle", key: "K" }, { fixed: true }),
  D("transport.forward", "transport", ["L"], { c: "shuttle", key: "L" }, { fixed: true }),
  D("transport.stepBack", "transport", ["Comma", "ArrowLeft"], { c: "seek", frames: -1 }, { fixed: true }),
  D("transport.stepForward", "transport", ["Period", "ArrowRight"], { c: "seek", frames: 1 }, { fixed: true }),
  D("transport.toStart", "transport", ["Home"], { c: "seek", to: "start" }, { fixed: true }),
  D("transport.toEnd", "transport", ["End"], { c: "seek", to: "end" }, { fixed: true }),
];

const BY_ID = new Map(COMMANDS.map((d) => [d.id, d]));
export const commandById = (id: string): CommandDef | undefined => BY_ID.get(id);

// ---- chords ----

export interface KeyLike { key: string; code: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }

interface Chord { mod: boolean; shift: boolean; alt: boolean; main: string }

const MODIFIER_KEYS = new Set(["Control", "Meta", "Shift", "Alt", "AltGraph", "OS", "CapsLock"]);
export const isModifierKey = (key: string): boolean => MODIFIER_KEYS.has(key);

function parse(chord: string): Chord {
  const parts = chord.split("+");
  // "+" itself is a key: "Mod++" splits into [..., "", ""].
  let main = parts.pop() ?? "";
  if (main === "" && parts.length > 0 && parts[parts.length - 1] === "") { parts.pop(); main = "+"; }
  const has = (m: string) => parts.includes(m);
  return { mod: has("Mod"), shift: has("Shift"), alt: has("Alt"), main };
}

/** A single letter or digit is matched on the typed character, everything else on the key name or physical code. */
const isLetter = (s: string) => /^[a-z0-9]$/i.test(s);

function matches(c: Chord, e: KeyLike): boolean {
  if (c.mod !== (e.ctrlKey || e.metaKey)) return false;
  if (c.alt !== e.altKey) return false;
  const symbol = c.main.length === 1 && !isLetter(c.main); // Shift is how "+" is typed on many layouts: not part of the binding
  if (!symbol && c.shift !== e.shiftKey) return false;
  if (c.main.length === 1) return e.key.toLowerCase() === c.main.toLowerCase() || (c.alt && /^[a-z]$/i.test(c.main) && e.code === `Key${c.main.toUpperCase()}`) || (c.alt && /^[0-9]$/.test(c.main) && e.code === `Digit${c.main}`); // Option+letter or digit types another character on a Mac
  return e.key === c.main || e.code === c.main;
}

/** The canonical chord of a key event (what the shortcut dialog records), or null for a bare modifier. */
export function chordOf(e: KeyLike): string | null {
  if (isModifierKey(e.key)) return null;
  const pre = `${e.ctrlKey || e.metaKey ? "Mod+" : ""}${e.altKey ? "Alt+" : ""}`;
  const named = /^(Comma|Period|BracketLeft|BracketRight|Space)$/.test(e.code) ? e.code : e.key === " " ? "Space" : e.key;
  const letter = named.length === 1 ? named.toUpperCase() : named;
  const symbol = letter.length === 1 && !isLetter(letter);
  return `${pre}${e.shiftKey && !symbol ? "Shift+" : ""}${letter}`;
}

const normal = (chord: string): string => {
  const c = parse(chord);
  return `${c.mod ? "Mod+" : ""}${c.alt ? "Alt+" : ""}${c.shift ? "Shift+" : ""}${c.main.length === 1 ? c.main.toUpperCase() : c.main}`;
};

// ---- keymaps ----

/** Command id -> chords. Only commands that differ from the registry defaults need an entry. */
export type Keymap = ReadonlyMap<string, readonly string[]>;

/** Presets re-bind a few commands the way another editor does. Named "like X"; no logos or assets of those products. Keys follow each editor's public shortcut list. */
/** `note` (an i18n key): a line shown under the preset picker while it is chosen (M5P-7: Ctrl+K stays the command palette in every preset). */
export interface Preset { id: string; label: string; note?: string; keys: Readonly<Record<string, readonly string[]>> }
export const PRESETS: readonly Preset[] = [
  { id: "default", label: "preset.default", keys: {} },
  { id: "capcut", label: "preset.capcut", keys: { "edit.split": ["Mod+B"], "clip.trimStartToPlayhead": ["Q"], "clip.trimEndToPlayhead": ["W"] } },
  { id: "premiere", label: "preset.premiere", note: "preset.premiere.note", keys: { "clip.trimStartToPlayhead": ["Q"], "clip.trimEndToPlayhead": ["W"] } },
  { id: "finalcut", label: "preset.finalcut", keys: { "edit.split": ["Mod+B"], "clip.trimStartToPlayhead": ["Alt+BracketLeft"], "clip.trimEndToPlayhead": ["Alt+BracketRight"], "edit.insert": ["W"] } },
  { id: "resolve", label: "preset.resolve", keys: { "edit.split": ["Mod+B"], "clip.trimStartToPlayhead": ["Shift+BracketLeft"], "clip.trimEndToPlayhead": ["Shift+BracketRight"] } },
];

export interface KeymapSettings { preset: string; overrides: Readonly<Record<string, readonly string[]>> }
export const DEFAULT_SETTINGS: KeymapSettings = { preset: "default", overrides: {} };

/** Default keys, then the preset, then the user's own changes. A preset binding that reuses a default key of another command takes that key over (the other command loses it). */
export function buildKeymap(settings: KeymapSettings = DEFAULT_SETTINGS): Keymap {
  const map = new Map<string, readonly string[]>(COMMANDS.map((d) => [d.id, d.keys]));
  const preset = PRESETS.find((p) => p.id === settings.preset) ?? PRESETS[0]!;
  const apply = (layer: Readonly<Record<string, readonly string[]>>) => {
    for (const [id, keys] of Object.entries(layer)) {
      const def = BY_ID.get(id);
      if (!def || def.fixed) continue;
      const taken = new Set(keys.map(normal));
      for (const other of COMMANDS) {
        if (other.id === id || other.fixed || !overlaps(def, other)) continue;
        const have = map.get(other.id) ?? [];
        if (have.some((k) => taken.has(normal(k)))) map.set(other.id, have.filter((k) => !taken.has(normal(k))));
      }
      map.set(id, keys);
    }
  };
  apply(preset.keys);
  apply(settings.overrides);
  return map;
}

/** Two commands compete for a key when they can be live at the same time. */
function overlaps(a: CommandDef, b: CommandDef): boolean {
  if (a.context === "global" || b.context === "global") return true;
  if (a.context !== b.context) return false;
  return !a.when || !b.when || a.when === b.when;
}

/** The command a key event triggers in `context`, or null. `selection` says whether the timeline has a selection (it owns the plain arrows). */
export function resolveKey(e: KeyLike, context: Context, keymap: Keymap, selection = false): CommandDef | null {
  for (const d of COMMANDS) {
    if (d.context !== context) continue;
    if (d.when === "selection" && !selection) continue;
    if (d.when === "noSelection" && selection) continue;
    const keys = keymap.get(d.id) ?? d.keys;
    for (const k of keys) if (matches(parse(k), e)) return d;
  }
  return null;
}

export interface Conflict { chord: string; ids: string[] }

/** Chords bound twice by commands that can be live together (the arrows shared by `selection` / `noSelection` do not count). */
export function findConflicts(keymap: Keymap): Conflict[] {
  const seen = new Map<string, CommandDef[]>();
  for (const d of COMMANDS) for (const k of keymap.get(d.id) ?? d.keys) {
    const list = seen.get(normal(k)) ?? [];
    list.push(d);
    seen.set(normal(k), list);
  }
  const out: Conflict[] = [];
  for (const [chord, defs] of seen) {
    const clash = defs.filter((d, i) => defs.some((o, j) => j !== i && overlaps(d, o)));
    if (clash.length > 1) out.push({ chord, ids: clash.map((d) => d.id) });
  }
  return out;
}

/** Commands (other than `id`) that would clash if `chord` were added to `id`. */
export function conflictsFor(id: string, chord: string, keymap: Keymap): CommandDef[] {
  const me = BY_ID.get(id);
  if (!me) return [];
  const key = normal(chord);
  return COMMANDS.filter((o) => o.id !== id && overlaps(me, o) && (keymap.get(o.id) ?? o.keys).some((k) => normal(k) === key));
}

/** Give `chord` to `id` (replacing its keys) and take it from every command that would clash. Returns new settings. */
export function bind(settings: KeymapSettings, id: string, chord: string): KeymapSettings {
  const keymap = buildKeymap(settings);
  const overrides: Record<string, readonly string[]> = { ...settings.overrides, [id]: [chord] };
  for (const o of conflictsFor(id, chord, keymap)) overrides[o.id] = (keymap.get(o.id) ?? o.keys).filter((k) => normal(k) !== normal(chord));
  return { ...settings, overrides };
}

export const reset = (settings: KeymapSettings, id: string): KeymapSettings =>
  ({ ...settings, overrides: Object.fromEntries(Object.entries(settings.overrides).filter(([k]) => k !== id)) });

// ---- display ----

const NAMES: Record<string, string> = { Comma: ",", Period: ".", BracketLeft: "[", BracketRight: "]", ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓", Space: "Space", Escape: "Esc", Delete: "Del" };
/** M5P-15: one platform test for every key label (tooltips, menus, the cheat sheet, the palette): ⌘ on Apple devices, Ctrl elsewhere. */
export const isApple = (): boolean => typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
/** M5P-37: a chord for `aria-keyshortcuts` (ARIA names the keys: Meta on Apple devices, Control elsewhere). */
export const ariaChord = (chord: string | undefined, apple: boolean = isApple()): string | undefined => chord?.replace(/\bMod\b/g, apple ? "Meta" : "Control");
/** `Mod+Shift+Z` as shown to the user: Ctrl on most platforms, ⌘ on Apple ones. */
export function chordLabel(chord: string, apple: boolean = isApple()): string {
  const c = parse(chord);
  const main = (apple && c.main === "Delete" ? "⌫" : NAMES[c.main]) ?? (c.main.length === 1 ? c.main.toUpperCase() : c.main); // M5P-37: ⌫ on a Mac
  return [c.mod ? (apple ? "⌘" : "Ctrl") : "", c.alt ? (apple ? "⌥" : "Alt") : "", c.shift ? (apple ? "⇧" : "Shift") : "", main].filter(Boolean).join(apple ? "" : "+");
}
