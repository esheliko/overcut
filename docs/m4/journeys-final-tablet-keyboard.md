# M4 final audit (lane H2): tablet (touch) and keyboard-only journeys

Run header
- Date: 2026-12-06 (container clock). Branch `m4` at `9b6e4d5` (speed ramps merged), built `apps/web/dist`, served by `vite preview` on :4173. Auditor: Sonnet persona "tablet + keyboard-only". No code, git or build touched. Method: `docs/m2/ux-r16-brief.md` and the baseline `docs/m4/journeys-tablet-keyboard.md`; ratings P0 (blocks or loses data), P1 (a CapCut user gives up or is confused), P2 (noticeable), P3 (polish). `docs/features/ux-decisions.md` was read; nothing below reverses an entry.
- Container caveat: no GPU (software GL), software decode, 4 vCPU, headless Chromium (Playwright). Step times are pessimistic and show logic, not a real tablet. Touch is Chromium touch emulation at 1024x768 and 768x1024 (taps, CDP touch drags), not an iPad. The File System Access pickers were removed; files came in through the file chooser (keyboard) or the Import input (touch). Media: `clip1.mp4`, `clip2.mp4` (1080p30, 20 s, sound). `greenscreen.mp4` and `music.mp3` were not needed. Not testable: the native colour picker, screen-reader speech (the aria-live text was read), a real GPU preview.
- Keyboard run: 1280x800, `page.keyboard` only (no mouse, no touch, no click or focus calls); reads of the page (project through `__overcut`, aria, rects) were used to check results. Tab counts are real key presses. axe-core (repo `node_modules`, wcag2a/2aa/21aa) was run on the Effects panel with Chroma key, adjustment layer, speed ramp, scopes and the export dialog: **0 violations on each**.
- Scripts: `/tmp/audit/scripts/` (`k*.js` keyboard, `t*.js` touch, `lib.js`, `lib2.js`). Screenshots: `docs/m4/img/final-t-NN-<name>-<size>.png` (19 files).

## Baseline rows re-run
Baseline P1 rows FT4-1..6 and P2 rows FT4-7..13: 9 fixed, 4 changed (mostly fixed, one remainder each), 0 not fixed. P3 rows below.

