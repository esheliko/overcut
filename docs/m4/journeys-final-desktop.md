# M4 final audit: desktop journeys (lane H2)

Run header
- Date: 2026-12-06 04:00 to 04:10 UTC (06:00 to 06:10 IST). Build: `m4` tip `9b6e4d5` ("M4 T3-03: speed ramps"), the already built `apps/web/dist` served by `vite preview` at `http://127.0.0.1:4173` (not rebuilt). Nothing was fixed or committed; only this file and `img/final-d-*.png` were written.
- Persona and method: desktop power user, 1280x800, deviceScaleFactor 1, mouse and keyboard, a fresh browser context per journey, method of `docs/m2/ux-r16-brief.md`. Each step timed with `performance.now()` around the Playwright actions, clicks counted, severities P0 (blocks or loses data), P1 (a CapCut user gives up), P2 (noticeable), P3 (polish). `docs/features/ux-decisions.md` was read; no row below recommends reversing it.
- **Container caveat**: no GPU, software GL (SwiftShader class) and no WebGPU adapter. Frame rates, effect add times and scope refresh are **pessimistic**. Step times include the 0.3 to 1.5 s waits the script puts after an action so the preview can redraw (so each is an upper bound of about 0.3 to 1.2 s over the pure UI latency; slowest steps are ranked with that in mind).
- Driving: File System Access pickers removed with `addInitScript`; files through the Import `<input>`; `/?e2e=bare` only to read the state (`window.__overcutStore`). Test ids were used where a control has no accessible name; where a human would struggle to find it, it is said in the table. Media: `clip1.mp4`, `clip2.mp4` (1080p30, 20 s, sound), `greenscreen.mp4` (green 0,254,0 with a red box, no spill), `music.mp3` (not needed). Scripts: `/tmp/audit/scripts/h2d/`.
- Console: no `error` and no uncaught page error in any journey except the one carried from the baseline (FD5-13 = FD4-17). Warnings seen: `No available adapters` (WebGPU absent in the container, once per load, environment), Chromium "READ-usage buffer" performance warnings from software GL (many, environment), and one `getImageData ... willReadFrequently` Canvas2D warning during a WebM export. Horizontal overflow: 0 px at 1280 in every journey (checked in E1, E5, the scopes, masks, nested and export runs).
- Not possible here: audible output, real GPU frame rates, touch (phone persona), the native colour dialog, spill judged on real spill footage, WebM alpha played in an external editor (a decoded frame of the export was checked with ffmpeg instead).

## Baseline rows re-run (E1 to E7 and the palette)
Journeys E1 to E7 and the Ctrl+K searches were re-run on the same clips. Headline: the whole route now works first time. Blur on a clip is 3 clicks (clip, Effects rail tool, Gaussian blur), against 4 clicks and a scroll at baseline; a transition on two plain clips now applies; chroma key on the green screen keys cleanly on its default colour.

