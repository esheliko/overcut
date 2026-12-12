# M4 baseline: effects, transitions and looks, phone journeys (thumbs only)

**Run header.** 2026-12-06 00:35 (IST), branch `m4` (checkout HEAD ref was `claude/project-thread-hhpn4r`; commit not read, git not touched), the prebuilt `apps/web/dist` served with `vite preview` (port 4173), no stored data, `?e2e=bare`. Method: r16 (`docs/m2/ux-r16-brief.md`): persona journeys, each step timed and screenshotted, findings rated P0 (blocks the task or loses data), P1 (a CapCut user would give up or be confused), P2 (noticeable), P3 (polish). Playwright Chromium headless shell with real touch input (`tap`, CDP `Input.dispatchTouchEvent` drags). Persona: phone, thumbs only, iPhone 13 emulation (390x844, hasTouch, isMobile; device pixel ratio set to 1 to keep PNGs small), plus 360x640 and 320x568 once for overflow and 44 px targets.
**Caveats.** No GPU (software GL), so frame rates are pessimistic; no Safari/WebKit, no real file picker (files are fed to the page's file input, `showOpenFilePicker` removed). Times are wall-clock per step **including Playwright waits** (200-500 ms fixed settle waits after most steps, a slider drag is about 130 ms of touch moves plus 300 ms settle), so compare steps with each other, not with a stopwatch. "Taps" are real touch taps; "scrolls" are the times a control was off screen or under the bottom bar and had to be scrolled to (the script used `scrollIntoView`, a person would swipe the sheet: count each as one gesture); "drags" are touch drags. The 4x pass uses CDP `Emulation.setCPUThrottlingRate(4)` and covers the effect tweak (E1) and the transition (E2) as asked. Media: `clip1.mp4`, `clip2.mp4` (1080p30, sound, 20 s and 20 s; 14.1e9 ticks = 20 s), `greenscreen.mp4` (green with a red box, 10 s), `music.mp3` (not needed). Not tested or could not be: real device touch feel, WebGPU vs WebGL2 differences, E7 on a phone GPU, frame-exact look of a mid-transition frame, key edge quality at export, exporting any of these edits, 4x CPU for E3-E7. `base-p-51` is 178 KB (a playing frame; over the 150 KB target). Console: **no console errors or page errors in any run.** Screenshot names: `docs/m4/img/base-p-NN-<what>-390.png` (and `-360`, `-320`).
**How the UI is laid out (needed to read the tables).** Bottom strip with no clip selected: Media, Audio, Text, Captions, Voice-over, Overlay, Split, Canvas, Edit. With a clip selected: Back, Split, Delete, Volume, Speed, Edit, Crop, Duplicate, Replace, Extend, Detach, Keyframe. There is **no Effects, Filters or Transitions button anywhere in either strip.** Everything lives in Edit (a bottom sheet, tabs Video | Audio | Speed), Video tab, sections in this order: Transform (open), Crop and flip, **Effects**, **Colour and looks**, Keyframe graph. In the opened peek sheet the scrolling area is 115 px tall at 390x844; the Effects header sits 322 px below the top of that area (about three sheet-heights of scroll), Colour and looks 367 px.

## E1 Import 2 clips, add a blur to one clip, tweak a parameter
Start: app open, tap Media, feed both files (clips land V1 + A1, 2 clips). 1x = normal, 4x = CPU throttled 4x. Times in ms.

| # | Step | 1x | 4x | Taps / scrolls / drags | Result |
|---|---|---|---|---|---|
| 1 | Tap clip1 on the timeline | 356 | 392 | 1 / 0 / 0 | picture and sound selected (selection count 2), clip strip appears (`img/base-p-01-clip-selected-strip-390.png`): no effect entry in it |
| 2 | Tap Edit | 255 | 395 | 1 / 0 / 0 | sheet at peek: Video tab, Transform rows only; Effects not visible (`base-p-02-edit-sheet-peek`) |
| 3 | Open Effects section (header is below the fold) | 260 | 503 | 1 / 1 / 0 | "No effects yet. Add one to change how this clip looks." + a dimmed Add effect (`base-p-03-effects-section`) |
| 4 | Tap Add effect | 98 | 138 | 1 / 0 / 0 | catalogue opens in the same sheet: about 75 entries in 9 groups (Blur and sharpen, Key, Stylize, Colour, Retro, Glitch, Light, Distort, Motion, Look), no search (`base-p-04-effect-picker`) |
| 5 | Pick Gaussian blur (scroll the list) | 264 | 352 | 1 / 1 / 0 | blur on, preview blurred at once; card shows Radius slider, number, keyframe diamond, "Repeat edges" checkbox (`base-p-05-blur-added`) |
| 6 | Drag Radius slider to 70% | 874 | 993 | 0 / 1 / 1 | 7.2 %; preview updates live while dragging, **preview stays fully visible** (293x165 px, nothing covers it); but the slider's name "Radius" has scrolled out of the sheet, only a bare slider and "7.2 %" show (`base-p-06-blur-slider`) |
| 7 | Drag the sheet handle up | 370 | 344 | 0 / 0 / 1 | sheet grows by about 50 px only, preview still visible (289x163) (`base-p-07-sheet-enlarged`) |
| 8 | Type 50 in the number field | 228 | 455 | 1 / 0 / 0 | value accepted |
| | **Total to a tweaked blur (steps 1-6)** | **2.1 s** | **2.5 s** | **5 taps, 3 scrolls, 1 drag** | about 9 gestures |

First-time discoverability: nothing in the strip says "effect"; the tool is behind Edit, then a collapsed section below three sheet-heights of scroll. A person who does not already know the word "Edit" opens Transform sliders, and likely stops there. 4x CPU: nothing failed, steps cost 1.1-2x; the drag took 993 ms against 874 ms. Targets: all tapped controls >= 44 px except the "Repeat edges" checkbox box (24x24; its label row may also take the tap, not tested). No horizontal overflow (scrollWidth 390).

## E2 Add a transition across the cut and change its duration
| # | Step | 1x | 4x | Taps / scrolls / drags | Result |
|---|---|---|---|---|---|
| 0 | **First-timer attempt on the two untouched imports**: tap clip2, Edit, Effects, Choose a transition, Dissolve | 1843 | n/a | 5 / 3 / 0 | **nothing is applied** (clip data has no transition). The Dissolve card turns selected; the only message is a grey sentence below the duration and easing rows: "The clip before has 0.0 s of footage left after its end, so the transition cannot be longer." (`base-p-09-transition-blocked-no-handle-390.png`). There is no hint to trim the first clip first |
| 1 | Workaround: tap clip1, drag its right end handle in by 25 px | 1413 | 1443 | 1 / 0 / 1 | clip1 shortened, clip2 slides left (magnetic), clip1 now has spare footage |
| 2 | Tap clip2 (the incoming clip) | 309 | 324 | 1 / 0 / 0 | picture + sound selected (`base-p-10-clip2-selected`) |
| 3 | Tap Edit | 103 | 315 | 1 / 0 / 0 | |
| 4 | Open Effects section | 469 | 429 | 1 / 1 / 0 | the transition lives here as "Transition in" with a "Choose a transition" button, below the effect list, Presets and Save (more scrolling) |
| 5 | Tap Choose a transition | 252 | 314 | 1 / 1 / 0 | picker with search, 7 category chips and 20 cards in groups (`base-p-11-transition-picker`) |
| 6 | Tap Dissolve | 269 | 410 | 1 / 1 / 0 | transition stored: Dissolve, 1.0 s (`base-p-12-transition-picked`) |
| 7 | Scroll to Duration | 36 | 99 | 0 / 1 / 0 | slider 332x44, **its name and value are out of view** (`base-p-13-transition-duration`) |
| 8 | Drag Duration slider to 80% | 760 | 1090 | 0 / 0 / 1 | duration 1.0 s -> 2.5 s (stored 1,764,000,000 ticks = 2.5 s); the picture does not show a result, only the slider (`base-p-14-duration-changed`) |
| 9 | Tap Play (sheet still open) | 1613 | 1636 | 1 / 0 / 0 | plays; the sheet covers tracks A1 and anything under V1 (`base-p-15-playing`) |
| | **Total with the workaround (steps 1-8)** | **3.6 s** | **4.5 s** | **6 taps, 4 scrolls, 2 drags** | about 12 gestures, after a failed first attempt of 5 taps |

Preview: stays visible (293x165) the whole time. There is **no transition marker, chip or badge on the timeline at the cut** visible in the screenshots, and no way to start from the cut itself (CapCut puts a small button at the cut); the transition is a property of the second clip. I did not find one; it is a gap I could not rule out for a collapsed/zoomed timeline. Not examined: frame content in the middle of the transition on a phone.

## E3 Colour tools, apply a look, save own look, re-apply
| # | Step | ms | Taps / scrolls / drags | Result |
|---|---|---|---|---|
| 1 | Tap clip1, Edit | 434 + 123 | 2 / 0 / 0 | |
| 2 | Open "Colour and looks" (a second section under Effects) | 483 | 1 / 1 / 0 | "Colour tools" chips: Contrast, Exposure, Colour mixer, Saturation, Temperature, Highlights and shadows, Colour wheels, Curves, Duotone, Invert, Black and white; then Looks (20), then "My looks" (`base-p-20-colour-section`) |
| 3 | Tap Contrast | 77 | 1 / 0 / 0 | tool added (`base-p-21-contrast-added`) |
| 4 | Drag its slider to 80% | 765 | 0 / 1 / 1 | live in preview, preview visible (`base-p-22-contrast-slider`); label again out of view |
| 5 | Tap look "Teal and orange" (scroll to it) | 255 | 1 / 1 / 0 | applied, preview graded; looks are 20 **text-only** chips, 2-3 per row, long names cut ("Teal and or...") (`base-p-23-look-applied`) |
| 6 | Drag Strength slider | 514 | 0 / 1 / 1 | works (`base-p-24-look-strength`) |
| 7 | Tap "Save as my look", type a name, tap OK | 101 + 489 | 3 / 0 / 0 | "Mine" appears under My looks (`base-p-25-save-look`, `-26-saved`) |
| 8 | Remove look, then tap "Mine" | 290 + 176 | 2 / 1 / 0 | comes back as the look (a saved look has no strength slider, known W2-5) (`base-p-27-reapplied`) |
| 9 | Select clip2, Edit, tap "Mine" (sections remember their open/closed state, so a blind tap on the section header closes it) | 1867 | 4 / 1 / 0 | applied on clip2 (`base-p-28-look-on-clip2`) |
| | **Total to a first look** (select, Edit, section, look) | **1.3 s** | **4 taps, 2 scrolls** | |

Preview visible and updating during the slider drags. Looks have no preview thumbnail: you must tap each to see it, and then undo.

## E4 Chroma key on greenscreen.mp4 above clip1
| # | Step | ms | Taps / scrolls / drags | Result |
|---|---|---|---|---|
| 1 | Media, import clip1 | 2158 | 1 / 0 / 0 | lands on V1 |
| 2 | Import greenscreen.mp4 | 3030 (fixed wait) | 0 | goes to the bin only: toast "Added to Media" with "Add to timeline" (`base-p-30-greenscreen-in-bin`). A first-timer who wants it above has to know about Overlay |
| 3 | Tap Overlay | 326 | 1 / 1 / 0 | dialog "Choose an overlay... goes on a new track above, at the playhead" with two tiles (`base-p-31-overlay-chooser`) |
| 4 | Tap the greenscreen tile | 1734 | 1 / 0 / 0 | V2 + A2 created, overlay selected (`base-p-32-overlay-placed`) |
| 5 | Edit, Effects section | 93 + 535 | 2 / 1 / 0 | |
| 6 | Add effect, find the "Key" group | 127 | 1 / 0 / 0 | the only entry in group Key is Chroma key, between Blur and Stylize (`base-p-33-picker-key-group`) |
| 7 | Pick Chroma key | 406 | 1 / 1 / 0 | the green is removed at once with defaults (key #00b140, tolerance 30%, softness 15%, spill 60%), red box over clip1 (`base-p-34-chroma-added`). Pleasantly zero-config |
| 8 | Drag the first slider | 735 | 0 / 1 / 1 | this is the opacity slider of the key-colour row: the key colour's alpha went to 0, which means nothing for a key and changes nothing visible (`base-p-35-chroma-slider`). Tolerance, Softness, Spill sliders are below it; "Show matte" is under advanced |
| | **Total (import to keyed)** | **about 8 s with the fixed 3 s wait** | **7 taps, 4 scrolls** | |

Preview stays visible (293x165, keyed picture). No eyedropper to pick the key colour from the picture was found (colour picker only); so a different green or a blue screen means a colour picker on a phone. I did not test a non-default key.

## E5 Copy effects to several clips
| # | Step | ms | Taps / scrolls | Result |
|---|---|---|---|---|
| 1 | Tap clip1, Edit, Effects, Add, Vignette | 453 + 1317 | 5 / 2 | vignette on clip1 only |
| 2 | Save as preset "MyVig" (see E6), select clip2, apply preset | 1014 + 1048 | 4 / 1 | vignette on clip2; this is the "copy" route that works for one clip at a time |
| 3 | Look for Copy / Paste effects: tl-more shows Duplicate, Copy, Cut, "Paste at playhead" (whole clips) and "Select several" (`base-p-43-more-menu`) | 1024 | 2 / 0 | **no "copy effects" / "paste effects" action**; the sheet is a modal list that stays open after the toggle |
| 4 | Toggle "Select several", close the More sheet, tap clip1 (clip2 was already selected, so tapping it again unselects it) | 64 + 1241 | 3 / 0 | both clips selected, selection count 4 (`base-p-45-two-selected`) |
| 5 | Edit, "Effects" (a closed section, with a note about N clips), "Add effect to 2 clips", Gaussian blur | 1524 | 4 / 2 | both clips now vignette+blur, one undo step (`base-p-46-multi-effects`) |
| | **Total to put one effect on 2 clips** | **about 5 s** | **13 taps** from scratch | |

Multi-select only offers Add effect, Clear and presets; values stay one clip at a time (documented).

## E6 Presets
| # | Step | ms | Taps / scrolls | Result |
|---|---|---|---|---|
| 1 | With a stack on clip1, tap "Save these effects as a preset" (below Add effect, below the list) | 520 | 1 / 1 | name field + OK (`base-p-40-save-preset`) |
| 2 | Type a name, OK | 488 | 2 / 0 | listed under Presets with a delete button (`base-p-41-preset-saved`) |
| 3 | On clip2 Edit, Effects, tap the preset | 1048 | 2 / 1 | the effects are added (`base-p-42-preset-applied-clip2`) |

There are no built-in presets: a first-time user sees an empty "Presets" row with only the save button until they build one (the looks in E3 are the built-in starting point). Preset buttons and delete buttons were >= 44 px.

## E7 Stack 4 effects, play
Gaussian blur, vignette, grain, glow added to clip1, one after another.

| # | Step | ms | Taps / scrolls | Result |
|---|---|---|---|---|
| 1 | Select clip1, Edit, Effects | 996 | 3 / 1 | |
| 2-5 | Add effect 1..4 (Add effect, scroll, pick) | 809, 829, 998, 998 | 2 / 1-2 each | stack of four, in order (`base-p-50-four-effects`). 8 taps and 6 scrolls for 4 effects |
| 6 | Close sheet, Play for 4 s | 560 + 4128 | 2 / 0 | playhead advanced 115 frames in 4 s (about 29 fps against a 30 fps clip, real time), page frame time average 16.7 ms, p95 16.7 ms, max 16.7 ms, no stalls (`base-p-51-playing-four-effects`). With no GPU the work is software; the measure is the page's requestAnimationFrame, not the render time |

Preview visible all the time. I did not play at 4x CPU or measure the render itself.

## Small phones: 360x640 and 320x568
| Check | 360x640 | 320x568 |
|---|---|---|
| Horizontal overflow (scrollWidth) at: imported, Edit sheet, Effects, picker, blur added, transition picker, Colour | 360 = 360 everywhere | 320 = 320 everywhere |
| Touch targets < 44 px (visible, in those states) | `fx-check` (Repeat edges box) 24x24; track mute and solo buttons (A1) 24x24 | same |
| Preview size with the Edit sheet open | 264x149 (336x189 with no sheet) | 154x87 (241x136 with no sheet) |
| Effect card height vs viewport | card 198 px high at y=289 of 640 | y=184 of 568 |
| Console errors | none | none |

Images: `base-p-60-imported-360/320`, `base-p-61-effects-360/320`, `base-p-62-transition-360/320`. At 390x844 the same two targets are <44 px (24x24); every other button, tab, chip, number field and the 332x44 / 190x44 sliders measured >= 44 px in both directions (checked on the visible set in each state, not exhaustive).

## Findings
| ID | What | Source (journey step) | Lane | State |
|---|---|---|---|---|
| FP4-1 | **P1.** A transition across the cut between two untouched imported clips does nothing: Dissolve is highlighted, no transition is stored, the only message is a grey sentence below the controls ("0.0 s of footage left after its end"). It does not say "trim the first clip's end" or offer to do it. Every first import has this state, so a first attempt at the most common edit fails silently. The workaround (drag the end handle in 25 px) works | E2 step 0 | ui/fx | open |
| FP4-2 | **P1.** There is no Effects, Filters or Transitions tool in the bottom strip or the clip strip. A first-timer must guess "Edit", then scroll the sheet about three sheet-heights (Effects header 322 px down a 115 px visible area) to a collapsed section; Transition is a second level inside it, Colour and looks a third. Nothing hints at it from the empty state or after import | E1 steps 1-3, E2 steps 3-4, E3 step 2 | ui | open |
| FP4-3 | **P1.** At peek the Edit sheet shows about 115 px (two rows). While tweaking, the parameter name and often the section title have scrolled away, so the screen shows an unlabeled slider and a number (Radius, Transition Duration, Contrast, Chroma key). Enlarging the sheet by its handle gains only about 50 px. The preview is fully visible (a good thing) but it is also small (293x165) | E1 step 6-7, E2 step 7-8, E3 step 4 | ui | open |
| FP4-4 | P2. No transition marker on the timeline at the cut and no way to start from the cut (tap a join to add one, as in CapCut); a transition is only visible in the sheet of the second clip. Not seen in the screenshots, could not rule out for other zooms | E2 steps 8-9 | ui | open |
| FP4-5 | P2. The 20 looks are text-only chips with no thumbnail, long names cut ("Teal and or...") and they sit far below the Colour tools. To compare looks you tap each one and watch the preview, which is a small 293x165 strip above | E3 step 5 | ui/fx | open |
| FP4-6 | P2. The same looks and colour tools appear twice: in Colour and looks and again in the Add effect list (groups Colour and Look in a 75-entry list with no search, no category chips; the Transition picker has both). Inconsistent places for the same thing | E1 step 4, E3 steps 2 and 5 | ui | open |
| FP4-7 | P2. The effect catalogue is one long scrolling list in a 115 px area: adding 4 effects took 8 taps and 6 scrolls (about 1 s each). The list does not remember a group, no recents or favourites | E7 steps 2-5 | ui | open |
| FP4-8 | P2. Putting effects on several clips needs "Select several", which is two levels down in the timeline More menu; that sheet stays open after toggling and its rows lie over the timeline (a tap meant for a clip hit "Duplicate" in my first attempt). In multi-select a tap on an already selected clip unselects it. There is no "copy effects" / "paste effects" action (Copy and Paste duplicate whole clips) | E5 steps 3-4 | ui | open |
| FP4-9 | P2. Chroma key's first control is the key colour with an opacity slider (0-100%), which means nothing for a key; a touch on it silently set the key's alpha to 0. There is no eyedropper (colour picker only) | E4 step 8 | ui/fx | open |
| FP4-10 | P2. Presets start empty: a first-time user sees "Presets" with only "Save these effects", no built-in presets or hint of what they are for | E6 step 1-3 | ui/fx | open |
| FP4-11 | P3. A second import goes to the media bin only ("Added to Media" toast), and putting it above the clip takes Overlay then a chooser dialog (5 taps in all); the toast action "Add to timeline" puts it after the clip, not above | E4 steps 2-4 | ui | open |
| FP4-12 | P3. The timeline re-zooms/scrolls when the sheet opens or closes (clip2's left edge moved from x=372 to x=285 between states), so taps placed from an earlier view hit other clips or, with a menu open, "Duplicate". Section open/closed state is remembered between clips, so tapping the header on the next clip can close it | E2 step 2, E5 steps 2-4 | ui | open |
| FP4-13 | P3. Targets under 44 px: the "Repeat edges" (fx-check) box and the effect on/off check, 24x24; track mute and solo buttons on A1/A2, 24x24 (the label row may enlarge the tap area, not tested) | all, 320/360/390 | ui | open |
| FP4-14 | P3. On small phones the preview with the Edit sheet open is 264x149 (360x640) and 154x87 (320x568), too small to judge a blur, grain or key edge; no overflow at 320 or 360, and nothing hides the preview | Small phones | ui | open |
| FP4-15 | P3. The Duration of a transition is capped by the leftover footage of the clip before; the cap and the amount left are explained in a grey sentence only at the bottom of the picker, after the choice has already been made | E2 step 0, 7 | ui | open |

Counts: P0 0, P1 3, P2 6, P3 6. Could not be tested: see the caveats; none of the above was measured on a real device.

## Slowest steps
1. **E4 step 4, tap the greenscreen overlay tile: 1734 ms** (V2 and A2 created, thumbnails, selection), and the preceding fixed 3 s wait for the import to settle. Closest to a stopwatch of the whole of E4: about 8 s.
2. **E3 step 9, select clip2 and apply "Mine": 1867 ms for 4 taps and a scroll**, and **E2 step 0: 1843 ms for a failed 5-tap attempt that did nothing**. The cost here is gestures, not CPU.
3. **E5 step 5, multi-select add effect: 1524 ms (4 taps, 2 scrolls)**; and the **4x CPU transition duration drag, 1090 ms against 760 ms** at 1x, the largest slowdown (1.4x) from throttling; no step failed at 4x.

## Where a first-timer would not find effect/transition controls
- **Bottom strip with nothing selected** (Media, Audio, Text, Captions, Voice-over, Overlay, Split, Canvas, Edit): no Effects, Filters or Transitions. "Edit" is a generic name.
- **Clip strip with a clip selected** (Split, Delete, Volume, Speed, Edit, Crop, Duplicate, Replace, Extend, Detach, Keyframe): none either.
- **Edit sheet, Video tab, peek**: shows Transform sliders; Effects is three sheet-heights of scroll below, collapsed; "Colour and looks" below it, collapsed, "Keyframe graph" next.
- **Inside Effects**: the Transition is below the effect list, Presets and Save; its "Choose a transition" button is a small second level, and the transition is not visible on the timeline.
- **Colour tools and Looks** are a separate section from Effects, yet the same looks are in the Effects catalogue.
- **Select several** (for effects on many clips) is only in the timeline More sheet, under "Editing"; "copy/paste effects" does not exist.
- **Overlay** (needed for a chroma key above another clip) is a strip button called "Add as overlay on a new track", and a second import does not go to the timeline by itself.
- **Hidden by the sheet**: in the Edit sheet the timeline shows only the V1 row; A1 and V2 are below the sheet, so a transition or overlay is not seen while editing it.
- **Command palette**: not tried for "effect" or "blur"; not tested.
