# Full UX pass, whole app (2026-12-11)

Owner's ask: "Do a full uiux pass on the m4 branch. No past design is sacred, even ones from before any m4 changes. Rethink anything uncomfortable or of
bad ux. Simulate all relevant user stories and make our app the best it can be. Remember we are competing against capcut."
Scope: the whole editor (pre-M4 shell, player, timeline notices, tools), not only M4. The M4 rethink (PR #423, `ux-rethink.md`) already reworked the
Effects tool; this pass did not touch it. Shader and golden files were left alone (a separate thread). `docs/features/ux-decisions.md` D-01..D-08 hold.

## How it was audited
The built `m4` app, driven with Playwright at 360x640 (touch) and 1280x800, with synthetic media: two 720p30 clips with sound (8 s, 6 s), a 20 s MP3 and a
1600x1200 photo. Stories: open the app, import, select a clip, open every tool (Media, Audio, Text, Effects, Captions, Voice-over, Edit), the timeline's
More menu, the app menu, Export, Canvas, Projects; then the CapCut reference (phone: preview, one transport row with time, Play and full screen, timeline
with a centred playhead, bottom tool bar; Audio holds Sounds, Extract and Voiceover; desktop: one player row under the picture).

## What was wrong
| # | Problem | Evidence (before) |
|---|---|---|
| P1 | The player bar took two rows on a phone (shape, start, step, Play, step, end, full screen; then the time, a status slot and Loop) and two rows on a laptop whose stage is under 640 px. CapCut has one row. The second row cost the timeline 44 px on a phone and the picture 52 px on desktop. | `before-1-imported` both sizes |
| P2 | The "Sound runs past the video / Trim to the video" notice found no free slot once three lanes filled the timeline, so it fell back to the toolbar: over More and the selection count on desktop, over Undo, More and Fit on a phone, for its five seconds. | `before-2-selected` both sizes |
| P3 | "Audio" opened only a mixer. A person looking to add music found faders; Voice-over was a separate rail/strip entry. | `before-3-audio` both sizes |
| P4 | At rest the picture's foot showed "S – · I – LUFS" (the meter row), over the picture on a phone. It said nothing until something played. | `before-1-imported` 360 |
| P5 | "Full quality" (paused frames from the original) was a chip in the player bar next to the time; it was re-fitted in five rounds (B-08, UX-31, W3-7) and read as a mystery on a phone. | `before-2-selected` 360 |
| P6 | On a phone sheet, the close button lay on the first row of Media (search), Text (Add text), Captions (Make captions) and Audio. | measured: the button's box met those controls |

## What changed
1. **One player row everywhere** (P1). Phone: the time (with the status ring after it) | step, Play, step | the shape icon and Full screen. Loop moved
   to the timeline's More menu (`tl-loop-row`, a switch; `preview/loopStore.ts` shares the state), Jump to start / end left the phone bar (the timeline
   scrolls there). A narrow desktop stage keeps one row: Jump to start / end leave it (Home / End still work) and the shape chip is its icon.
   The phone picture got the room: at 360x640 with three lanes it is 336x189 (about 262x147 before), with the same lanes in view.
2. **A notice never covers a control** (P2). With no room for the full notice the host tries its compact one-row form, then narrower (two lines), in a
   toolbar gap. An offer that also lives elsewhere (`optional`: "Trim to the video" is in the clip menu and the export dialog) is dropped when there is
   no free slot. Desktop: the notice now sits in the toolbar gap after More. Copy shortened to "Sound runs 1.1 s past the video".
3. **Audio = Add music, Voice-over, Track levels** (P3), like CapCut's Audio bar: two tiles (Add music picks sound files, which land on the timeline at a
   free audio track; Voice-over opens the recorder), then the mixer under "Track levels". Voice-over left the rail and the phone strip (Audio stays
   highlighted while the recorder is open; Shift+R and the palette still open it).
4. **Meters show while sound moves them** (P4): the row fades in while playing; on a phone only the bars (the numbers stay for screen readers).
5. **Full-quality stills** is a switch in the app menu (View, next to Smooth scrubbing), not a chip (P5). The short phone menu lists it only while a lighter copy is in use, as the chip did, so the menu still fits in 60% of a 640 px screen.
6. **Sheet close button** no longer lies on a control (P6): those first rows end before it.

Kept on purpose: the media card's "Smooth editing copy" switch (taking it away when the copy is ready would change the card's height, M2.1-UX-22);
phone Details rows (a sideways drag anywhere on the row edits, so the short track is not the travel, M2.1-UX-19 / D-05 / D-06).

## Before / after
| View | 360x640 | 1280x800 |
|---|---|---|
| Imported, before | ![](img/ux-pass-before-1-imported-360x640.png) | ![](img/ux-pass-before-1-imported-1280x800.png) |
| Imported, after | ![](img/ux-pass-after-1-imported-360x640.png) | ![](img/ux-pass-after-1-imported-1280x800.png) |
| Clip selected, before | ![](img/ux-pass-before-2-selected-360x640.png) | ![](img/ux-pass-before-2-selected-1280x800.png) |
| Clip selected, after | ![](img/ux-pass-after-2-selected-360x640.png) | ![](img/ux-pass-after-2-selected-1280x800.png) |
| Audio, before | ![](img/ux-pass-before-3-audio-360x640.png) | ![](img/ux-pass-before-3-audio-1280x800.png) |
| Audio, after | ![](img/ux-pass-after-3-audio-360x640.png) | ![](img/ux-pass-after-3-audio-1280x800.png) |

## Tests
`tests/smoke/ux-pass.spec.ts` (one player row on phone and desktop, Loop in More on a phone, the notice never on a control, Audio's two actions and
Voice-over from Audio, the close button clear of the first row); `tests/unit/tool-strip.test.ts` (no Voice-over in the strip). Specs that counted the
rail, tapped the phone Loop / Jump buttons or the Full quality chip now follow the new places (reason in each change).

## Open, for a next round
- The media card still carries a switch, a progress line and "On the timeline" under a 2-column thumbnail; CapCut shows a check and the length only.
- The desktop top bar keeps the theme toggle (the desktop menu has no theme row yet).
- Phone: frame step is still two buttons; CapCut has none (precision comes from zoom).