| ID | Baseline sev | Status | Evidence |
|---|---|---|---|
| FD4-1 | P1 | **fixed** | Rail now has an "Effects" tool (Effects / Transition / Colour tabs; clip empty state "No effects yet. Add one..."; with nothing selected "Select the clip at the playhead" and "Add adjustment layer"; the Details panel has a link "Effects, transitions and looks"). Ctrl+K: all 19 baseline words (blur, effect, filter, transition, look, chroma, green, colour, color, preset, vignette, glow, grade, dissolve, fade, wipe, lut, curves, sharpen) hit, against 0 of 20 ([10](img/final-d-10-d-02-effects-nothing-selected.png), [11](img/final-d-11-pal-blur.png)). Palette now lists 130 commands (116). |
| FD4-2 | P1 | **fixed** | Two freshly imported clips, clip2 selected, Effects > Transition > Wipe: written at once (`transition_in` wipe, 1.0 s), note "The clip before ends with its file, so its last frame is held while the transition plays." Mid-blend frame at 0:19 shows the held frame blending, no error ([03](img/final-d-03-e2-04-mid-transition.png)). Play across the cut 4 s fine. |
| FD4-3 | P1 | **fixed** | Palette "green" gives "Remove a green screen (chroma key)": the effect lands with default key colour #00ff00 (was #00b140) and a "Pick from picture" eyedropper button. Matte view of the default: background 0 (fully keyed), box 255 ([07](img/final-d-07-e4-06-matte-default.png)). Eyedropper click on the picture set #00d701 and the key stayed clean. Keyed result on clip1 in [06](img/final-d-06-e4-05-chroma-added.png). |
| FD4-4 | P2 | **not fixed** (not verifiable) | The test clip has no spill: pixel values at five points identical at Spill suppression 0 and 100 again. The label no longer wraps (seen in [06](img/final-d-06-e4-05-chroma-added.png)). Needs footage with green fringes; stays with the device run. |
| FD4-5 | P2 | **fixed** | Catalogue has a search field and category chips (All, Blur and sharpen, Key, Stylise, Colour, Retro, Glitch, Light, Distort, Motion, Looks); "vig" gives one hit and Enter adds it; "Recently used" group appears after use (VHS, Glow, Vignette, newest first). |
| FD4-6 | P2 | **changed** | Stack is now an accordion: each effect is a 44 px row (fold, on/off, trash), one open at a time, Move up/down inside the open card. Four effects: rows plus the open card plus Add effect nearly fit (panel content 631 px in a 410 px viewport, so still one scroll to reach Presets) ([08](img/final-d-08-p3-01-four-effects-top.png)). Presets block is hidden on a clip with no effects and no presets. Better, not gone. |
| FD4-7 | P2 | **changed** | Slider is now 120 px wide (was 23) and a 30 px drag moved 8 to 5.6. Typed 12 into a 10 % blur radius is still clamped to 10 with no message (silent clamp not fixed). |
| FD4-8 | P2 | **changed** | A small triangle mark now sits on the cut and in the clip ([03](img/final-d-03-e2-04-mid-transition.png)). Not fixed: clicking the mark selects the clip before (no transition editor opens) ([04](img/final-d-04-e2-06-click-mark.png)); duration is still a range slider, now 41 px wide, 0.1 to 3 s, no number box ([02](img/final-d-02-e2-03-duration-ui.png)); the Easing select truncates "Ease in an". |
| FD4-9 | P2 | **fixed** | Keyed blur radius at 0:00 and 0:10: the clip on the timeline shows the key diamond at the playhead and an "fx" chip ([01](img/final-d-01-e1-03-keyed.png)); the card header shows a diamond when any value is animated. |
| FD4-10 | P2 | **changed** | Looks now have thumbnails (a sample picture with the look, [05](img/final-d-05-e3-08-both-strength.png)). Transitions are still text-only cards (name only, no animated preview) ([09](img/final-d-09-t-01-transition-cards.png)). |
| FD4-11 | P2 | **fixed** | Preset "Retro blur" applied to clip1 (already had it) and clip2, twice: both clips `blur-gaussian+vhs` after each apply, never doubled. Palette "Paste effects (replace the selected clips' effects)" also replaces: pasting twice leaves `vignette+glow`. |
| FD4-12 | P2 | **fixed** | Palette has "Copy effects" and "Paste effects (replace the selected clips' effects)". Clip1 stack copied, clip2 selected, pasted: 3 and 4 actions each (Ctrl+K, type, Enter), 2.1 s total including the selection click. Ctrl+C on a clip still copies the clip. |
| FD4-13 | P2 | **fixed** | The saved look's slider is labelled "Strength of My warm grade"; the starter look's stays "Strength". (A new overlap in that row: FD5-6.) |
| FD4-14 | P2 | **changed** | The toolbar button now reads "Overlay" and the dialog "Choose an overlay" works; a three-track timeline fits (V2, V1, A1). Not fixed: import still puts every file on V1 in a row, so the spare copy must be deleted first (select, Delete, Overlay, pick = 4 actions, 2.6 s). |
| FD4-15 | P3 | fixed | Effect name no longer cut; "Spill suppression" no longer wraps; long names ("Chromatic aberration") wrap on two lines cleanly. |
| FD4-16 | P3 | **not fixed** | Ctrl+A with 2 clips: Details says "2 clips + linked audio" and the toolbar chip says "2 clips + linked audio", the timeline outlines clip1 only ([21](img/final-d-21-p3-02-ctrl-a.png)). Seen again. |
| FD4-17 | P3 | **not fixed** | Reload with two clips: `Failed to load resource: net::ERR_FILE_NOT_FOUND` once; project, media and the saved preset came back. |
| FD4-18 | P3 | **not fixed** | A saved preset row has the name and "Delete preset P" only: no rename, no thumbnail. Saving gives no toast. |
| FD4-19 | P3 | **not fixed** | The "Drag an edge to trim" hint was still on screen after 22 s, and with three tracks it sits over the ruler: in the adjustment-layer run a click on the ruler hit the toast, not the ruler (playhead did not move). |

