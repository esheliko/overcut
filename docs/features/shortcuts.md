# Command and shortcut registry (UX-03, M2-040)

## Behaviour
- One table of keyboard commands: `apps/web/src/commands/registry.ts` (`COMMANDS`: id, label key `cmd.<id>`, context, default chords, the command it runs, optional `when`). Pure data and pure functions; the timeline (`timeline/shortcuts.ts`) and the dialog are thin readers.
- Contexts: `global` (anywhere except typing in a field), `canvas` (timeline canvas focused), `transport` (the player's window-level keys). `when: selection | noSelection` says who owns the plain arrows.
- Chords: `Mod+Shift+Z`, `Alt+ArrowLeft`, `Comma`. `Mod` is Ctrl or Command. Letters match the typed character, named keys the key name or physical code (so Comma/Period/brackets work on every layout). Modifiers match exactly; Shift is ignored for symbol keys such as `+`.
- Presets re-bind a few commands on top of the defaults: "Like CapCut", "Like Premiere Pro", "Like Final Cut Pro", "Like DaVinci Resolve". Names only, no logos or assets. A preset key that another command held takes it over.
- User remap: menu "Keyboard shortcuts…" (dialog; each Change button >= 44 px, press the new keys, Esc cancels). A key held by a command that could be live at the same time asks "Replace?" first; Replace takes it from the other command. Reset per command and reset all.
- Stored in `localStorage` key `overcut.keymap` (`{preset, overrides}`), this device only, validated on load (unknown ids dropped). Storage unavailable = defaults.

## Not yet (open)
- Transport keys (Space, J K L, comma/period/arrows, Home/End) are listed but "fixed for now": `PreviewPanel.tsx` is lane B's file and still reads them itself. When lane B imports `resolveKey(e, "transport", currentKeymap())` the `fixed` flags go away.
- Command palette (M2-041) reads this registry; per-platform key labels for non-Latin layouts are not special-cased.

## Edge cases
- Same chord in `global` and `canvas`: conflict (global is live everywhere). Same chord in `canvas` and `transport` is not (different focus), e.g. Comma nudges a clip in the timeline and steps a frame in the player.
- Defaults and every preset are conflict-free (unit test).
- M2-045 adds the "Edit tools" group (V B N Y U) and ripple delete / close gap / slip / slide / roll by frame (`timeline-drag.md`).

## Test plan
- `tests/unit/commands.test.ts`: every pre-registry shortcut resolves as before, presets, bind/conflict/reset, chord recording and labels, settings validation, labels exist.
- `tests/smoke/shortcuts.spec.ts`: remap Split to Q, Q splits and S does not, clash asks, survives reload, preset switch.
- M2 a11y: `Mod+Alt+Left/Right` hop the selected clip over its neighbour (keyboard reorder, `hopStep`; Alt+Shift+Arrow is already the 30-frame playhead step), `Alt+Up/Down` change lane, track switches as commands (`Shift+M` mute, `Shift+H` hide, `Shift+O` solo since M3 B-03; lock has no default key because `Shift+L` belongs to playback) plus the More menu's "Track options" for the same switches. The app menu focuses its first item on open, Up/Down/Home/End move, Escape returns focus to its button; the history and timing sheets restore focus like the other dialogs.
- M2-041 command palette: `Ctrl/Cmd+K` (command `app.palette`, remappable), a visible search button in the top bar (hidden under 480 px) and a "Commands" row at the top of the app menu. Lists every registry command except the player's own keys, labelled `cmd.<id>`, with its current key; type words (all must match, any order), arrows move, Enter runs, Esc closes. Recently run commands come first (stored locally, `overcut.palette.recent`). A command runs through `overcut:command` (the timeline canvas executes what it owns and forwards the rest), so the palette and the keys share one path. Works at 320 px (44 px input and rows). Tests: `tests/unit/palette.test.ts`, `tests/smoke/palette.spec.ts`.

## M2 UX additions
- Context menu key / Shift+F10 (timeline focused, a clip selected): clip menu. Palette only (no default key): "Add media at playhead", "Add as overlay on a new track".
- M2 UX r13 (#241): speed, opacity keyframe and export are registry commands (palette, shortcut dialog, remappable, key shown in the tooltips). `T` speed 2x, `Shift+T` 0.5x (`clip.speedNormal`, back to 1x, has no default key), `Shift+D` add or remove an opacity keyframe at the playhead (`opacityKeyOps`, the Details diamond's edit; "D" for diamond), `Ctrl/Cmd+E` open Export (`EXPORT_EVENT`, handled by the Export button; with nothing to export it says so). Speed and keyframe need a selection (palette: listed disabled with the reason). `Shift+J/K/L` are swallowed by the preview panel's transport keys (`/^[jkl]$/i`), so no default uses them.
- M2 UX r15 (lane A): `Ctrl/Cmd+L` link picture and sound (`edit.link`; Unlink keeps no default key), `Ctrl/Cmd+I` import media (`media.import`), `Alt+S` snapping on or off, `Alt+G` magnetic main track on or off, `Alt+T` focus the timeline; "Add a video track" and "Add an audio track" are palette-only. The canvas-context commands (zoom, select all, Enter, Esc, brackets, arrows, Home/End) now also run when focus is on the page, preview or bin: a document-level listener skips text fields, sliders, menus, dialogs, tabs and a button's Enter/Space, and the preview panel no longer handles ArrowLeft/ArrowRight/Home/End itself, so Shift+Arrow is one second everywhere.
- M2.1 T2-01: `Ctrl/Cmd+G` groups the selected clips (`clip.group`), `Ctrl/Cmd+Shift+G` ungroups them (`clip.ungroup`). No preset binds either; the clip menu and the phone strip offer both.
- M2.1 T2-03: `W` inserts media at the playhead (`edit.insert`, later clips move along), `D` overwrites at the playhead (`edit.overwrite`), `E` extends the selected clip's nearest edge to the playhead (`edit.extend`); "Replace the clip's media…" (`clip.replace`) has no default key. Without a media id the first two use the library's picked card, else its newest. Comma and period stay with nudge and the player, so the Premiere-style `,` / `.` were not free. The CapCut and Premiere presets keep `W` for trim end, so Insert has no key there (palette and the library card's menu still offer it).
- UX r17 (A-10): `Up/Down` (previous/next edit point on any track, overlay ends included) and `Shift+Up/Down` (markers) work with or without a selection; moving the selection to the clip on the lane above/below is `Mod+Up/Down`. `Alt+M` opens the marker list.

## M3 wave 2 (B-03): track Mute and Solo for keyboards and screen readers
- `Shift+O` solos (`track.solo`; "O" of sOlo; `Shift+S` and `Shift+L` stay clear of split and playback). No preset binds it; plain `O` stays the range out point.
  Mute and solo act on the selected clip's **sound** track: with a picture and its linked sound selected, the sound's track switches (before, the picture's
  V1 was picked and the key only said "audio only").
- Every audio track's Mute and Solo are real buttons (`timeline/TrackSwitches.tsx`), named "Mute A1" / "Solo A1" with `aria-pressed`, in a group named
  after the track. They lie exactly over the painted switches (24 px targets), take no pointer events (mouse and touch still hit the canvas as before) and
  show the shared focus ring. Tab order (until M5P-56, below): the timeline canvas, then each audio track's Mute and Solo. A button whose lane is scrolled out is transparent
  and focusing it scrolls its lane into view; on the compact touch header only the focused one shows. Space or Enter flips it (one undo step, announced).
- Tests: `tests/unit/commands.test.ts` (Shift+O in every preset), smoke `tests/smoke/track-a11y.spec.ts` (1440x900, keyboard only: Tab to Mute A1,
  Space, the track is muted and the evaluated frame has no sound segment, Solo with Enter, Shift+O on the selected clip, axe on the buttons).
- M5P-56 (M5 lane AH): every track's Lock and Hide ("Lock V1", "Hide V1") and the "+ Video" / "+ Audio" buttons under the last track ("Add video
  track", "Add audio track", wide headers only) are real buttons the same way. The header column is ONE Tab stop (`role="toolbar"`, "Track headers",
  roving tabindex) placed **before** the timeline canvas, as it sits left of the lanes: Shift+Tab from the timeline enters it on the button focused last
  (first: the first track's first switch); Left / Right move along a track's switches, Up / Down to the same switch of the next track (else the nearest
  one), Home / End to the ends of a row; Tab leaves it. Before, each audio track's Mute and Solo were two Tab stops after the timeline.

## M3 T1-11 (A11Y): keyboard-only paths
- The path per flow, the skip link and the focus rules after import and on opening Export: [keyboard.md](keyboard.md). Proved by `tests/smoke/keyboard-*.spec.ts`.

## M3 T3-07: Help
- `?` (`app.help`, remappable) opens the Help panel (`help.md`), no longer the shortcuts dialog; its Keyboard tab is a cheat sheet from the live keymap with **Change keys…** to this dialog. On a touch phone's compact menu the "Keyboard shortcuts…" row is gone (Help > Keyboard > Change keys… reaches it), so the menu still fits 60% of a 640 px screen.

## M3 final audit (FD-7, P-03): panel keys, the rail, the palette from a field
- `Alt+1` .. `Alt+6` open **Media, Audio, Text, Captions, Voice-over, Details** (`view.panel.*`, command `{ c: "panel" }`, remappable, listed in the palette and the cheat sheet) and put focus on the panel's first control (its collapse button aside): "Add text", "Make captions from speech", the mixer's first switch, Import or the search. Handled by the shell (`App.tsx`), like Help. No default or preset bound Alt+digit; the digit also matches on the physical key (`Digit1`), since Option+digit types another character on a Mac. Not in a text field.
- The tool rail (tablet and desktop) is **one Tab stop**: the open tool, or the one last focused. Up / Down (and Left / Right), Home and End move along it, Enter or Space opens; each tool button carries `aria-keyshortcuts`. Tab from page load to the empty Media panel's Import is 8 presses (skip link, Projects, name, Commands, Theme, Menu, the rail, Import; was 14): the search field is disabled while the bin is empty, and the panel's collapse button comes after its controls in the Tab order (it is still drawn in the header's corner).
- **Typing** (`commands/typing.ts`, P-03): global keys stay out of text fields, text areas, selects and editable content, but not out of inputs that take no text (colour well, checkbox, radio, range, file, buttons). Tab from the Text tab's size field lands on the colour well, and every global key, `Ctrl/Cmd+K` included, did nothing there. `Ctrl/Cmd+K` (`app.palette`) now also opens the palette from inside a text field: the chord types nothing and is the way out to every command.
- Tests: `tests/smoke/keyboard-edit.spec.ts` ("FD-7": Import within 8 Tabs, each panel key from the timeline, Details, the rail's arrows, the palette lists Alt+3; "P-03": the colour well and a field), `keyboard-audio` (rail arrows to Audio), `keyboard-text` (Alt+3), `keyboard-captions` (Alt+4); `tests/unit/commands.test.ts` (the panel keys resolve, Option+digit on a Mac, no conflicts in any preset).

- **Presets never take Ctrl+K (M5P-7).** Ctrl/Cmd+K is the command palette in every preset. "Like Premiere Pro" therefore keeps Split on S and Ctrl/Cmd+B (Premiere's own Ctrl+K split is not used) and says so in a note under the preset picker. Key labels in tooltips, menus and the cheat sheet come from one function (`chordLabel`, ⌘ on Apple devices, M5P-15).

## Palette finds clips, titles and markers (M5P-34)
Typing in the command palette also lists clips, titles and markers whose name holds every typed word, after the matching commands (up to 8, name-starts first, a linked picture + sound pair counts once). Picking one selects the clip and moves the playhead to its start (a marker: just the playhead). No key changes.

## F6 between areas (M5 lane AN)
F6 / Shift+F6 move focus to the next / previous editor area (top bar, media, preview, timeline, details), as in browsers and desktop apps. Bound in every preset (no preset used F6), listed under View in the cheat sheet, rebindable like any command. Smoke: `keyboard-newcomer.spec.ts` (order, wrap, Shift+F6; the newcomer journey reaches Export in 1 F6 + 3 Tab instead of 36 Shift+Tab).