| ID | Baseline | Result | Evidence |
|---|---|---|---|
| FT4-1 slider 23 px | P1 | **fixed** for effects (transition sliders now have the same problem: FT5-1) | Effect sliders are 120 px at 1024x768 and 1280x800 and 291 px at 768x1024 (was 23, 23, 299). Touch: a 20 px drag on the 120 px Amount slider moved 60 to 81 (proportional); [04](img/final-t-04-vignette-added-1024.png). Edit-sheet Transform sliders are 64 px at 1024. |
| FT4-2 picker clipped at 1024 | P1 | **fixed** | Details column is 300 px (was 268); the transition grid (236 px) and search have no element past the panel edge (script found 0 clipped); [07](img/final-t-07-clip2-transition-1024.png). |
| FT4-3 768 Edit sheet slit | P1 | **fixed** | Scroll area 348 px for Edit and 366 px for Effects (was about 130); [10](img/final-t-10-edit-sheet-768.png). |
| FT4-4 effects not findable | P1 | **fixed** | New Effects rail tool (Alt+7, 72x50 button on tablet): an empty timeline shows "Effects, transitions and looks" with an explanation; with a clip and nothing selected it offers "Select the clip at the playhead" and "Add adjustment layer"; Details (nothing selected) has an "Effects, transitions and looks" link; Ctrl+K "effect" lists Open the Effects panel (Alt+7), Add an effect, Copy/Paste effects, Add blur, Add a vignette, Remove a green screen; [21](img/final-t-21-palette-effect-1280.png), [22](img/final-t-22-effects-tool-1280.png). Still no palette hit for mask, ramp, alpha (FT5-7). |
| FT4-5 transition across a cut silent | P1 | **fixed** | Two plain clips, clip 2 selected, Dissolve: the project holds `overcut.dissolve`, 1.0 s; announced "Transition Dissolve set"; the panel says the clip before ends with its file so its last frame is held; the timeline shows a marker at the cut; [24](img/final-t-24-transition-plain-cut-1280.png). |
| FT4-6 focus lost after add | P1 | **changed** (adds fixed; saves and mask add still drop focus: FT5-2) | Effect added from the picker: focus lands on the new effect's first slider (0 Tab; was 78). Look applied: focus lands on "Strength". Palette adds return focus to the timeline. Still BODY after Save as my look, Save as preset and Add mask > shape. |
| FT4-7 no marks on the timeline | P2 | **fixed** | "fx" chip on a clip with effects and a triangle at a cut with a transition ([23](img/final-t-23-vignette-added-1280.png), [24](img/final-t-24-transition-plain-cut-1280.png)). Chip is not a tap target (lane R said so). |
| FT4-8 68 buttons, no search | P2 | **fixed** (small leftover: FT5-10) | Search field is 2 Tab from the Effects tab; type "vign", Vignette is 12 Tab on (ten category chips sit between), Enter adds. Whole route from load: 8 Tab + Enter (import), Alt+T, Enter, Alt+7, 2 Tab, type, 12 Tab, Enter = 27 presses (baseline about 140). The open transition grid no longer sits between you and Colour: Effects / Transition / Colour are tabs (Right arrow switches, focus follows). |
| FT4-9 announcements | P2 | **changed** (remainder FT5-9) | Now announced: on/off ("Vignette off"), transition set, preset saved ("Preset P1 saved"), paste ("Effects pasted onto 1 clip(s)"), Undo ("Undid paste effects"), ramp, nested, scopes open/closed, adjustment layer. Still silent: slider values, keyframe diamond, Transparent switch. |
| FT4-10 Alt+T blocked in select | P2 | **fixed** | Focus on the easing `<select>` and on a range: Alt+T moved focus to the timeline both times. (From a number field the global chords are still ignored: FT5-8.) |
| FT4-11 no copy effects | P2 | **fixed** | Ctrl+K "Copy effects" then "Paste effects (replace the selected clips' effects)": clip 2 got vignette + blur once; a second paste replaced, did not stack (project showed 2 effects, not 4). |
| FT4-12 chroma key start | P2 | **changed** (FT5-3) | "Pick from picture" button exists; the key colour is a 44x44 well. Keyboard: Enter starts picking ("Cancel picking") but a point cannot be chosen without a pointer; Esc clears the clip selection and announces "Could not read a colour from the picture". |
| FT4-13 768 overlaps | P2 | **changed** (FT5-4) | The Opacity number box and Vignette rows are no longer clipped (0 elements past the panel edge at 1024 or 768). Still at 768x1024: the time readout "00:00:40:00" runs under the transport buttons ([10](img/final-t-10-edit-sheet-768.png)) and the timeline's "Fit" button sits at x=809 (off screen). |
| FT4-14 matte checkbox 24 px | P3 | not fixed | Show matte checkbox 24x24 (FT5-5). |
| FT4-15 three stops per value | P3 | not fixed | Chroma key panel has 20 controls: 3 per parameter (FT5-6). |
| FT4-16 first clip "Transition in" | P3 | **fixed** | Clip 1's Transition tab says "This clip has no clip right before it; the next one does" with a "Select the next clip" button (the grid is still listed above that text). |
| FT4-17 Ctrl+I imports to bin | P3 | not re-run | Documented rule, nothing changed in this build's notes. |

## J-K1 Keyboard-only, 1280x800: find, add, tweak, transition, look, copy
Setup: `?e2e=bare`, clip1 + clip2 imported in one pick (focus then on the first library card). Time = key press to settled UI.