P1 baseline rows: 3 of 3 fixed. P2 rows (FD4-4 to FD4-14, 11 rows): 5 fixed, 5 changed (partly fixed, a remainder is carried below), 1 not fixed. All 14 P1+P2 rows: 8 fixed, 5 changed, 1 not fixed.

### E1 to E7 timings (software GL; waits included)
| Journey | Steps and clicks | Result |
|---|---|---|
| E1 blur + keyframe | select clip 1, Effects tool 1 (0.7 s), search + pick Gaussian 3 (1.1 s), type radius 2, key diamond 1, ruler 1, type 2 | 3 clicks to a blur. Keys written at t=0 and 0:10 (`keys` in state), preview blurrier at 0:00 than 0:10 ([01](img/final-d-01-e1-03-keyed.png)). Play 3 s no error. |
| E2 transition | clip 2, Effects, Transition tab, Wipe: 4 clicks, 1.3 s; Dissolve, duration to 2.0 s with 10 ArrowRight: 1.1 s; mid-blend frame, play across the cut | Works with no handle. Duration only by slider (FD4-8 remainder). |
| E3 colour/looks | Colour tab, Exposure, type 1, Teal and orange, Strength ArrowLeft x30 (70 %), Save as my look (inline name field, Save), clip 2, "My warm grade", Strength 50 % | Works. Colour tab stays open for the next clip (no re-open). Saving is an inline field, not a dialog. |
| E4 chroma | import clip1 + green (1), delete spare copy (2), Overlay + pick (2, 2.1 s), palette "green" + Enter (3, 1.5 s) | Clean key on defaults; eyedropper present. |
| E5 copy effects | stack of 2 (4 clicks), palette Copy effects (3), select clip 2 + palette Paste effects (4) | Replace semantics. 11 actions against 13 at baseline for a worse result; most are typing in the palette. |
| E6 presets | save preset (3), multi-select (1), apply (1), reload | Persists across reload; apply is replace. |
| E7 four effects, 5 s play | rAF median 16.7 ms at 0, 1, 2, 3 and 4 effects; p95 18 to 23 ms; max 24 to 98 ms (one 98 ms at 0 effects: start-up); media clock 4:21 to 4:25 in 5 s wall (0.9 of real time, same as baseline); adding each effect 1.4 to 1.8 s with the 1.2 s wait | No lag from the stack; not a proof of per-frame GPU speed. |

## New journey N1: mask on a clip (shape, feather, invert)
Where: Details > "Masks", a collapsed heading under "Crop & flip" and "Effects", below the fold. No rail entry and no palette command ("mask" gives 0 hits). See FD5-4.

| # | Step | Clicks | Time | Result |
|---|---|---|---|---|
| 1 | Select clip, scroll Details, open "Masks" | 2 | 0.8 s | Empty state "No masks yet. A mask hides part of the picture: add a shape and move it on the preview." |
| 2 | Add mask > Ellipse (menu: Rectangle, Ellipse, Triangle, Star, Draw outline) | 2 | 1.3 s | Card with Invert, Position X/Y, Width, Height, Rotation, Feather, Opacity (slider + number + diamond); outline and handles drawn on the preview; the picture outside goes black. |
| 3 | Feather 15 (typed) | 2 | 0.9 s | Soft edge on the preview. |
| 4 | Invert tick | 1 | 1.1 s | Inside of the ellipse hidden, outside shown ([12](img/final-d-12-m-05-invert.png)). |
| 5 | Drag the shape body 150 px on the preview | 1 drag | 1.6 s | x 0.5 to 0.77. One undo step. |
| 6 | Focus a size handle, ArrowRight x5, Ctrl+Z | 7 keys | 1.1 s, 0.6 s | Keyboard resize works, undo reverts it. |
| 7 | Add a Star on top (two masks) | 2 | 1.3 s | Second card. |

The clip shows a small half-disc chip on the timeline. Works end to end, no console error. Rating: fine; discoverability only (FD5-4).

## New journey N2: adjustment layer
| # | Step | Clicks | Time | Result |
|---|---|---|---|---|
| 1 | Effects rail tool with nothing selected | 1 | 0.7 s | Empty state: "Select a clip on the timeline, then pick an effect..." with "Select the clip at the playhead" and "Add adjustment layer" ([10](img/final-d-10-d-02-effects-nothing-selected.png)). |
| 2 | Add adjustment layer | 1 | 1.3 s | 5 s "Adjustment layer" on a new V2 above V1 at the playhead, selected, catalogue open (Effects and Colour tabs, no Transition). |
| 3 | Pick Invert | 1 | 1.3 s | Preview inverts the clips below ([13](img/final-d-13-a-03-adjust-invert.png)). |
| 4 | Playhead inside (2:15) vs outside (12 s, after closing the hint toast) | 2 | 1.0 s each | Inside: red bar shows cyan (0,233,255). Outside: red (255,24,0). The effect is bounded by the layer. |

