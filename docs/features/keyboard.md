# Keyboard-only use (M3 T1-11 A11Y, B-04)

Every M1-M3 flow can be done with the keyboard alone on desktop. CI proves it with the `tests/smoke/keyboard-*.spec.ts` suite (desktop 1280x800).
Key bindings themselves live in [shortcuts.md](shortcuts.md) (registry, presets, remap). This page is the path per flow.

## Behaviour
- **Skip link** (B-04): the first Tab stop of the editor is "Skip to timeline" (`App.tsx`, `.skip-link`). Off screen until focused, then a 44 px pill at the
  top left; Enter focuses the timeline canvas (`#timeline` wraps it). 1 Tab from page load to the timeline (acceptance: at most 3). `Alt+T` does the same from anywhere outside a text field.
- **After an import** from the media panel's Import control, focus goes to the first new card once it is ready (before: the empty-state button vanished and
  focus fell to "Collapse Media"). Only when focus was lost or is still in the panel; an import by drop, `Ctrl/Cmd+I` or the preview's Import keeps focus where it is.
- **Export dialog** opens on its first control (Video / GIF & stills), not the heading; Export is 5 Tabs on (was 8). Later views (progress, done, error) still start at their heading.
- **F6 / Shift+F6** (M5 lane AN): focus jumps to the next / previous area: top bar, media, preview, timeline, details (wraps; hidden areas skipped; a field is no obstacle since F6 types nothing; an open dialog keeps focus). Focus lands on the area's first control and the area's name is announced. No preset bound F6 before (`a11y/regions.ts`, `view.nextRegion` / `view.prevRegion`).
- **Theme menu**: opens on the checked row; Up/Down/Home/End move between the four themes (it was a `role="menu"` without arrow keys).

## Keyboard path per flow (what the specs do)
| Flow | Path | Spec |
|---|---|---|
| Reach the timeline | Tab (skip link), Enter | keyboard-edit |
| Import media | Tab to "Import media" (8 Tabs from load, FD-7) or `Alt+1`, Enter, pick files (focus lands on the new card); or `Ctrl/Cmd+I` anywhere outside a field | keyboard-edit, all |
| Open a panel | `Alt+1` Media, `Alt+2` Audio, `Alt+3` Text, `Alt+4` Captions, `Alt+5` Voice-over, `Alt+6` Details, `Alt+7` Effects (M4): focus lands in the panel. The rail is one Tab stop; arrows move along it (FD-7) | keyboard-edit |
| Add to timeline | On a media card: Enter (Shift+Enter as overlay) | keyboard-edit |
| Select a clip | `Alt+T`, Enter picks the clip under the playhead; `Mod+Left/Right` select the previous / next clip (plain arrows always step the playhead, EP-2) | keyboard-edit |
| Trim | `Q` / `W` or `[` / `]` to the playhead (W is insert only in the Final Cut preset); `Alt+,` / `Alt+.` end by a frame; `Alt+Shift+,` / `Alt+Shift+.` start | keyboard-edit |
| Split / move / delete | `S`, `Mod+B` or `C`; `,` / `.` nudge a frame, `Alt+Up/Down` lane, `Mod+Alt+Left/Right` hop; Delete (Shift+Delete ripple) | keyboard-edit |
| Undo / redo | `Ctrl/Cmd+Z`, `Ctrl/Cmd+Shift+Z` | keyboard-edit |
| Play / pause / seek | Space; Home/End; `Alt+Shift+Left/Right` 30 frames (plain arrows step a frame, Shift+arrows a second, selection or not) | keyboard-edit |
| Details: transform | Shift+Tab from the timeline into Details; type in the number fields; sliders take arrows | keyboard-inspector |
| Keyframes | The field's diamond (Enter), or `Shift+D` (opacity) at the playhead | keyboard-inspector |
| Speed / volume / fades | Details tabs are one Tab stop: arrows to Speed or Audio, Tab to the preset / field | keyboard-inspector |
| Text title | `Alt+3` (focus on "Add text"), Enter; Tab to the words and the colour hex (Enter) or swatches | keyboard-text |
| Subtitles | `Ctrl/Cmd+I` an `.srt`: the first cue is selected with focus in its words; Tab to start / end (Enter) | keyboard-text |
| Mixer | The rail (one Tab stop), Down to "Audio", Enter (or `Alt+2`); Tab to Mute / Solo (Space or Enter), the fader (arrows), Duck (Space) | keyboard-audio |
| Noise reduction | Details > Audio, Tab to "Reduce noise", Space | keyboard-audio |
| Export | Shift+Tab to Export (or `Ctrl/Cmd+E` outside a field), Enter; Advanced (Enter) and arrow keys in each chip row; Space on Burn in; Tab to Export, Enter; Save and the sidecar buttons, Enter; Esc closes | keyboard-export |
| Onboarding | The guide takes focus; Tab to Next; Esc skips it for good | keyboard-project |
| Projects | Tab to the name (type, Enter); "Projects" (Enter); "New project"; a card's Open | keyboard-project |
| Settings | Canvas button, Enter; shape tiles are a radio group (arrows); Apply. Theme button: arrows, Enter. Menu: arrows to "Keyboard shortcuts…", Enter; Esc returns focus | keyboard-project |

Not covered yet: captions (speech to text) and on-device model download, to add after the captions lane merges.

## Edge cases
- In a text field (cue words, project name) global chords such as `Alt+T` and `Ctrl/Cmd+E` do nothing; Tab / Shift+Tab leave the field.
- The skip link is not rendered on the projects home (there is no timeline).

## Test plan
- `tests/smoke/keyboard-only.ts`: the `test` fixture fails the test on any pointer call (`page.mouse`, `page.touchscreen`, `page.click`…, `Locator.click/tap/hover/fill/check/setInputFiles/focus`…). Files come in through the file chooser that Enter on an Import control opens (`pickFiles`); the web pickers are removed so the `<input type=file>` and download paths run.
- `keyboard-edit`, `keyboard-inspector`, `keyboard-text`, `keyboard-audio`, `keyboard-export`, `keyboard-project` (`.spec.ts`): one per group of flows above, desktop only, run with `--repeat-each=3` before a push.
