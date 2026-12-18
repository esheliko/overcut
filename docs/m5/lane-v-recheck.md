# M5 lane V: re-check of the open P2/P3 rows on the m5 build (2026-12-13)

Method: rows from `docs/m4/journeys-final-{phone,desktop,tablet-keyboard}.md` and the editing-polish backlog (items 7-13), checked against m5 at 5ac2fe0 by driving the built app (Playwright, 360x640 and 1280x800) or reading the code path. Screenshots: `/mnt/project-files/m5/lane-v/`.

| Row | Now | Evidence |
|---|---|---|
| Nested "♪ sound" chip (#478) | Fixed (#481) | only when an unmuted inner audio clip is above volume 0; `tests/unit/nested-sound-chip.test.ts` |
| FP5-3, FT5-12 scopes over the sheet / timeline | Fixed | docked in the Effects tool; #481 makes the phone card 106 px and sticky |
| FP5-7 transparent checkerboard | Fixed (#478) | |
| FP5-8 unlabelled sliders | Not reproduced | no unlabelled input on the Edit, Effects, Colour or Mask tabs at 1280x800; the transition Duration is a labelled RangeRow |
| FP5-9, FT5-7 palette has no mask / ramp | Fixed | commands `fx.mask`, `fx.ramp` |
| FP5-11, FT5-13 ramp presets two swipes down | Fixed | Speed is two parts; ramp part follows the one-tap actions (`Speed.tsx`) |
| FP4-13 Mute/Solo 24 px | Fixed on touch | the compact header is one 44 px target (`header.ts`); the mouse header keeps 22 px switches with 3 px slop |
| FD5-6 Strength slider overlaps trash | Fixed | full-width slider, trash on the title row (screenshot, 1280x800) |
| FD5-7 ramp leaves no mark | Fixed (batch 3) | a "ramp" chip is drawn (`draw.ts`); the ramped sound is stretched, not muted (`stretch_ramped`); a reversed clip's waveform is now drawn faded (`scene.reversed`) |
| FD5-13 ERR_FILE_NOT_FOUND after reload | Not reproduced | two clips, reload: no failed request and no console error |
| FD5-15 Ctrl+A outlines one clip | Fixed | both clips outlined (screenshot); preset rename and thumbnail: open (feature) |
| FD5-16 hint toast stays 22 s | Fixed | shown once for 3 s (`TrimHint.tsx`) |
| FD5-9 Escape closes scopes from anywhere | Intended | Escape would change meaning by context (shortcut rule); Alt+V toggles |
| FT5-8 Alt/Ctrl chords ignored in number fields | Intended | on Mac Alt+key types symbols, Ctrl+A/C/V/Z must stay text editing |
| FP5-10 adjustment layer chip narrow | Fixed (batch 3) | a new layer under 90 px wide zooms to itself (Shift+Z behaviour; Fit goes back); `tests/smoke/lane-v-fixes.spec.ts` |
| FT5-11 no chords for copy/paste effects, open/leave nested | Open | new chords need an owner choice of keys |
| FT5-6, FT5-9, FT5-10, FP4-6, FP4-10 | Open | three tab stops per parameter, silent slider/keyframe announcements, two category chip rows, built-in presets: design work on effects/** (M4 thread's files) |
| Backlog 7 notices | Done by lane H (#452, #460) | |
| Backlog 8 lanes | Thin lanes (round 9) and Mute/Solo above; the tiny piece between cuts (A7) now zooms to the piece (batch 3); Fit with a long song (A9) is fixed (`fitSeconds` ignores music past the picture); the empty half before the centre playhead (A8): not checked |
| Backlog 9 audio you can see | Volume line and fade ramp exist (`audioEdit.ts`) and the mixer has per-track faders; per-track meters and multi-clip volume: open |
| Backlog 10 cutaways | Whole-second trim snap and overlays that follow speed done by lane L (#462, #465); Overlay ignoring the selected clip: open |
| Backlog 11 titles | Words on title clips and Name/Role fields done; "8 %" size label: tooltip "Text height as a percent of the picture height" (batch 3; a "% of height" unit wrapped and clipped in the 1280 Details panel, so it stayed a tooltip); outline suggestion, bold-only fonts: open |
| Backlog 12 export | Lane Q (#468): true sizes, AAC, plain words |
| Backlog 13 the rest | History list (lane L) done; phone strip arrow, small labels, Go to time box, focus frame, Split shortcut: not checked, open |

Proposed ledger rows for what stays open: (1) muted/ramped clip waveform; (2) auto-zoom on a new adjustment layer; (3) title size label; (4) A7/A8/A9 timeline items; (5) per-track meters and multi-clip volume; (6) the M4-owned effects rows above.

## Batch 4 (effects rows, now M5-owned)
- Starters: colour temperature starts at 0.6, colour wheels at shadows [0.4,0.65,1] / highs [1,0.75,0.45]; both visibly change the picture (shots `starter-after-*`, `wheels-after-*`).
- FT5-10: the effect category chips are one tab stop (arrows, Home, End move between them), so the first result is not ten Tabs away.
- FD5-15: a saved preset or look can be renamed in place (pencil button, Enter keeps, Escape drops); `renamedPreset` is unit tested.
- A8: not reproduced: with two clips the timeline starts with the clips at the left edge.
- FP4-6: intended (lead decision): the Looks and Colour chips stay in the Effects catalogue, where a newcomer looks for filters; the Colour tab is the shortcut.
- FT5-9: fixed (batch 5): the keyframe diamond in the transform fields, the transform group, an effect and a mask says "<name>: keyframe added / removed" in the polite live region (`tests/smoke/lane-v-fixes.spec.ts`). Slider changes are announced by the range input itself.
- Left open: FT5-6 (three tab stops per parameter: needs a design call on the keyframe and number stops), FP4-10 (built-in presets: content, not code).