Works, 4 clicks to "everything below goes inverted for 5 s". A first click on the ruler was eaten by the hint toast (FD4-19).

## New journey N3: nested clip (make from 2 clips, open, return)
| # | Step | Clicks | Time | Result |
|---|---|---|---|---|
| 1 | Select clip 1, Shift+click clip 2 | 2 | 0.5 s | "2 clips + linked audio". |
| 2 | Make nested clip: Ctrl+K "make nested", Enter (also in the clip right-click menu, not in the More menu) | 3 | 2.6 s | One 40 s "Nested 1" clip on V1; sequence "Nested 1" holds 2 video + 2 audio clips. Undo label "Undo making a nested clip". |
| 3 | Details "Open nested clip" | 1 | 1.6 s | Timeline switches to the inner sequence; bar above it: "Back to Sequence 1", breadcrumb "Sequence 1 > Nested 1" ([14](img/final-d-14-n-03-inside.png)). |
| 4 | Edit inside: select clip, Split | 2 | 0.9 s | Inner sequence now 3 clips per kind. |
| 5 | NestBar "Back to Sequence 1" | 1 | 1.3 s | Main sequence, nested clip selected, now a split inside is part of it ([15](img/final-d-15-n-04-back.png)). |

Works. Observations: the parent's A1 lane is empty ("Drop media here") with no waveform or sound indicator for the nested clip, although its sound is mixed (FD5-5); no thumbnails on the nested clip (documented). Note the first "Back" click in my script hit the player's "Back to start" button, a real naming near-clash (two buttons that begin "Back to"; the NestBar one has test id `nest-back`); not rated.

## New journey N4: speed ramp preset
| # | Step | Clicks | Time | Result |
|---|---|---|---|---|
| 1 | Select clip, Details > Speed tab | 2 | 0.7 s | Speed presets, Freeze, Play backwards, Loop; the "Speed ramp" block is below the fold (scroll). |
| 2 | Scroll, Bullet time | 2 | 1.2 s | Graph with 4 points, bezier curves between them, dashed line at average pace; ramp stored `[3x, 0.08x, 0.08x, 3x]` ([16](img/final-d-16-s-02-bullet.png)). Rows with At %, Pace x, Ease to next. |
| 3 | Ease in | 1 | 0.9 s | 2-point ramp, replaced (not stacked). |
| 4 | Seek into the clip, play 3 s | 2 | 0.9 s, 3.3 s | No console error. |

Text says "Sound is muted while a speed ramp is on." The clip shows no ramp mark on the timeline and the waveform is still drawn (FD5-8). Presets: Ease in, Ease out, Bullet time, Montage, Hero moment.

## New journey N5: scopes
| # | Step | Clicks | Time | Result |
|---|---|---|---|---|
| 1 | Alt+V | 1 | 1.6 s | Docked card 400x327 at the lower right: Waveform / Vector / Levels, graticule, text "Highlights clipped 0%, shadows crushed 0%, brightness 50%, colour 96%." ([17](img/final-d-17-sc-01-scopes.png)). |
| 2 | Vector, Levels, back to Waveform | 3 | 1.0 s each | All three draw. |
| 3 | Play 3 s with scopes open | 2 | 3.3 s | No error. |
| 4 | Escape | 1 | 0.5 s | Closes when focus is in the panel; when focus was on the player button the panel stayed (FD5-9). Alt+V toggles closed. Colour tab "Show scopes" button also opens it. |
| 5 | Apply look Noir while the scopes are open and paused | 1 | wait 10 s | Preview turned grey but the summary stayed at "colour 96%" for 10 s and after switching tab; it updated only after a seek ("clipped 32%, brightness 81%, colour 0%"). A typed Exposure +2 showed no change either ([18](img/final-d-18-sc-04-noir-scopes.png)). FD5-1. |

