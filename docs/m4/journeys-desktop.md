# M4 baseline: desktop journeys (effects, transitions, colour, chroma key)

Run header
- Date: 2026-12-05 22:33 UTC (container clock; 00:33 IST on 2026-12-06 at write time). Build: the already built `apps/web/dist` of branch `m4`, served at `http://127.0.0.1:4173` with `vite preview` (not rebuilt; the checkout's HEAD is `99a1e0d`, a thread branch, so the commit of the build is not recorded here).
- Persona: desktop power user, 1280x800, deviceScaleFactor 1, a fresh browser context for every journey (no stored data), mouse and keyboard. Method: r16 / M3 method (`docs/m2/ux-r16-brief.md`, `docs/m3/journeys-desktop.md`): each step timed with `performance.now()` around the Playwright actions, screenshotted at 1280x800, findings rated P0 (blocks the task or loses data), P1 (a CapCut user gives up or is confused), P2 (noticeable), P3 (polish).
- Container caveat: no GPU. Headless Chromium on 4 vCPU, so the preview renders in software (SwiftShader class). Frame rates and effect costs below are **pessimistic** relative to a laptop GPU. UI step times (clicks, dialogs) are representative. Script times exclude human think time, but include the 0.3 to 0.9 s waits the script puts after a click so the preview can redraw (each step time is therefore an upper bound of about 0.3 to 0.5 s over the pure UI latency).
- Driving: the File System Access pickers were removed (`addInitScript`), files go in through the Import `<input>` (`setInputFiles`). Journey E1 ran on the plain URL. E2 to E7 ran on `/?e2e=bare` only to read the project state (`window.__overcutStore`) after each step; the UI actions are the same clicks and keys. Controls were located by test id where an icon had no accessible name, which a human could not do; whether a human finds them is judged in each table and in the last section.
- Media (`/tmp/audit/media`): `clip1.mp4`, `clip2.mp4` 1920x1080 30 fps 20 s H.264 + AAC (colour bars); `greenscreen.mp4` 1920x1080 30 fps 10 s, background measured with ffmpeg as pure green (0, 254, 0), with a red box; `music.mp3` (not needed by these journeys). The greenscreen file has hard edges and no green spill on the box, which limits what the spill test can show (FD4-4).
- Not done or not possible here: audible output, real GPU frame rates, touch (that is the phone persona), export of an effects stack (not asked), the Keyframe graph panel and the Looks "My looks" delete flow beyond the steps below, `Ctrl+K` was only searched, not browsed item by item (116 commands listed, searched for effect words).
- Console: no `error` or `warning` messages and no uncaught page errors in E1 to E7, with one exception after a page reload (FD4-17).

## E1 Blur on one clip, tweak a parameter, keyframe it
First-timer route to the control: select the clip, scroll the Details panel down past Transform and "Crop & flip", find the collapsed heading "Effects", open it, "Add effect", pick from a list of 63 entries without search. Nothing on screen before the clip is selected says that effects exist.

| # | Step | Clicks | Time | Result |
|---|---|---|---|---|
| 1 | Open app, no stored data | 0 | 0.4 s to engine ready | Empty editor, Import tile. Left rail: Media, Audio, Text, Captions, Voice-over; no Effects, Filters or Transitions entry. |
| 2 | Import 2 clips (one pick) | 1 | 1.4 s | Both on V1 + A1, back to back, 40 s ([01](img/base-d-01-e1-imported-1280.png)). |
| 3 | Click clip1 on the timeline | 1 | 0.3 s | Details shows Video / Audio / Speed tabs and Transform. **No sign of Effects**: it is below the fold ([02](img/base-d-02-e1-selected-1280.png)). |
| 4 | Scroll Details, open "Effects" | 1 (+ scroll) | 0.4 s | Heading sits under "Crop & flip", collapsed. Empty state is good: "No effects yet. Add one to change how this clip looks." and an Add effect button ([03](img/base-d-03-e1-effects-open-1280.png)). |
| 5 | Add effect | 1 | 0.4 s | Inline catalogue inside the 350 px Details viewport: groups Blur and sharpen, Colour, ... Looks; 63 entries, no search box ([04](img/base-d-04-e1-catalogue-1280.png)). |
| 6 | Pick Gaussian blur | 1 | 0.7 s | Card appears, preview blurs at once. Card header is cut to "Gaussi...", on/off, up, down, trash are four small icons with no text. Controls: Radius (slider + number + diamond) and "Repeat edges" ([05](img/base-d-05-e1-blur-added-1280.png)). |
| 7 | Type Radius 12 | 2 (click, type) | 0.7 s | Silently clamped to 10 %: no message, the box just shows 10 ([06](img/base-d-06-e1-radius-12-1280.png)). |
| 8 | Drag the Radius slider | 1 drag | 0.7 s | The slider is 23 px wide (a dot with a track stub); a drag is nearly a click. The number box is the only precise control. |
| 9 | Key Radius at 0:00 (diamond) | 1 | 0.4 s | Diamond fills, `aria-pressed` true ([07](img/base-d-07-e1-key0-1280.png)). |
| 10 | Move playhead to 0:10 (click ruler) | 1 | 0.4 s | Playhead 00:00:10:20. |
| 11 | Type Radius 2 at 0:10 | 2 | 0.6 s | A second key is written by the edit; "previous key" diamond appears left of the label ([08](img/base-d-08-e1-key-at-10-1280.png)). The clip on the timeline shows **no key marks**. |
| 12 | Home, look at preview at 0:00 | 1 key | 0.6 s | Blurry at 0:00, sharper at 0:10 as keyed ([09](img/base-d-09-e1-back-at-0-1280.png)). |
| 13 | Play 3 s | 1 key | 3.1 s | Plays, no errors ([10](img/base-d-10-e1-playing-1280.png)). |

Total: 4 clicks to get a blur on a clip (plus a scroll), about 11 clicks and keys to key it. Worked, no data loss. Where a first-timer fails: step 3 (no hint), step 5 (no search).

## E2 Transition across the cut, change its duration
First-timer route: the user looks at the cut between the clips; there is nothing there. The control is "Transition in" at the bottom of the incoming clip's Effects section, below Presets. It is not in the palette, the right-click menu or the timeline More menu.

| # | Step | Clicks | Time | Result |
|---|---|---|---|---|
| 1 | Import 2 clips | 1 | 1.3 s | Two untouched 20 s clips on V1 ([11](img/base-d-11-e2-imported-1280.png)). |
| A3 | Select clip2, open Effects, "Choose a transition", pick Wipe | 4 | 0.9 s | **Nothing is applied** (project state: no transition on clip2). The picker closes normally, no toast, no error. Only a grey line under the button says "The clip before has 0.0 s of footage left after its end, so the transition cannot be longer." |
| A4 | Look at the picker footer | 0 | 0.4 s | Duration is a 79 px range slider, 0.1 to 3 s, step 0.1, no number box ([12](img/base-d-12-e2-duration-nohandle-1280.png)); reopening shows the section unchanged ([13](img/base-d-13-e2-after-pick-1280.png)). |
| B6 | Make a handle: select clip1, click ruler at 0:15, press `]` | 2 + key | 0.7 s | clip1 trimmed to 15 s, clip2 closes the gap (magnetic); 5.0 s of footage now left ([14](img/base-d-14-e2-trimmed-1280.png)). A first-timer would have no reason to do this. |
| B7 | Select clip2 | 1 | 0.5 s | Text now says "The clip before has 5.0 s of footage left after its end" ([15](img/base-d-15-e2-clip2-handle-1280.png)). |
| B8 | Choose + Dissolve | 2 | 0.7 s | Transition written: Dissolve, 1.0 s ([16](img/base-d-16-e2-dissolve-1280.png)). The picker is long: 7 category chips, then cards in 6 groups; the Duration, Easing, Ease controls are below the card list ([17](img/base-d-17-e2-duration-ui-1280.png)). |
| B10 | Duration slider: focus, ArrowRight x10 | 1 + keys | 0.8 s | 1.0 s to 2.0 s, state confirms 2.0 s ([18](img/base-d-18-e2-duration-2s-1280.png)). |
| B11 | Playhead to 0:16 (inside the blend) | 1 | 1.0 s | Preview shows a true cross-fade of the two clips ([19](img/base-d-19-e2-mid-transition-1280.png)). Works. |
| B12 | Play across the cut 4 s | 1 key | 4.1 s | No error. |

Also tried: clicking the cut itself selects clip2 and nothing else; there is no transition mark, handle or tooltip on the cut in the timeline. With handles the feature works and looks right. Without them (the state after every import) the first attempt is a silent failure (FD4-2).

## E3 Colour tools, apply a look, save own look, re-apply (strength slider)
First-timer route: a separate section "Colour and looks" in Details (collapsed), below Effects and Transition in. The same colour tools and looks are also in the Effects catalogue, so there are two doors with different behaviour (the looks door replaces a look in place and has a Strength slider).

| # | Step | Clicks | Time | Result |
|---|---|---|---|---|
| 2 | Import | 1 | 2.0 s | ([21](img/base-d-21-e3-imported-1280.png)). |
| 3 | Select clip1, scroll, open "Colour and looks" | 2 | 0.9 s | 11 tool buttons (Contrast, Exposure, Colour mixer (HSL), Saturation, Temperature and tint, Highlights and shadows, Colour wheels, Curves, Duotone, Invert, Black and white), then "Looks": 20 text buttons ([22](img/base-d-22-e3-colour-open-1280.png)). |
| 4 | Add Exposure | 1 | 0.8 s | Card with Exposure and Gamma sliders ([23](img/base-d-23-e3-exposure-added-1280.png)). |
| 5 | Type Exposure 1 | 2 | 0.7 s | Value 1, preview brighter ([24](img/base-d-24-e3-exposure-1-1280.png)). |
| 6 | Apply look "Teal and orange" | 1 (+ scroll) | 0.8 s | Look button highlighted, a "Strength 100 %" slider and a trash icon appear ([25](img/base-d-25-e3-look-applied-1280.png)). The look has no thumbnail; on the test card the change is subtle. |
| 7 | Strength: focus slider, ArrowLeft x30 | 1 + keys | 1.3 s | 70 % ([26](img/base-d-26-e3-strength-1280.png)). |
| 8 | "Save as my look": click, type name, OK | 3 | 1.0 s | "My warm grade" appears under My looks, with a trash icon only (no rename, no confirmation) ([27](img/base-d-27-e3-saved-1280.png)). |
| 9 | Select clip2, reopen the section, click "My warm grade" | 3 | 1.7 s | clip2 gets Exposure 1 + look 0.7 (the saved state). The preview stayed on clip1 because the playhead was there, so the user sees no change ([28](img/base-d-28-e3-mine-applied-1280.png)). |
| 10 | My look "Strength" slider | 1 + 50 keys | 1.8 s | Present. 100 % = the saved stack (look 70 %); 50 % gives Exposure 0.5 and look 35 % ([29](img/base-d-29-e3-mine-strength-1280.png)). It cannot go above the saved state, and two sliders both labelled "Strength" sit one above the other (starter look at 35 %, my look at 50 %). |
| 11 | Remove the starter look (trash) | 1 | 0.5 s | Look removed, Exposure kept. |

Works end to end. The strength slider for saved looks exists and scales correctly. Findings are about previews and labels (FD4-10, FD4-13).

## E4 Chroma key on greenscreen.mp4 above clip1
First-timer route: three non-obvious things. (1) Import puts every file on V1 in a row, so the green screen lands after clip1, not above it; the way to stack it is the unlabeled picture-in-picture icon in the timeline toolbar ("Add as overlay on a new track", tooltip only). (2) Chroma key sits in the Effects catalogue under "Key" among 63 entries, with no search. (3) The key colour is a native colour swatch; no eyedropper.

| # | Step | Clicks | Time | Result |
|---|---|---|---|---|
| 2 | Import clip1 + greenscreen | 1 | 1.6 s | Both on V1 back to back ([31](img/base-d-31-e4-imported-1280.png)). |
| 3 | Select the green screen on V1, Delete | 2 | 0.6 s | Spare copy removed (needed because import already placed it). |
| 4 | Click the PiP icon "Add as overlay on a new track" | 1 | 0.8 s | Dialog "Choose an overlay: it goes on a new track above, at the playhead" lists the two media ([32](img/base-d-32-e4-overlay-dialog-1280.png)). |
| 5 | Pick greenscreen.mp4 | 1 | 1.4 s | New V2 at 0:00 above clip1, selected ([33](img/base-d-33-e4-greenscreen-on-v2-1280.png)). The 1280x800 timeline now cuts off A2 at the bottom. |
| 6 | Effects, Add effect, Chroma key | 3 + scroll | 2.2 s | Chroma key found under Key ([34](img/base-d-34-e4-picker-key-1280.png)). Defaults: Key colour #00b140, Tolerance 30, Edge softness 15, Spill suppression 60, Show matte off. The picture shows clip1 **washed and tinted** through a half-keyed screen ([35](img/base-d-35-e4-keyed-defaults-1280.png)). |
| 7 | Show matte on | 1 | 1.4 s | Matte view works: grey (149) background, white box ([36](img/base-d-36-e4-matte-defaults-1280.png)). Grey (149 of 255) means the screen is still about 58 % opaque: the default key green does not match a pure green screen. |
| 8 | Set key colour to #00fe00 (colour dialog; typed hex) | 2+ | 1.3 s | Clean key: clip1's colour bars show through at full colour, red box on top ([37](img/base-d-37-e4-key-colour-exact-1280.png)). There is no eyedropper on the picture, so a user must guess the hex. |
| 9 | Tolerance 30 to 45 | 2 | 0.9 s | Same result on this clip ([38](img/base-d-38-e4-tol-45-1280.png)). |
| 10 | Spill suppression 0 | 2 | 1.1 s | ([39](img/base-d-39-e4-spill-0-1280.png)). |
| 11 | Spill suppression 100 | 2 | 1.1 s | Pixel values measured at five points (box edge, bars) are **identical** to spill 0 ([40](img/base-d-40-e4-spill-100-1280.png)). The test clip has no green spill, so the control could not be judged (FD4-4). |
| 12 | Play 3 s with the key on | 1 key | 3.1 s | Plays, no errors. |

Controls present for spill and edges: Spill suppression, Edge softness, Tolerance, Show matte (labelled "Show matte", visible as a checkbox, not an advanced fold). Missing compared with CapCut: an eyedropper (FD4-3).

## E5 Copy effects to several clips
There is no "Copy effects" or "Paste effects" command anywhere (palette: "paste" finds only plain `Paste Ctrl+V`; "paste effects", "attributes", "apply to all" find nothing). The workable route is to save a preset, multi-select, apply it.

| # | Step | Clicks | Time | Result |
|---|---|---|---|---|
| 2 | Import 2 clips | 1 | 1.4 s | ([41](img/base-d-41-e5-imported-1280.png)). |
| 3 | Bin "+" on both clips (second copy of each) | 2 | 1.7 s | 4 clips on V1 ([42](img/base-d-42-e5-four-clips-1280.png)). |
| 4 | Select clip1, Effects, add Vignette, add Glow | 6 | 2.2 s | Stack of 2 ([43](img/base-d-43-e5-stack-clip1-1280.png)). |
| 5 | Save these effects as a preset "Dreamy" (Save, name, OK) | 3 | 0.9 s | Preset row appears ([44](img/base-d-44-e5-preset-saved-1280.png)). |
| 6 | `Ctrl+A` | 1 key | 0.6 s | Details says "4 clips + linked audio"; the timeline shows an outline on clip1 only ([45](img/base-d-45-e5-select-all-1280.png)). Shift+click (clip1, clip2) outlines both. |
| 7 | Open Details > Effects (multi) | 1 | 0.5 s | "Add effect to 4 clips", "Remove all effects", Presets: Dreamy ([46](img/base-d-46-e5-multi-effects-1280.png)). |
| 8 | Click preset "Dreamy" | 1 | 1.4 s | All 4 clips have the stack, **but clip1, which already had it, now has it twice** (`vignette+glow+vignette+glow`) ([47](img/base-d-47-e5-preset-applied-all-1280.png)). |
| 9 | Ctrl+Z | 1 key | 0.7 s | One undo reverts all four clips. Redo restores. Good. |
| 11 | Ctrl+C clip1, Ctrl+V at end | 2 keys | 1.1 s | Pasting copies the clip with its effects (5 clips). That duplicates a clip, it does not move effects onto existing ones ([48](img/base-d-48-e5-copy-paste-1280.png)). |

About 13 clicks and keys for something CapCut does in two.

## E6 Presets: save and apply an effect preset

| # | Step | Clicks | Time | Result |
|---|---|---|---|---|
| 3 | Select clip1, open Effects | 2 | 0.8 s | "Presets" block: "Save these effects as a preset" (disabled while the stack is empty) and "Saved presets stay on this device." ([52](img/base-d-52-e6-presets-empty-1280.png)). The block sits below the cards and below "Add effect", off screen once the stack is 3+ cards. |
| 4 | Add Gaussian blur and VHS | 4 | 2.0 s | Two cards. |
| 5 | Blur radius 6 | 2 | 0.7 s | Value 6 %. |
| 6 | Save: click, type "Retro blur", OK | 3 | 1.5 s | Preset appears as a text button with a trash icon ([53](img/base-d-53-e6-save-dialog-1280.png), [54](img/base-d-54-e6-saved-1280.png)). No toast, no rename, no thumbnail. |
| 7 | Remove both effects | 2 | 0.7 s | Empty. |
| 8 | Click preset "Retro blur" | 1 | 0.9 s | Both effects return with the tweaked value (blur 0.06) ([55](img/base-d-55-e6-applied-1280.png)). |
| 9 | Reload page | 0 | 1.2 s | Project restored; one console error (FD4-17). |
| 10 | Select clip1, Effects | 2 | 0.8 s | The preset is still listed, so it persists on the device ([56](img/base-d-56-e6-after-reload-1280.png)). |

Works. Discoverability is the same as E1 plus the preset block being below the fold.

## E7 Stack 4 effects (Gaussian blur, Glow, VHS, Chromatic aberration) and play
Software rendering in the container. Method: 5 s of playback from 0:00 on a 1080p30 clip; `requestAnimationFrame` intervals of the page, and media seconds advanced by the player clock versus wall seconds (the clock is read from the timecode, resolution 1 frame; the first 0.2 to 0.5 s of each run is start-up).

| Effects on clip1 | rAF median / p95 / max | Frames over 50 ms | Media s per wall s |
|---|---|---|---|
| 0 | 16.7 / 16.7 / 16.7 ms | 0 | 0.94 |
| 1 (blur) | 16.7 / 16.7 / 16.7 ms | 0 | 0.96 |
| 2 (+ glow) | 16.7 / 16.7 / 16.7 ms | 0 | 0.96 |
| 3 (+ VHS) | 16.7 / 16.7 / 16.7 ms | 0 | 0.94 |
| 4 (+ chromatic aberration) | 16.7 / 16.7 / 16.7 ms | 0 | 0.94 |

(A first run, in which the 0-effect row came out at 0.86 and a single frame at 50 ms, showed the same flat picture.) No lag from the stack: the page stays at 60 Hz and the playhead advances at real time within the start-up allowance. This does not prove the preview draws every frame at 60 fps without a GPU; it shows the UI thread is not blocked and the clock keeps real time. Other numbers: adding each effect took 1.0 to 1.1 s from click to card to settled preview (first use compiles the shader), scrubbing five times by clicking the ruler took at most 0.17 s per click including a 0.15 s wait, typing a radius with the stack on took 0.19 s. The stack's four cards do not fit the Details viewport: only the last card and the Presets block are visible ([58](img/base-d-58-e7-four-effects-1280.png), [59](img/base-d-59-e7-after-scrub-1280.png)).

## Ctrl+K palette: "blur", "transition", "look", "chroma"
20 queries with a clip selected: blur, effect, filter, transition, look, chroma, green, colour, color, preset, vignette, glow, grade, dissolve, fade, wipe, lut, curves, sharpen: **"No command matches that" for every one** ([60](img/base-d-60-palette-blur-1280.png), [61](img/base-d-61-palette-transition-1280.png)). The only hit in the whole run was "key" (opacity keyframe). The unfiltered list has 116 commands, none with an effect, filter, look, transition, chroma, blur, colour or preset word ([62](img/base-d-62-palette-all-1280.png)). The timeline More menu, the top "..." menu and the clip right-click menu list nothing for effects either.

## Findings
Counts: P0 0, P1 3, P2 11, P3 5. Ledger rows, ready to paste.

| ID | What | Source | Lane | State |
|---|---|---|---|---|
| FD4-1 | P1: Effects, transitions, looks and chroma key cannot be discovered. No rail tab, no palette command (20 queries, 0 hits), nothing in the More, top or right-click menus, no empty-state hint. The only way in is: select a clip, scroll Details below Transform and "Crop & flip", open the collapsed "Effects" heading (transition and presets are further down, "Colour and looks" is a second collapsed heading). A first-timer finishes E1 only by luck. | E1 3-4, E2, E3 3, palette | ui | open |
| FD4-2 | P1: Choosing a transition on a clip whose previous clip has no footage left after its end does nothing and says nothing: no transition is written, no toast, the picker closes as if it worked; only a static grey line "The clip before has 0.0 s of footage left" under the button. Two freshly imported clips are always in this state (whole file in use), so the first transition a user tries fails. Expected: apply a shortened or centred-on-the-cut transition, or block the pick with a visible reason and a "trim for me" action. | E2 A3-A5 | fx / ui | open |
| FD4-3 | P1: Chroma key has no eyedropper and its default key colour #00b140 only half-keys a pure-green screen (matte grey 149 of 255, i.e. still about 58 % opaque; the picture is washed and tinted); a user has to open the native colour dialog and know the hex. After typing #00fe00 the key is clean. Expected: a "pick colour from the picture" tool and/or auto-detect of the dominant edge colour. | E4 6-8 | fx / ui | open |
| FD4-4 | P2: Spill suppression could not be verified: on greenscreen.mp4 values at five points were identical at 0 and 100 (the file has no spill). Re-test with footage that has green fringes before calling EF-05 done; also review that the label "Spill suppression" wraps as "suppressio / n" (FD4-15). | E4 10-11 | fx | open |
| FD4-5 | P2: The effect catalogue has no search or filter and holds 63 entries in a 320 px high inline list (groups by category, Looks last); finding "Chroma key" or "Vignette" means scrolling past about 40 cards. Add a search field and category chips like the transition picker has. | E1 5, E4 6 | ui | open |
| FD4-6 | P2: Details is a scroll viewport of about 350 px at 1280x800 (the player and timeline take the rest). Effects, Presets, Transition in and Colour and looks are stacked in it, so a stack of 3 or 4 effects pushes the card being tuned, the Presets block and the Add button out of view; every action starts with a scroll. | E1 4, E7, E6 3 | ui | open |
| FD4-7 | P2: Effect sliders collapse to a dot about 20 px wide (blur radius slider is 23 px) beside a number box; a drag cannot set a value precisely. Typed values above the slider max are clamped silently (12 became 10 for blur radius) with no message. | E1 7-8 | ui | open |
| FD4-8 | P2: A transition leaves no mark on the timeline (no badge or bar at the cut), the cut cannot be clicked to edit it (click selects clip2), and its duration is only a 79 px slider (0.1 to 3 s, step 0.1) with no number box. | E2 B8-B11 | ui | open |
| FD4-9 | P2: Effect keyframes are not drawn on the timeline clip (only the diamonds in the Details card and the separate "Keyframe graph" heading); after keying radius at 0:00 and 0:10 the clip looks unchanged. | E1 9-11 | ui | open |
| FD4-10 | P2: Looks and transitions are text-only buttons: no thumbnail or live preview of the clip with the look, no animated transition preview (the picker shows a name and one sentence). 20 looks by name only is hard to choose from. | E2 B8, E3 3, E3 6 | ui / fx | open |
| FD4-11 | P2: Applying a preset to several clips appends it: the selected clip that already carries the stack gets it twice (`vignette+glow+vignette+glow`). There is no replace option and no warning. | E5 8 | ui | open |
| FD4-12 | P2: No "Copy effects / Paste effects" (or paste attributes) between clips. Ctrl+C / Ctrl+V copies the whole clip; moving a stack to existing clips needs save preset, multi-select, apply (about 13 clicks). The palette has nothing for it. | E5 | ui | open |
| FD4-13 | P2: Colour and looks shows two sliders both labelled "Strength" (starter look, my look). The my-look slider is relative to the saved state (100 % = what was saved, here a look at 70 %), cannot exceed it and forgets which look it belongs to when the section is closed. Needs distinct labels ("Look strength", "My look strength") and a hint. | E3 6, E3 10 | ui | open |
| FD4-14 | P2: Putting a green screen above a clip needs the unlabeled PiP icon in the timeline toolbar (name only in the tooltip) and a "Choose an overlay" dialog; import puts the file on V1 after clip1 first, so the spare copy has to be deleted (5 steps). Dragging from the bin onto V2 was not tried. At 1280x800 the 4-track timeline cuts off the lowest audio track. | E4 3-5 | ui | open |
| FD4-15 | P3: Text fit in the narrow Details column: effect name truncated ("Gaussi..."), "Spill suppression" wraps as "suppressio / n", "Key colour" row has an "Opacity" slider next to the swatch that reads as clip opacity, and the on/off, up, down, remove icons of an effect card have no visible text. | E1 6, E4 6 | ui | open |
| FD4-16 | P3: After `Ctrl+A` with 4 clips, Details says "4 clips + linked audio" but the timeline outlines only clip1 (Shift+click selection outlines both). Seen once; possibly a missed redraw. | E5 6 | ui | open |
| FD4-17 | P3: One console error `Failed to load resource: net::ERR_FILE_NOT_FOUND` after reloading the page with two clips on the timeline (the project and media came back correctly). Not seen in any other step. | E6 9 | persist | open |
| FD4-18 | P3: Saved presets and my looks can be applied and deleted only: no rename, no thumbnail, no confirmation after saving. | E3 8, E6 6 | ui | open |
| FD4-19 | P3: The first-run toast "Drag an edge to trim" stays on screen in every step of every journey (about 20 s each) over the lower timeline; with 3 or more tracks it covers lane area. | all | ui | open |

## Slowest steps
1. **E4 step 6, open Effects, Add effect, pick Chroma key: 2.2 s** (3 clicks and a scroll through a 63-entry list; the pick alone is about 1 s).
2. **E7 and E1, picking an effect: 0.7 to 1.1 s per effect** (first-use shader compile; every effect added in E5, E6 and E7 took about 1.0 s from click to settled preview).
3. **E3 step 9, select clip2, reopen "Colour and looks", apply "My warm grade": 1.7 s** (3 clicks; the section is closed again for each clip).
(Import of two 1080p clips took 1.3 to 2.2 s in every run and is not counted: it belongs to M2.)

## Where a first-timer would not find effect/transition controls
- **Left rail** (Media, Audio, Text, Captions, Voice-over): no Effects, Filters, Transitions or Stickers entry. This is where a CapCut user looks first.
- **Media panel**: the second icon next to Import (looks like "effects") is only "Filter and sort" for the bin.
- **Command palette** (Ctrl+K): no command for effect, filter, look, transition, chroma key, blur, colour or preset. Searching these words says "No command matches that".
- **Timeline More menu, top "..." menu, clip right-click menu**: no effect or transition entries.
- **The cut between two clips**: no transition badge, hover or click target; clicking selects the incoming clip.
- **Details panel, nothing selected or on first selection**: Video tab shows Transform; "Effects" is a collapsed heading below the fold under "Crop & flip"; "Transition in" and Presets are at the bottom of the Effects section; "Colour and looks" is another collapsed heading below that. The headings carry no icon or count until used ("Effects (1)").
- **Empty states**: no first-run text mentions effects. The hint toast talks about trimming and splitting only.
- **Chroma key**: filed under "Key" in a 63-entry list without search; the entry is named "Chroma key" (not checked whether its description says "green screen").
- **Overlay for keying**: the unlabeled PiP icon in the timeline toolbar.
- **Copy effects to other clips**: only through a saved preset and multi-select; no command or shortcut.
