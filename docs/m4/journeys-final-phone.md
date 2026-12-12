# M4 final UX audit (lane H2): phone, thumbs only

**Run header.** 2026-12-06 06:12 (IST), branch `m4` at `9b6e4d5` (T3-03 speed ramps on top of lane R design round), the prebuilt `apps/web/dist` served with `vite preview` (port 4173), no stored data, `?e2e=bare`. Method: r16 (`docs/m2/ux-r16-brief.md`), baseline `docs/m4/journeys-phone.md` (FP4-1..15), UX decisions register respected (nothing here proposes reversing D-01..D-08). Playwright Chromium, real touch input (`tap`, CDP `Input.dispatchTouchEvent` drags and swipes), iPhone-like 390x844 (hasTouch, isMobile, device pixel ratio 1), plus 360x640 and 320x568 once, plus one pass at 4x CPU (`Emulation.setCPUThrottlingRate(4)`) on E1 and E2.
**Caveats.** No GPU (software GL), so frame rates and shader-compile times are pessimistic; no Safari/WebKit, no real file picker (files fed to the page's file input, `showOpenFilePicker` removed); synthetic media (test pattern clips, green-screen clip). Step times are wall-clock **including** 250-500 ms fixed settle waits after most taps and about 130 ms of touch moves per drag, so compare steps with each other, not with a stopwatch. A "swipe" is a 260-360 px touch drag in the sheet. "Taps" are real touch taps; the Menu > Commands route counts 4 (Menu, Commands, the field, the result). Not tested or not possible here: real touch feel, a real GPU, exporting any of these edits (the transparent-WebM switch was only toggled, no file was written), screen-reader speech, 4x CPU for the new journeys. **Console: no console errors or page errors in any run.** **Overflow: scrollWidth equals the viewport (390, 360, 320) in every state tried, including the Export dialog and the scopes.** Screenshots: `docs/m4/img/final-p-NN-<what>.png` (24, 390x844 unless named 320).
**How the UI is laid out now (differences from the baseline).** Bottom strip, nothing selected: Media, Audio, Text, **Effects**, Captions, Voice-over, Overlay, Split, Canvas, Edit. Clip strip: Back to tools, Split, Delete, Volume, **Effects**, Speed, Edit, Crop, Duplicate, Replace, Extend, Detach, Keyframe. The Effects tool opens a sheet (about 363 px tall at 844) with tabs **Effects | Transition | Colour**, a search field and category chips; effect cards fold when a new one is added. With nothing selected it shows "Effects, transitions and looks" with two buttons (Select the clip at the playhead, Add adjustment layer). Masks and the speed ramp live in the Edit sheet (Video tab: Masks; Speed tab: ramp presets at the bottom). The preview with a sheet open is **360x203** at 390 (baseline 293x165).

## Baseline rows re-run
Rows FP4-1 to FP4-10 are the P1 and P2 rows; FP4-11 to FP4-15 are P3 (quick status).

| ID | Baseline severity | Status | Evidence |
|---|---|---|---|
| FP4-1 transition across the cut did nothing on untouched imports | P1 | **fixed** | Tap clip2, Effects, Transition, Dissolve (4 taps, 1.35 s): `transition:{effect:overcut.dissolve, duration 705600000}` is stored on two fresh imports; the sheet says "The clip before ends with its file, so its last frame is held while the transition plays." (`final-p-03-dissolve-picked`) |
| FP4-2 no Effects/Transitions tool, three sheet-heights of scroll | P1 | **fixed** | An **Effects** button is in both strips (68x56). Clip, Effects: the catalogue is open at once with search and chips; Transition and Colour are tabs (`final-p-01-effects-tool-sheet`). Empty state explains and offers two actions (`final-p-20-effects-empty-state`). Palette finds "effect", "blur", "transition", "look", "chroma" |
| FP4-3 unlabeled slider at the 115 px peek | P1 | **fixed** | The sheet shows about 363 px (was 115); the slider row carries its name above it ("Radius", "Strength", "Contrast"), the number and the diamond (`final-p-02-blur-added`, `-06-look-strength`). Preview is 360x203 with the sheet open. Remaining exception: the transition Duration and Ease sliders have no aria-label and their heading scrolls off on the way (FP5-8) |
| FP4-4 no mark on the timeline at the cut | P2 | **changed** | A small triangle marks the cut, and the second clip shows it (`final-p-04-cut-mark-timeline`). A tap on the mark at (337,470) selected clip1; it is not a way to open or edit the transition, and there is no "add at the cut" |
| FP4-5 looks are text-only chips | P2 | **not fixed** | 20 looks, still 2-3 per row text chips with names wrapped ("Teal and orange"); no thumbnails (`final-p-06-look-strength`) |
| FP4-6 looks and colour tools twice, no search/chips | P2 | **changed** | The catalogue now has a search field, 10 category chips, a Recently used group and descriptions ("vintage" finds Faded vintage). Looks and Colour tools are still in both the catalogue and the Colour tab |
| FP4-7 effect catalogue is a long list, 8 taps and 6 scrolls for 4 effects | P2 | **fixed** | Four effects (vignette, grain, blur, glow): 8 taps, **0 scrolls**, 4.6 s for the four adds (search then pick); folded cards keep the stack readable (`final-p-09-four-effects-folded`) |
| FP4-8 several clips, no copy/paste effects | P2 | **changed** | "Copy effects" and "Paste effects" exist, but only as palette commands (4 taps each, 2.1-2.3 s); paste twice leaves the stack the same size (replace, not append). "Select several" is unchanged: More > Select several, the More sheet stays open after the toggle (its X is needed before a clip tap reaches the timeline) (`final-p-11-select-several-sheet`). Multi-select Effects offers "Add effect to 2 clips" |
| FP4-9 chroma key opacity slider on the key colour, no eyedropper | P2 | **fixed** | Key colour swatch (no alpha) with a **Pick from picture** button; tap on the picture set the key to #00d701; default key removes the pure green at once (`final-p-08-chroma-key`); tolerance drag 691 ms |
| FP4-10 presets start empty, no hint | P2 | **changed** | A sentence now says what a preset is ("Save this clip's effects as a preset to put the same stack on another clip in one tap. Presets stay on this device."). Still no built-in presets. Applying a preset twice keeps 4 effects (replace) |
| FP4-11 second import goes to the bin only | P3 | **changed** | Still "Added to Media" in the bin, but each tile now has a 44x44 "Add as overlay" button: Media, import, overlay icon is 2 taps (1.8 s) and the overlay is selected |
| FP4-12 timeline re-zoom when the sheet opens, section state remembered | P3 | **fixed** | Clip1 left edge is x=227 with and without the sheet; sections are tabs, no collapsed state to lose |
| FP4-13 targets under 44 px | P3 | **not fixed** (partly) | Effect "Repeat edges" box is 24x24 but its label row is 312x44 (fine). Track Mute/Solo on A1/A2 are still 24x24 at 390, 360, 320 |
| FP4-14 preview tiny with sheet open on small phones | P3 | **changed** | Effects sheet open: 360x640 preview 319x180 (was 264x149), 320x568 preview 232x131 (was 154x87); no overflow |
| FP4-15 transition duration cap explained late | P3 | **fixed** | Held-frame transitions have no cap from the clip before; the note above is shown with the chosen transition |

Counts for the 10 P1/P2 rows: **fixed 5** (FP4-1, 2, 3, 7, 9), **changed 4** (FP4-4, 6, 8, 10), **not fixed 1** (FP4-5). All three baseline P1 rows are fixed.

## E1 Blur on a clip (re-run, 1x and 4x CPU)
| # | Step | 1x ms | 4x ms | Taps / swipes / drags | Result |
|---|---|---|---|---|---|
| 1 | Tap clip1 | 324 | 326 | 1 / 0 / 0 | clip strip appears |
| 2 | Tap Effects | 403 | 610 | 1 / 0 / 0 | sheet, catalogue open (`final-p-01-effects-tool-sheet`) |
| 3 | Search "gauss" | 702 | 758 | 1 / 0 / 0 | one card |
| 4 | Pick Gaussian blur | 336 | 587 | 1 / 0 / 0 | blur on, "fx" badge on the clip (`final-p-02-blur-added`) |
| 5 | Drag Radius 60 px | 737 | 1021 | 0 / 0 / 1 | 5.8 on 0-10, preview live and fully visible 360x203 |
| 6 | 10 px drag precision | 569 | 717 | 0 / 0 / 1 | the value jumped 5.8 to 2.1 (see FP5-1) |
| 7 | Type 5 in the number field | 398 | 1057 | 1 / 0 / 0 | accepted |
| | **Total to a tweaked blur (1-5)** | **2.5 s** | **3.3 s** | **4 taps, 0 swipes, 1 drag** | baseline: 5 taps, 3 scrolls, 1 drag, 2.1 s |

4x CPU: nothing failed; the slowest were the number field (2.7x) and the drag (1.4x). Overflow none; targets under 44 px: the "Repeat edges" box only (24x24, inside a 44 px label).

## E2 Transition across the cut (re-run, 1x and 4x CPU)
| # | Step | 1x ms | 4x ms | Taps / swipes / drags | Result |
|---|---|---|---|---|---|
| 1 | Tap clip2 (untouched import) | 294 | 336 | 1 / 0 / 0 | |
| 2 | Tap Effects | 342 | 607 | 1 / 0 / 0 | |
| 3 | Transition tab | 375 | 434 | 1 / 0 / 0 | picker: search, 7 chips, 20 cards (`final-p-03` after the pick) |
| 4 | Tap Dissolve | 335 | 457 | 1 / 0 / 0 | **stored**, 1.0 s, held-frame note |
| 5 | Swipe to Duration (list stays open) | about 4500 | n/a | 0 / 4-8 / 0 | the slider sits about 1000 px below the open 20-card list (260 px swipes moved it 245 px each: 4 swipes) |
| 6 | Drag Duration to 80% | 690 | 1010 | 0 / 0 / 1 | 2.5 s (`final-p-05-transition-duration`) |
| 7 | Close sheet | 329 | 412 | 1 / 0 / 0 | triangle mark at the cut (`final-p-04-cut-mark-timeline`) |
| | **Total to a changed duration** | **about 2 s + swipes** | **2.8 s + swipes** | **4 taps, 4 swipes, 1 drag** | baseline: failed first try, then 12 gestures |

## E3 Colour, looks, saved look with strength
| # | Step | ms | Taps / swipes / drags | Result |
|---|---|---|---|---|
| 1 | Tap clip1, Effects, Colour tab | 368 + 507 + 449 | 3 / 0 / 0 | Show scopes, Looks (20), Colour tools, My looks |
| 2 | Tap Contrast | 382 | 1 / 0 / 0 | tool added, preview hash changed |
| 3 | Drag Contrast | 997 | 0 / 0 / 1 | live |
| 4 | Tap Teal and orange | 478 | 1 / 1 / 0 | applied, "Strength 100%" slider appears (`final-p-06-look-strength`) |
| 5 | Drag Strength to about 20% | 781 | 0 / 0 / 1 | works |
| 6 | Save as my look, name, OK | 356 + 380 | 2-3 / 1 / 0 | "Mine" under My looks (`final-p-24-save-look`) |
| 7 | Remove the look, tap Mine | 351 + 361 | 2 / 1 / 0 | comes back **with a Strength slider (value 21, kept)**: W2-5 fixed on the phone |
| 8 | Select clip2, Effects, Colour, Mine | 618 + 1057 | 5 / 1 / 0 | applied on clip2 (`final-p-07-saved-look-clip2`) |

## E4 Chroma key on greenscreen.mp4 above clip1
| # | Step | ms | Taps / swipes / drags | Result |
|---|---|---|---|---|
| 1 | Tap Media, import greenscreen.mp4 | 552 + 2600 (fixed wait) | 1 / 0 / 0 | bin, "Added to Media" |
| 2 | Tap the tile's overlay icon | 1601-1801 | 1 / 0 / 0 | V2 + A2 created, overlay selected |
| 3 | Tap Effects | 365 | 1 / 0 / 0 | |
| 4 | Search "chroma", pick | 687 + 961 | 2 / 0 / 0 | green gone at once (`final-p-08-chroma-key`) |
| 5 | Pick from picture, tap the green | 325 + 627 | 2 / 0 / 0 | key colour set to #00d701 |
| 6 | Drag Tolerance | 691 | 0 / 0 / 1 | 30 to 65 |
| | **Total import to keyed** | **about 4.3 s without the wait** | **7 taps, 0 swipes** | baseline 7 taps, 4 scrolls, about 8 s |

## E5 Copy effects to another clip, multi-select
| # | Step | ms | Taps / swipes | Result |
|---|---|---|---|---|
| 1 | Tap clip1, Effects, add Vignette, Add effect, blur | 280 + 1663 + 1067 | 6 / 0 | two effects |
| 2 | Close, Menu, Commands, "copy effects", result | 363 + 2205 | 5 / 0 | copied (`final-p-10-palette-effect` shows the palette) |
| 3 | Tap clip2, Menu, Commands, "paste effects", result | 289 + 2297 | 5 / 0 | clip2 has the same two effects |
| 4 | Paste again | 2264 | 4 / 0 | still two effects (replace) |
| 5 | Other route: More, Select several, X, tap clip2, Effects | 364 + 386 + 280 + 304 + 386 | 5 / 0 | "2 clips selected... Add effect to 2 clips" (`final-p-11`); the More sheet stayed open after the toggle |

## E6 Presets and E7 four effects
| # | Step | ms | Taps / swipes | Result |
|---|---|---|---|---|
| 1 | Four effects: clip, Effects, 4x (search, pick) | 1048, 1266, 1173, 1094 | 9 / 0 | vignette+grain+blur+glow, earlier cards folded |
| 2 | Save these effects as a preset, name, OK | 399 + 332 | 2 / 1 | listed with a 44 px delete |
| 3 | Clip2, Effects, tap preset | 692 | 2 / 1 | 4 effects on clip2; again: still 4 (replace) |
| 4 | Play 5 s with four effects | 5000 | 1 | playhead 00:00:04:24 after 5 s (real time), page frame average 16.7 ms, p95 16.7, max 50 ms (software GL; measures the page loop, not the render) |

## New journeys

### N1 Mask on a clip
| # | Step | ms | Taps / swipes / drags | Result |
|---|---|---|---|---|
| 1 | Tap clip1, Edit | 280 + 384 | 2 / 0 / 0 | Edit sheet, Video tab; Masks header is the 6th section |
| 2 | Swipe to Masks, open it | 1277 + 327 | 1 / 2 / 0 | "No masks yet. A mask hides part of the picture: add a shape and move it on the preview." (`final-p-12-masks-section`) |
| 3 | Add mask, Ellipse | 309 + about 600 | 2 / 0 / 0 | ellipse on the preview, 44x44 handles (4 corners, rotate), preview still 360x203 |
| 4 | Drag the mask body on the preview | 573 | 0 / 0 / 1 | moved (`final-p-13-mask-moved`) |
| 5 | Drag Feather | 685 | 0 / 0 / 1 | 34.6 |
| | **Total** | **about 4.5 s** | **5 taps, 2 swipes, 2 drags** | works first time; discoverability in FP5-4 |

### N2 Adjustment layer
| # | Step | ms | Taps | Result |
|---|---|---|---|---|
| 1 | Tap Effects with nothing selected | 415 | 1 | "Effects, transitions and looks" + Add adjustment layer (`final-p-20`) |
| 2 | Tap Add adjustment layer | 920 | 1 | a V2 adjustment clip, selected, tabs Effects and Colour only (no Transition) |
| 3 | Search "sepia", pick | 350 | 2 | the whole picture below turns sepia (`final-p-14-adjustment-layer`) |
Total 4 taps, 1.7 s. The new clip is a narrow purple chip (about 25 px) on the timeline (FP5-10).

### N3 Nested clip: make, open, return
| # | Step | ms | Taps | Result |
|---|---|---|---|---|
| 1 | Tap clip1 | 310 | 1 | |
| 2 | Menu, Commands, "nested", Make nested clip | 2492 | 4 | V1 now holds a nested clip + clip2; 2 sequences |
| 3 | Open it: Menu, Commands, Open nested clip (or Edit > "Open nested clip") | 2297 (palette) | 4, or 2 via Edit | bar "Back to Sequence 1 / Sequence 1 > Nested 1" over the timeline (`final-p-15-nested-open`) |
| 4 | Tap Back in the bar | 333 | 1 | main sequence again |
Total 6 taps (palette) to 10; there is no visible Make nested button on the phone (FP5-5).

### N4 Speed ramp preset
| # | Step | ms | Taps / swipes | Result |
|---|---|---|---|---|
| 1 | Tap clip1, Speed (clip strip) | 343 + 410 | 2 / 0 | Speed tab: 0.5x 1x 1.5x 2x, Freeze, Backwards, Loop |
| 2 | Swipe to the ramp presets | 1199 | 0 / 2 | Ease in, Ease out, Bullet time, Montage, Hero moment |
| 3 | Tap Bullet time | 854 | 1 | 4-point ramp stored; graph 356x140 with 44 px point handles (`final-p-16-speed-ramp`) |
Total 3 taps, 2 swipes, 2.8 s. Only the top of the graph is visible at the peek height.

### N5 Scopes
| # | Step | ms | Taps | Result |
|---|---|---|---|---|
| 1 | Clip, Effects, Colour tab | 311 + 423 + 389 | 3 | |
| 2 | Show scopes | 1153 | 1 | a panel 322 px tall (Waveform, Vector, Levels, close, a text summary "Highlights clipped 0%...") over the whole sheet (`final-p-17-scopes-cover-sheet`) |
At 360x640 the panel is 305 px (y 264) and at 320x568 282 px, the preview stays visible (`final-p-23-scopes-320`). The panel covers every grading control (FP5-3).

### N6 Transparent export switch
| # | Step | ms | Taps / swipes | Result |
|---|---|---|---|---|
| 1 | Export | 1127 | 1 | full-screen dialog, Video tab, presets |
| 2 | Swipe, tap Advanced | 633 + 347 | 1 / 1 | Resolution, Frame rate, Format, Quality, loudness, **Transparent background** (22 px box in a 342x70 row) (`final-p-18-export-advanced`) |
| 3 | Tap Transparent background | about 500 | 1 | Format row disappears; text "Saved as a WebM (VP9) that keeps transparency, with the preview showing a checkerboard. The project background is ignored." (`final-p-19-transparent-on`) |
Total 3 taps. After closing, a clip scaled to 50% showed a black frame, no checkerboard, and reopening the dialog had the box unchecked (FP5-7). No file was exported.

### N7 Saved look with strength: see E3 steps 4-7 (Strength slider kept on a saved look).

### N8 Discovery from the bottom strip
| Check | Result |
|---|---|
| Effects button in the strip, clip selected or not | yes, both strips; 2 taps from a clip to a blur (clip, Effects, search, pick) |
| Empty state | explains and offers "Select the clip at the playhead" and "Add adjustment layer" |
| Effect search | name and description; blur, green screen (finds Chroma key), vintage, glitch, sepia, black and white, sharp, shake all hit; "cinematic" and "zzzz" show "No effect matches. Try another word, or All." (`final-p-21-search-empty`) |
| Palette (Menu, Commands) | "effect" 7 results (open panel, add effect, copy/paste effects, add blur, remove green screen, add vignette); "transition", "look", "chroma", "scopes", "adjust", "nest" hit; **"mask" and "ramp" 0 hits** |
| Transition without a clip | Effects empty state mentions transitions; Transition tab is on a selected clip |

### Small phones (360x640, 320x568)
| Check | 360x640 | 320x568 |
|---|---|---|
| Horizontal overflow (imported, Effects sheet, blur, Transition tab, Colour tab, scopes, Export) | 360 = 360 | 320 = 320 |
| Targets under 44 px | Mute A1, Solo A1 (24x24) and the Repeat edges box (inside a 44 px row) | same |
| Preview with the Effects sheet open | 319x180 (336x189 with no sheet) | 232x131 (241x136) |
| Radius slider | 120x44 | 120x44 |
Images: `final-p-22-effects-320`, `final-p-23-scopes-320`.

## Findings
New findings and baseline rows still open. Severity is in the text.

| ID | What | Source | Lane | State |
|---|---|---|---|---|
| FP5-1 | **P2.** Effect and mask sliders are 120 px wide and the number field sits over their right 31 px (a tap at x 132 and beyond hits the number), so a phone slider has about 89 px of travel: a 10 px drag moved Radius from 5.8 to 2.1, 1 px is 1% of the range. The baseline sliders were 190 px. Fine control needs the number field | E1 steps 5-6, N1 | ui | open |
| FP5-2 | **P2.** After picking a transition the 20-card list stays open, so Duration and Easing are about 1000 px below it (4 swipes of 260 px); "Close the list" is a button at the top that a first-timer would not think to use. A drop from 4 taps to a 12-gesture total | E2 step 5 | ui | open |
| FP5-3 | **P2 (fixed in M5 lane V: a 106 px card that sticks under the tabs, `tests/smoke/lane-v-scopes-sheet.spec.ts`).** The scopes panel is 322 px tall at 390x844 and lies over the whole Effects sheet: you cannot move a colour slider while watching the waveform, you close the scopes (X) and reopen them (2 taps) for each change. At 360x640 it is 305 px | N5 | ui | open |
| FP5-4 | **P2.** Masks are only in Edit > Video, below Transform, Crop and Effects (about two swipes down), not in the Effects tool, the palette ("mask" 0 hits) or its empty state; nothing in the strip says "mask" | N1 steps 1-2, N8 | ui | open |
| FP5-5 | **P2.** "Make nested clip" has no visible button on the phone: only Menu > Commands > type > pick (4 taps, 2.5 s). Open is in the Edit sheet (2 taps), Back is in the bar (1 tap). The clip strip has neither | N3 step 2 | ui | open |
| FP5-6 | **P2.** Copy effects and Paste effects exist only as palette commands (4 taps each, about 2.2 s); no button in the Effects sheet. Carried part of FP4-8: "Select several" is still under More, and its sheet stays open after the toggle, covering the clips | E5 steps 2-5 | ui | open (carried FP4-8) |
| FP5-7 | **P3.** Transparent background: the text promises "the preview showing a checkerboard", but on a phone the dialog is full screen and, after closing it, a 50% scaled clip sat on black (no checkerboard seen); the choice resets when the dialog is reopened. No export was run here | N6 | ui | open |
| FP5-8 | **P3.** The transition Duration and Ease sliders have no aria-label (null), the Transform number fields have none either; the Duration heading scrolls away while the slider is in reach | E2 step 5-6, N1 | ui | open |
| FP5-9 | **P3.** Palette has no entry for mask or speed ramp ("mask", "ramp" 0 hits) and effect search has no synonyms ("cinematic" finds nothing, although the looks include Teal and orange and Moody green) | N8 | ui | open |
| FP5-10 | **P3.** A new adjustment layer is a purple chip about 25 px wide at the default zoom, hard to see or to grab to lengthen on a phone | N2 step 2 | ui | open |
| FP5-11 | **P3.** The speed-ramp presets are at the very bottom of the Speed tab (two swipes), under Freeze frame, Backwards, Loop and the Speed field, and the graph below them is cut by the sheet at the peek | N4 step 2 | ui | open |
| FP4-5 | **P2.** (carried, not fixed) The 20 looks are still text-only chips with no thumbnails; comparing means tapping each | E3 | ui/fx | open |
| FP4-4 | **P2.** (carried, changed) A mark at the cut exists, but it is not tappable to open or add a transition | E2 step 7 | ui | open |
| FP4-6 | **P3.** (carried, changed to P3) Looks and colour tools appear in the Colour tab and again in the catalogue chips Colour and Looks | E1/E3 | ui | open |
| FP4-10 | **P3.** (carried, changed to P3) No built-in presets, only the explanatory sentence | E6 | ui/fx | open |
| FP4-13 | **P3.** (carried, not fixed) Track Mute/Solo buttons are 24x24 | all sizes | ui | open |

Counts (new FP5 rows): P0 0, P1 0, P2 6, P3 5. Carried: P2 2 (FP4-5, FP4-4), P3 3 (FP4-6, FP4-10, FP4-13). No P1 is open.

## Slowest steps
1. **E2 step 5, reaching Transition Duration: about 4.5 s of swipes (4 to 8)** with the 20-card list still open. Single worst step in any journey (FP5-2).
2. **N6 Export, Advanced, Transparent background: 2575 ms** (3 taps and a swipe), and **N3 Make nested clip via the palette: 2492 ms** (4 taps); the palette copy/paste effects take 2.2-2.3 s each (4 taps).
3. **E4 tap the overlay icon on the greenscreen tile: 1.6-1.8 s** (V2 and A2 created, thumbnails); at 4x CPU the largest slowdown was typing a number (398 to 1057 ms) and the drag (737 to 1021 ms); nothing failed.
The time is mostly gestures, not CPU; playback with four effects held real time (5 s in 5 s, p95 frame 16.7 ms) on software GL.

## What works (phone, thumbs)
Every journey could be finished; the three baseline P1 themes (transition no-op, no way in to effects, unlabeled slider at 115 px) are gone. No console errors, no overflow at 390, 360 or 320, preview 360x203 with a sheet open (was 293x165), masks, adjustment layer, nested clip, speed ramp, scopes and the transparent switch are all reachable on a phone, with 44 px handles on masks, ramp points and effect rows.