## New journey N6: transparent WebM export
| # | Step | Clicks | Time | Result |
|---|---|---|---|---|
| 1 | Export, Advanced | 2 | 1.2 s, 0.7 s | Advanced lists Resolution, Frame rate, Format (MP4, two WebM), Quality, Loudness, then a "Transparent background" checkbox at the bottom ([19](img/final-d-19-x-02-advanced.png)). On MP4 its hint says "The picture gets the project's background colour." |
| 2 | Pick WebM (VP9), tick Transparent | 2 | 1.0 s | Hint: "Saved as a WebM (VP9) that keeps transparency, with the preview showing a checkerboard. The project background is ignored." |
| 3 | Export a 0.6 s clip with an ellipse mask | 1 + Save | 3.4 s | "Your video is ready", WebM, 225 KB. Decoded the downloaded file with ffmpeg: VP9, `alpha_mode=1`, corner pixel (0,0,0,0), centre (0,14,253,255): alpha is real. |
| 4 | Look for the checkerboard | 1 | | Visible only as a sliver behind the open modal. After closing the dialog the editor preview is plain black ([20](img/final-d-20-x-08-checker-preview.png)) and the tick is off when the dialog is reopened. FD5-3. |

## New journey N7: effect and transition discovery
| Route | Clicks / keys | Result |
|---|---|---|
| Empty editor, first look | 0 | Rail shows Media, Audio, Text, Captions, Voice-over, **Effects**. Details with nothing selected has the accent link "Effects, transitions and looks" ([10](img/final-d-10-d-02-effects-nothing-selected.png)). |
| Details link, then "Select the clip at the playhead" | 2 | Effects tool opens with that clip selected. 0.7 s and 0.4 s. |
| Rail Effects tool with a clip | 1 | Catalogue open straight away (no extra "Add effect" click on the first effect), search, chips ([10](img/final-d-10-d-02-effects-nothing-selected.png) for the empty state). |
| Ctrl+K "blur" / "transition" / "green" | 3 | "Add blur" (Gaussian blur added, 1.6 s), "Add a transition…" opens the Transition tab with the search focused, "Remove a green screen (chroma key)". |
| Effect search | 2 | "vig" gives Vignette alone; Enter adds the first match. |
| Recently used | after 3 effects | "RECENTLY USED" group first: VHS, Glow, Vignette. |
Not found by the palette: "mask" (0), "ramp" (0), "alpha" (0). See FD5-4.

## New journey N8: saved look with strength slider
Covered in E3: Teal and orange at 100 %, Strength 70 % (30 ArrowLeft, 1.9 s), "Save as my look" (name field, Enter, 1.3 s), reapplied on clip 2 (0.97 s), "Strength of My warm grade" slider at 100 %, then 50 % (50 keys, 3.5 s). The slider now scales a saved look (it did not exist at M3 baseline for starter-pack-saved looks). The look list has thumbnails; two slider labels differ. Layout issue in the row: FD5-6 ([05](img/final-d-05-e3-08-both-strength.png)).

## New journey N9: copy/paste effects and preset replace
Done in E5 and E6: "Copy effects" on clip 1 (vignette + glow), paste on clip 2, second paste leaves the same two effects; preset applied to a clip that already has it leaves one set. One undo reverts all clips of a multi-select apply (baseline behaviour kept; not re-timed).

## Findings
Counts: new rows FD5-1 to FD5-7 and FD5-9: P0 0, P1 0, P2 5 (FD5-1 to FD5-5), P3 3 (FD5-6, FD5-7, FD5-9). Carried baseline rows (old ID in the text): P2 5 (FD5-8, 10, 11, 12, 14), P3 3 (FD5-13, 15, 16, covering FD4-16 to FD4-19). P1 still open: none.