| # | Step | Keys | Time | Result |
|---|---|---|---|---|
| 1 | Load, Tab to Import tile, Enter, pick both files | 8 Tab + 1 Enter | 1.5 s | Both land on V1/A1. |
| 2 | Select clip (Alt+T, Enter), open Effects tool | 3 | 0.4 s | Alt+7 focuses the "Effects" tab; clip named in the live region. [22](img/final-t-22-effects-tool-1280.png) |
| 3 | Search, add Vignette | 2 Tab, type "vign", 12 Tab, Enter | 0.55 s | "Vignette added", focus on Amount slider (120 px), ring visible. [23](img/final-t-23-vignette-added-1280.png) |
| 4 | Tweak Amount | Left x2, PageDown | | 60 to 48 (1 per arrow, 10 per PageDown); the new value is not announced. Number field is the next Tab, keyframe diamond the one after (3 stops per value). |
| 5 | Keyframe, then Shift+Tab 4 to on/off, Enter | 2 Tab, Enter; 4 Shift+Tab, Enter | | Diamond switches to "Remove the keyframe", no announcement; on/off announced "Vignette off". |
| 6 | Second effect with the palette | Ctrl+K, "Add blur", Enter | 0.7 s | "Gaussian blur added", focus to the Effects rail button. |
| 7 | Transition on the plain cut | Alt+T, Enter, Right, Alt+7, Right (Transition tab), 2 Tab, type, 8 Tab, Enter | 0.65 s | Set across an uncut join, no trim needed. Focus stays on the card; next Tab is the Duration slider (41 px wide here), Easing select, Ease slider. |
| 8 | Colour tab: Autumn | Alt+7, Right x2, 2 Tab, Enter | 0.6 s | "Applied Autumn", focus on "Strength" (120 px); 20 Left presses 100 to 80. |
| 9 | Save as my look | 13 Tab from Strength (20 looks and tools in between), Enter, type, Enter | 0.5 s | "Saved Mine"; focus drops to BODY, next Tab lands on "Save as my look" (FT5-2). |
| 10 | Saved look strength | Alt+T, Right, Alt+7, Tab to the look, Enter | | New "Strength of Mine" slider takes focus (name distinguishes it from the starter look's slider). |
| 11 | Copy effects to another clip | Ctrl+K "Copy effects" Enter; Alt+T, Right; Ctrl+K "Paste effects" Enter | 0.7 s each | "Effects copied from this clip", "Effects pasted onto 1 clip(s)"; paste replaces. No key chord for either (FT5-11). |
| 12 | Chroma key | Ctrl+K "Remove a green screen" Enter, Alt+7 | | "Chroma key added"; 20 controls in the panel; axe 0. "Save these effects as a preset": announced "Preset P1 saved", focus to BODY. |

## J-K2 Keyboard-only, new features
| Journey | Keys | Result |
|---|---|---|
| **Mask** (rectangle) | Alt+T, Enter, Alt+6, 21 Tab to "Masks", Enter, Tab, Enter ("Add mask"), Tab, Enter (Rectangle) = about 30 presses | "Rectangle mask added" (live region). The preview shows the picture cut to a rectangle at once. **Focus drops to BODY** and the next Tab goes forward to "Colour and looks"; the new mask's controls are above ([25](img/final-t-25-mask-added-1280.png)): Shift+Tab 21 times reaches Position X. Mask controls: Invert checkbox, 7 sliders (120 px each, named, with number and keyframe), on/off, remove. Palette has no mask command. |
| **Adjustment layer** | Ctrl+K "adjustment" Enter (3 presses + text) | "Adjustment layer added. Its effects change every picture below it." A 5 s clip on a new V2 track is selected, the Effects tool opens with Effects and Colour tabs (no Transition tab). Alt+7, search "sepia" ... Old film added (focus on its slider); Alt+6 shows Video / Duration tabs, Duration is a number field with half-second - and + buttons. [30](img/final-t-30-adjustment-layer-1280.png) |
| **Nested clip** (make, open, return) | Alt+T, Ctrl+A (5 clips: includes the adjustment layer and the audio), Ctrl+K "nested" Enter | "Nested clip made. Open it to edit what's inside." One 40 s nested clip replaces them. Ctrl+K "Open nested clip": the editor shows the inside with a breadcrumb "‹ Back to Sequence 1 / Sequence 1 > Nested 1" ([26](img/final-t-26-nested-open-1280.png)); Ctrl+K "Leave nested clip": "Back in Sequence 1", focus on the timeline. No key chord for open or leave; the breadcrumb button is a normal Tab stop. |
| **Speed ramp preset** | Alt+T, Enter, Alt+6, Right x2 (Speed tab), 14 Tab to "Bullet time", Enter | "Bullet time speed ramp applied". The graph's four points are buttons named like "Point 2: 30% into the clip, pace 0.08x"; the hint says arrow keys move a point, Shift bigger steps, Delete removes a middle point; per point At, Pace, Ease to next, remove. [27](img/final-t-27-speed-ramp-1280.png) The presets sit below Freeze and Loop, 14 Tab from the tab. axe 0. |
| **Scopes** | Alt+V | "Scopes open", focus moves to the Waveform tab; Tab goes Vector, Levels, Close, then back into Details (no trap). Esc: "Scopes closed", focus returns to the timeline. A text summary of the numbers is under the plot. [28](img/final-t-28-scopes-1280.png) axe 0. |
| **Transparent export** | Ctrl+E (focus on the Video tab), 4 Tab to "Advanced", Enter, 5 Tab to the switch, Space | Dialog is a clean trap (Tab cycles inside, Esc closes and returns focus). Switch: "Transparent background: Saved as a WebM (VP9) that keeps transparency..." with its description linked; toggling is **not announced**; the top summary still read "MP4" in the text dump. Checkbox is 22 px (the 70 px label row is the real target). [20](img/final-t-20-export-transparent-1280.png) axe 0. |
| **Effect / transition discovery** | Alt+7 on an empty project; Ctrl+K "effect", "transition", "look", "blur" | Alt+7 shows a titled empty state; the palette finds effect, look, transition (as "Add a transition..."), blur, chroma key, copy and paste effects, scopes, adjustment layer, nested clip. Misses: "mask", "ramp", "alpha", "transparent" (the last matches chroma key). |

## J-T1 Tablet landscape 1024x768, touch
| # | Step | Time | Result |
|---|---|---|---|
| 1 | Open app, import 2 clips | | Rail buttons 72x50 (Media, Audio, Text, Captions, Voice-over, **Effects**, Edit); no page overflow. |
| 2 | Tap clip, tap Effects | 0.43 s + 0.68 s | Panel 300 px wide, body 365 px tall; Effects / Transition / Colour tabs, search, chips, picker (236 px). |
| 3 | Search "vignette", tap Vignette | 1.35 s | Added; sliders 120 px, number boxes inside the panel, no element past the edge. |
| 4 | Drag Amount by 20 px | | 60 to 81, usable. |
| 5 | Tap clip 2, Transition tab, tap Dissolve | 0.55 + 0.57 + 0.77 s | Applied; grid not clipped. **Duration and Ease sliders are 21 px wide** (thumb only), no number box; a 10 px drag jumped 1.0 s to 0.1 s; the easing select shows "Ease in..." cut. [08](img/final-t-08-transition-duration-1024.png) |
| 6 | Edit tab: Masks > Add mask > Ellipse | | Ellipse shown on the picture; mask sliders 120 px; the Details body is 303 px tall for 1704 px of content (long scroll); Invert checkbox 24 px. [12](img/final-t-12-mask-added-1024.png) |
| 7 | Speed > Bullet time | | Graph and four 44x44 handles; "Ease to next" checkboxes 22 px. |
| 8 | Colour > Show scopes | | Floating scopes panel (about 400x330) covers the right half of the timeline and the lower preview; Close is 44 px. [14](img/final-t-14-scopes-1024.png) |
| 9 | Commands > adjustment layer; Export > Advanced | | Both fine, no overflow; Transparent checkbox 22 px. |

## J-T2 Tablet portrait 768x1024, touch
| # | Step | Result |
|---|---|---|
| 1 | Tap clip, Effects tool, search, Vignette | 0.64 s + 1.1 s. Sliders 291 px, name on the slider's row (wide panel), body 366 px tall. |
| 2 | Edit tab | Scroll area 348 px; Transform sliders 397 px. [10](img/final-t-10-edit-sheet-768.png) |
| 3 | Transition tab, Dissolve | Duration slider 404 px, fine. |
| 4 | Masks / Speed ramp | Mask sliders 312 px; graph and presets fit; the 4th ramp handle's right edge is at x=774 (6 px past the screen). [13](img/final-t-13-speed-ramp-768.png) |
| 5 | Export Advanced | Fits; "WebM - smallest file, slower to make" chip is wide but inside the dialog. [16](img/final-t-16-export-advanced-768.png) |
| 6 | Whole-page checks | No horizontal page scroll at 1024 or 768. Time readout overlaps the transport row; "Fit" off screen (FT5-4). |

Console: no errors in any run. No P0: nothing lost data, every journey finished.

## Findings
Ledger rows (ready to paste): | ID | What | Source | Lane | State |

| ID | What | Source (journey step) | Lane | State |
|---|---|---|---|---|
| FT5-1 (P1) | Transition Duration and Ease sliders collapse to 21 px at 1024x768 (41 px at 1280x800; 404 px at 768 portrait) with no number field; a 10 px touch drag moved 1.0 s to 0.1 s; the easing select text is cut ("Ease in..."). Same class as FT4-1, left behind when effect rows were fixed. Seen after the Details column grew to 300 px and the label/value took the row. | J-T1 5, J-K1 7 | ui | open |
| FT5-2 (P2) | Focus still drops to BODY after Save as my look, Save as preset and Add mask > shape (carried from FT4-6). After a mask is added the next Tab goes forward and the new mask's controls are 21 Shift+Tab behind; nothing is announced about where they are. | J-K1 9, 12; J-K2 mask | ui | open |
| FT5-3 (P2) | Chroma key "Pick from picture" is pointer-only: Enter starts picking, no key chooses a point, and Esc clears the clip selection and announces "Could not read a colour from the picture" (carried from FT4-12; the eyedropper exists, the keyboard route does not). | J-K1 12 | ui | open |
| FT5-4 (P2) | At 768x1024 the time readout "00:00:40:00" runs under the transport buttons and the timeline "Fit" button is off screen at x=809 (carried from FT4-13; the clipped Opacity box is fixed). | J-T2 6 | ui | open |
| FT5-5 (P2) | Touch targets under 44 px: Mute/Solo A1 (24x24), mask Invert (24), speed-ramp "Ease to next" (22), Show matte (24, was FT4-14), Transparent background checkbox (22, its label row is larger). | J-T1 6, 7, 9; J-K1 12 | ui | open |
| FT5-6 (P3) | Every parameter is still three tab stops (slider, number, keyframe): Chroma key 20 controls, a mask 21 stops (carried from FT4-15). | J-K1 12, J-K2 mask | ui | open |
| FT5-7 (P3) | Palette has no command for masks, speed ramps or transparent export ("mask", "ramp", "alpha" find nothing; "transparent" finds Remove a green screen). Add mask is about 30 presses without a chord. | J-K2 | ui | open |
| FT5-8 (P3) | Global chords (Alt+V, Ctrl+E) are ignored while focus is in a number field; they work from selects and sliders. | J-K2 scopes | ui | open |
| FT5-9 (P3) | Still silent: slider value changes, keyframe diamond toggle, Transparent switch; the export summary line read "MP4" with the switch on in the text dump (not re-checked after a longer wait). | J-K1 4, 5; J-K2 export | ui | open |
| FT5-10 (P3) | Effect search keeps the ten category chips between the field and the results (12 Tab to the first hit); at 1280x800 only one result card is visible under the chips. | J-K1 3 | ui | open |
| FT5-11 (P3) | Copy effects, Paste effects, Open nested clip and Leave nested clip have no key chords (palette only). | J-K1 11, J-K2 nested | ui | open |
| FT5-12 (P3) | Scopes float over the timeline: at 1024x768 touch the panel covers the right half of the clips; it does not move. | J-T1 8 | ui | open |
| FT5-13 (P3) | Speed ramp presets sit 14 Tab below the Speed tab (under Freeze, Loop, Loop plays); the right ramp handle pokes 6 px off screen at 768 portrait. | J-K2 ramp, J-T2 4 | ui | open |

Counts: P0 0, P1 1 (FT5-1, new), P2 4 (FT5-2..5; FT5-2, 3, 4 carry open remainders of FT4-6, 12, 13; FT5-5 is new plus FT4-14), P3 8 (FT5-6..13; FT5-6 carries FT4-15, FT5-9 carries FT4-9's remainder). Baseline P1 (6): 5 fixed, 1 changed. Baseline P2 (7): 4 fixed, 3 changed. Baseline P3: FT4-16 fixed, FT4-14 and FT4-15 not fixed (carried), FT4-17 not re-run.

Positive: effect sliders are 120 px or more at every size; a new effect puts focus on its first slider; the Effects tool, empty states and palette make effects findable; transitions work across a plain cut with a visible marker; speed ramp points are named buttons with arrow-key editing; scopes, export and nested clips manage focus cleanly (Esc, trap, return to the timeline); axe 0 violations on every new surface; no horizontal page overflow at 1024 or 768; all effect, look and transition cards are 44 px.

## Slowest steps
1. Tablet 1024: search "vignette" and tap it: 1.35 s (1.1 s at 768); the shader compile on software GL dominates.
2. Keyboard: import both clips through the file chooser: 1.5 s to both on the timeline.
3. Tablet: tap the Effects rail tool to a drawn panel: 0.68 s (1024), 0.64 s (768); picking a transition 0.77 s. Everything else was under 0.7 s per step. The cost is in key presses and layout, not time.