| ID | What | Source | Lane | State |
|---|---|---|---|---|
| FD5-1 | P2: Scopes do not refresh after an effect or look change while paused. Noir applied: preview grey, summary stayed "colour 96%" for 10 s and after switching scope; Exposure +2 changed nothing; only a seek or play updates it. This contradicts `scopes.md` ("paused, a change refreshes at once") and a colourist would grade against a stale scope. May be software-GL timing (the capture runs after the next present): confirm on a device before fixing. | N5 step 5 | ui | open |
| FD5-2 | P2: The scopes card is 400x327 and docks over the lower right of the editor at 1280x800: it covers the timeline from about 0:23, the ruler, the "1 clip + linked audio" chip and part of the player-side toolbar; it cannot be moved. Closing is easy (X, Alt+V). Suggest smaller default or docking beside the preview. | N5 step 1 | ui | open |
| FD5-3 | P2: Transparent export cannot be checked in the editor. The checkerboard preview shows only behind the open export modal (a sliver at its edge); the dialog's poster is a black film icon; after closing the dialog the preview is plain black and the Transparent tick is off when it is reopened. The export itself is correct (alpha verified in the file). | N6 steps 2 and 4 | export / ui | open |
| FD5-4 | P2: New M4 tools are findable only by scrolling Details: Masks is a collapsed heading below "Crop & flip" and "Effects"; Speed ramp is below Freeze/Loop in the Speed tab; the palette has no "mask" or "ramp" command (0 hits each, also "alpha"). Same class of problem as FD4-1, which the rail Effects tool solved for effects. | N1, N4, N7 | ui | open |
| FD5-5 | P2: A nested clip hides its sound on the parent timeline: A1 is empty ("Drop media here") although the inner sound is mixed, so a user reads it as lost audio; no waveform, no speaker mark on the nested clip. (No thumbnails on a nested clip is documented.) | N3 step 2 | timeline | open |
| FD5-6 | P3: In the starter look row the "Strength 100%" slider and the remove (trash) button overlap: the value text is drawn on the slider track and the trash sits on the track end ([05](img/final-d-05-e3-08-both-strength.png), [18](img/final-d-18-sc-04-noir-scopes.png)). | E3, N8 | ui | open |
| FD5-7 | P3: Speed ramp leaves no mark on the clip (no chip, speed badge or curve) and the waveform stays drawn although the sound is muted, so a ramped clip looks like an untouched one and silently loses sound (the note is only in the Speed tab). Also the transition Easing select truncates its value ("Ease in an"). | N4 step 4, E2 | ui | open |
| FD5-8 | P2 (carried FD4-4): Spill suppression still not verifiable on the test clip (identical output at 0 and 100); needs green-fringed footage on a device. | E4 | fx | open |
| FD5-9 | P3: Escape closes the scopes only when focus is inside the panel; after clicking the player or timeline it does nothing (Alt+V does close it). | N5 step 4 | ui | open |
| FD5-10 | P2 (carried FD4-7 remainder): A typed value above a slider's maximum is clamped silently (12 became 10 for blur radius), no message. | E1 | ui | open |
| FD5-11 | P2 (carried FD4-8 remainder): A transition's duration is a 41 px range slider with no number box; the new cut mark does not open the transition (clicking it selects the clip before). | E2 | ui | open |
| FD5-12 | P2 (carried FD4-10 remainder): Transition cards are text only (no animated preview, no thumbnail) while looks now have thumbnails. | E2 | ui / fx | open |
| FD5-13 | P3 (carried FD4-17): one console error `net::ERR_FILE_NOT_FOUND` after a reload with two clips on the timeline. | E6 | persist | open |
| FD5-14 | P2 (carried FD4-14): Import still puts every file on V1; putting the green screen above a clip needs delete of the spare copy, Overlay, pick (4 actions, 2.6 s). The Overlay button is now labelled. | E4 | ui | open |
| FD5-15 | P3 (carried FD4-16, FD4-18): Ctrl+A outlines only the first clip while Details counts all; saved presets and looks cannot be renamed and show no thumbnail or confirmation. | E5, E6 | ui | open |
| FD5-16 | P3 (carried FD4-19): the first-run hint toast stays on screen for over 22 s and covers the ruler once three tracks exist, eating a click on the ruler. | N2 | ui | open |

## Slowest steps (container, software GL, waits of 0.3 to 1.5 s included)
1. **Make nested clip via Ctrl+K "make nested" + Enter: 2.6 s** (3 actions; includes the 1.5 s wait; the rebuilt timeline and the preview redraw).
2. **Overlay button and pick greenscreen (new V2): 2.1 s**, and **select clip 2 + palette "Paste effects": 2.1 s** (tie).
3. **Adding any effect: 1.4 to 1.8 s** (first-use shader compile; includes a 1.2 s wait); export of a 0.6 s WebM alpha clip 3.4 s, a 3 s play excluded.
UI clicks that open panels (Effects tool 0.7 s, Details tabs 0.7 s, Alt+V 1.6 s mostly wait) are comfortably under a second of real latency.

## Counts
New: **P0 0, P1 0, P2 5, P3 3**. Carried from baseline: P2 5, P3 3 (rows). Baseline P1 rows: 3 of 3 fixed. Baseline P2 rows (FD4-4 to FD4-14): 5 fixed, 5 changed, 1 not fixed.

Screenshots: `docs/m4/img/final-d-01-*.png` to `final-d-21-*.png` (1280x800, deviceScaleFactor 1).
