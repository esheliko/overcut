# M4 baseline: tablet (touch) and keyboard-only journeys (effects, transitions, looks)

Run header
- Date: 2026-12-05 (container clock). Branch `m4`, built `apps/web/dist` served by `vite preview` on :4173. Auditor: Sonnet persona "tablet + keyboard-only". No code, git or build touched.
- Method: r16 method (`docs/m2/ux-r16-brief.md`) as used in `docs/m3/journeys-desktop.md`: persona journeys, each step timed and screenshotted (deviceScaleFactor 1), findings rated P0 (blocks the task or loses data), P1 (a CapCut user gives up or is confused), P2 (noticeable), P3 (polish). Scripts: `/tmp/audit/scripts-kb/` (`kb.js` keyboard run, `k4.js` focus rings + axe, `k5.js` palette probe, `t1.js` tablet run, `lib.js`).
- Container caveat: no GPU, software decode, 4 vCPU, headless Chromium (Playwright 1.65 from `/opt/node-tools`). UI step times are representative of logic, not of a real tablet. The File System Access pickers were removed (as in `tests/smoke/keyboard-only.ts`), so import used the `<input>` path. Media: `clip1.mp4`, `clip2.mp4` (1080p30, 20 s, sound), `greenscreen.mp4` (10 s), `music.mp3` (unused here).
- Keyboard-only run: 1280x800, `page.keyboard` only (no mouse, no touch, no click/fill/focus calls). Files were chosen the keyboard way (Enter on Import, answer the file chooser; Ctrl+I later). Reads of the page (store, aria, computed style) were used to check results. Tab counts below are real key presses.
- Tablet run: Chromium with `hasTouch` at 1024x768 (landscape) and 768x1024 (portrait); taps are `touchscreen.tap` / `locator.tap`, drags are real CDP touch events (start, 10 moves, end). It is touch emulation on a desktop Chromium, not an iPad or an Android tablet: no real touch feel, no on-screen keyboard, no system file picker.
- Not tested (could not be): preview picture with effects on a GPU (the preview draws in software here; I only confirmed it draws), the operating system's native colour picker for the Key colour (headless has none), screen reader speech (only the aria-live text was read), the effect preview at playback speed, real iPad Safari, export with effects.
- Screenshots: `docs/m4/img/base-t-NN-<what>-<size>.png` (NN 01-25 keyboard 1280; 31-45 tablet 1024; 51-65 tablet 768). Each under 150 KB; the ones above ~140 KB had their palette reduced to 96 colours.
- Time = machine time of the step (key press or tap to the UI settling), not think time.

## J-K1 Keyboard-only, 1280x800: import, effect, tweak, transition across a cut, colour, look, save look, key, copy to several, preset
Setup: fresh project (`?e2e=bare`), clip1 + clip2 imported in one pick, they land back to back on V1 (0-20 s, 20-40 s).

| # | Step | Keys | Time | Result |
|---|---|---|---|---|
| 1 | Load, Tab to Import | 8 Tab | 0.47 s load, 0.09 s | Skip link, Projects, name, Commands, Theme, Menu, Media rail, Import tile. Every stop has a 2 px focus ring ([01](img/base-t-01-empty-1280.png)). |
| 2 | Import 2 clips (Enter, answer chooser) | 1 Enter | 0.75 s | Both clips on the timeline, focus lands on the first library card ([02](img/base-t-02-imported-1280.png)). |
| 3 | Select clip (Alt+T, Enter), open Details (Alt+6) | 3 | 0.38 s | Focus on the "Video" tab. Nothing about effects is visible yet: Effects is a collapsed row below Transform and Crop ([03](img/base-t-03-details-before-effects-1280.png)). |
| 4 | Reach the Effects header | 19 Tab (from Alt+6); or 20 Shift+Tab from the timeline | 0.31 s | Whole route from load without a shortcut: Tab (skip link), Enter, Enter (pick clip), 20 Shift+Tab = about 23 presses. With the three shortcuts known: Alt+T, Enter, Alt+6, 19 Tab. |
| 5 | Open Effects (Enter), Tab to Add effect, Enter | 1 Enter, 1 Tab, 1 Enter | 0.32 + 0.38 s | Picker opens inline under the button: 68 effect buttons in category groups, no search field ([05](img/base-t-05-picker-1280.png)). |
| 6 | Tab to Vignette, Enter | 39 Tab, Enter | 0.92 + 0.56 s | Added; live region says "Vignette added". **Focus is lost to BODY** (the picker closes, focus returns to the start of the page). |
| 7 | Tab to the Amount slider, arrows | 78 Tab from BODY | 1.8 s with arrows | 78 presses to get back to the new effect's first control. Left x5 + Down x2 moved 60 to 53 (1 per press), Shift+Left / PageDown to 42 (10 per PageDown). Focus ring visible but on a 23 px wide slider ([07](img/base-t-07-slider-tweaked-1280.png)). The slider is only 23 px wide (see FT4-1). Not announced (only the native value). |
| 8 | Number field: type 40, Enter | 1 Tab | 0.30 s | Value 0.4 written. Works. |
| 9 | Keyframe diamond (Enter) | Shift+Tab, 2 Tab, Enter | 0.26 s | `aria-pressed` true. No announcement ([08](img/base-t-08-keyframe-1280.png)). |
| 10 | Make a handle: trim clip1's end by 2 s (playhead 18 s, `]`) | Alt+T, Esc, Home, 18 Shift+Right, Enter, `]` | 0.60 s | Needed because two whole clips have 0.0 s of footage after the cut. Magnetic closes the gap (clip2 now at 18 s). |
| 11 | **First try, before the trim**: choose Wipe on clip2 across the uncut cut | 25 Tab + Enter | 0.5 s | Nothing happens. The Wipe card shows as selected, the project has no transition, no message, no announcement; only the grey note "The clip before has 0.0 s of footage left after its end, so the transition cannot be longer" is on the page ([11 with a handle](img/base-t-11-transition-chosen-1280.png)). |
| 12 | Select clip2 (Alt+T, Right), Alt+6, Tab to "Choose a transition" | 21 Tab | 0.07 s | Section sits at the bottom of Effects, under the effect list and Presets ([09](img/base-t-09-transition-section-1280.png)). |
| 13 | Enter (opens the 20-card grid), Tab to Wipe, Enter | 25 Tab | 0.41 + 0.51 s | Grid has search, 7 category chips, 20 cards. Wipe applied to clip2: `overcut.wipe`, 1.0 s. The cut shows no transition marker on the timeline ([10](img/base-t-10-transition-picker-1280.png)). No announcement. |
| 14 | Duration slider (4 Tab, Right x5), easing select (Down) | 5 Tab | 0.04 s | 1.0 s to 1.5 s. Slider is a normal width here (77 px). Works. |
| 15 | Alt+T from the easing select | 1 | 0.03 s | **Nothing**: focus stays on the select; Alt+T is blocked inside selects (and Left/Right then change the select). |
| 16 | Back to clip1, collapse Effects, open "Colour and looks" | 13 Tab + Enter, then 1 Tab + Enter | 0.49 + 0.01 s | With the transition grid left open, Colour and looks was more than 60 stops away; collapsing Effects first costs 13 Tab ([13](img/base-t-13-colour-open-1280.png)). The grid also stays open for the next clip. |
| 17 | Add Exposure (colour chip) | 2 Tab, Enter | 0.51 s | "Exposure added"; focus stays on the chip (unlike the effect picker). Tuning it: Alt+6 then 11 Tab to its slider ([14](img/base-t-14-exposure-added-1280.png)). |
| 18 | Apply the look "Autumn", Strength slider | 31 Tab, Enter; 20 Tab, Left x20 | 0.52 + 0.56 s | "Applied Autumn"; Strength 100 to 80 in 20 presses ([15](img/base-t-15-look-applied-1280.png), [16](img/base-t-16-look-strength-1280.png)). |
| 19 | Save as my look (Enter, type, Enter) | 2 Tab | 0.57 s | Name field gets focus, "Saved Kb look" announced; focus then drops to BODY ([17](img/base-t-17-look-saved-1280.png)). |
| 20 | Effects preset: Save these effects as a preset | 29 Tab from the Effects header | 0.74 s | Saved, name field takes focus. **No announcement** (only a failure is announced) and focus drops to BODY ([18](img/base-t-18-preset-saved-1280.png)). |
| 21 | Select both clips (Ctrl+A), Details, open multi Effects, preset to all | 1 + 3 Tab | 0.34 + 0.53 s | Section "Add effect to 2 clips / Remove all effects / Presets"; announced "Preset Kb stack applied to 2 clips". It **appends**: clip1 now has the stack twice (vignette, exposure, look x2) ([19](img/base-t-19-multi-open-1280.png), [20](img/base-t-20-multi-applied-1280.png)). There is no "copy effects from this clip to those". |
| 22 | Import greenscreen (Ctrl+I), add as overlay (Alt+1, Tab to card, Shift+Enter) | 6 Tab | 1.5 + 1.9 s | Ctrl+I put the file in the library only (timeline already had clips). Alt+1 focuses the Search field, 6 Tab to the first card. Overlay lands on V2 at the playhead ([21](img/base-t-21-greenscreen-imported-1280.png)). |
| 23 | Chroma key: Effects, Add effect, Tab to Chroma key, Enter | 19 + 1 + 5 Tab | 0.38 + 0.51 s | Chroma key is 5 Tab into the picker (category "Key" is first). "Chroma key added", focus lost to BODY again ([22](img/base-t-22-chroma-picker-1280.png)). |
| 24 | Tune it | Alt+6, 19 + 3 Tab | | Stops: Key colour (colour input), Opacity, then Tolerance, Edge softness, Spill suppression, Show matte: each parameter is three stops (slider, number, keyframe), 17 stops to "Add effect" ([23](img/base-t-23-chroma-controls-1280.png)). The key colour opens the native colour picker (not testable here); there is no eyedropper from the preview. Show matte is a 24 px checkbox. |

First-timer view on the same screen: nothing selected shows "Nothing selected / Click a clip on the timeline..." and no word effects, transitions or filters ([24](img/base-t-24-first-timer-no-selection-1280.png)).

### Keyboard checks
| Check | Result |
|---|---|
| Tab presses to the effects panel | 23 from load without any shortcut (skip link, Enter, Enter to pick, 20 Shift+Tab); 4 + 19 = 23 with Alt+T, Enter, Alt+6, 19 Tab. Add effect is 1 more Tab after opening the header. A transition is 21 Tab on from Alt+6. |
| Focus rings | Every stop in the effects panel (17 of 17 on Chroma key, 20+ elsewhere) has a visible outline (2 px solid). The slider ring wraps a 23 px thumb-only box. None missing. |
| Sliders and arrows | Native `input[type=range]`: Left/Right/Down = 1 step, PageUp/PageDown = 10, number box takes typed values. Works, no pointer needed. |
| Only reachable by pointer | The timeline is a canvas: no transition marker or effect badge exists there to focus (see FT4-7); the preview's transform handles are pointer-only (keyboard route is Details > Transform). Everything in the Effects panel is a normal DOM control. Native colour well: untested. |
| Announcements (aria-live) | Exist: "Vignette added", "Exposure added", "Chroma key added", "Applied Autumn", "Saved Kb look", "Preset Kb stack applied to 2 clips". Missing: slider value, on/off, remove, reorder, keyframe, transition chosen or refused, effects preset saved (code announces only the failure). A stale message stays in the region until the next one. |
| Command palette (Ctrl+K) | "split" finds Split at playhead. "effect", "vignette", "transition", "dissolve", "look", "filter", "chroma", "blur", "colour", "preset": **No command matches that** ([25](img/base-t-25-palette-effect-1280.png)). |
| axe (`@axe-core/playwright`, wcag2a, 2aa, 21aa) | 0 violations on the empty effects panel, with the picker open, with Chroma key added, on the transition picker, and on the effects panel with the picker open. The canvas is invisible to axe. |

## J-T1 Tablet landscape, 1024x768, touch: add an effect and tweak it, transition across a cut, apply a look
| # | Step | Time | Result |
|---|---|---|---|
| 1 | Open app, empty editor | 0.65 s | Left rail now has Media, Audio, Text, Captions, Voice-over and **Edit** (the Details panel lives behind "Edit"). Rail buttons are 72x58 ([31](img/base-t-31-empty-1024.png)). |
| 2 | Import 2 clips | 2.3 s to both on the timeline | Both placed back to back; no horizontal overflow (page 1024 = viewport) ([32](img/base-t-32-imported-1024.png)). |
| 3 | Tap clip1 on the canvas timeline | 0.58 s | Selected with its linked sound. Nothing in the layout tells you where its settings went ([33](img/base-t-33-clip-tapped-1024.png)). |
| 4 | Tap Edit in the rail | 0.77 s | Details opens as a 268 px column over the media panel: Video / Audio / Speed tabs and a scroll area about 300 px tall ([34](img/base-t-34-edit-sheet-1024.png)). |
| 5 | Tap Effects, Add effect | 0.56 + 0.58 s | "No effects yet. Add one to change how this clip looks." plus a 44 px button; the picker opens inline in the same short scroll area ([35](img/base-t-35-effects-open-1024.png), [36](img/base-t-36-effect-picker-1024.png)). |
| 6 | Tap Vignette | 0.82 s | Added with default 60 %. **The Amount slider is 23 px wide** (thumb only), the Colour / Opacity row runs off the panel's right edge (number box 381 > 369 px) ([37](img/base-t-37-vignette-added-1024.png)). |
| 7 | Drag the Amount thumb 60 px right | 1.0 s | Value jumps 60 to 100: with a 23 px track, any touch movement is the whole range ([38](img/base-t-38-slider-dragged-1024.png)). |
| 8 | Tap the number field, type 30 | 0.62 s | Works (0.3). The number box is the only usable control here ([39](img/base-t-39-number-typed-1024.png)). |
| 9 | Tap a keyframe diamond | 0.47 s | Pressed. 44 px target. |
| 10 | Seek by tapping the ruler (6.7 s), tap Split, tap the second piece | 0.95 + 0.55 s | Needed for a handle (a cut in one source has footage on both sides). Effects stack goes to both halves ([40](img/base-t-40-split-1024.png)). |
| 11 | Edit > Effects > "Choose a transition" | 0.66 s | 154x44 button at the very bottom of Effects (below the list, Add effect and Presets). |
| 12 | Tap Wipe | 0.71 s | Applied to the second piece (1.0 s). **The picker is cut off by the panel edge**: the second card column ("Blinds", "Split wipe"), the search field, category chips and descriptions run past x=369 (up to 407) ([41](img/base-t-41-transition-section-1024.png), [42](img/base-t-42-transition-picked-1024.png)). |
| 13 | Drag the Duration slider (103 px wide) | 0.83 s | 1.0 s to 2.6 s; usable. The cut shows no transition marker on the timeline ([43](img/base-t-43-transition-duration-1024.png)). |
| 14 | Colour and looks, tap Autumn | 1.3 s | Look chip 131x44, applied ([44](img/base-t-44-look-applied-1024.png)). |
| 15 | Drag Strength (79 px wide) | 0.86 s | 100 to 25. Usable ([45](img/base-t-45-look-strength-1024.png)). |
| 16 | 44 px audit of the effects, colour and picker controls | | Under 44: the effect sliders (23x44, and 0x44 for colour opacity). Everything else measured 44 px high or more (buttons 44, chips 44, cards 44-52). |

## J-T2 Tablet portrait, 768x1024, touch: same journey
| # | Step | Time | Result |
|---|---|---|---|
| 1 | Open app, import 2 clips | 1.0 s, 2.7 s | Media panel on top, preview, timeline below. The timeline ruler is cut at 0:40 and the zoom row shows only "-" and "+" ([52](img/base-t-52-imported-768.png)). The time readout "00:00:00:00 / 00:00:40:00" runs under the previous-frame button. |
| 2 | Tap clip, tap Edit | 0.55 + 0.71 s | Details opens as a full-width sheet **above** the preview, but its scroll area is only about 130 px tall (between the tab strip and the preview) ([54](img/base-t-54-edit-sheet-768.png)). |
| 3 | Effects, Add effect, tap Vignette | 0.47 + 0.51 + 0.84 s | Works. Sliders are 299 px wide here, so drag works (60 to 71 for a 60 px drag) ([57](img/base-t-57-vignette-added-768.png), [58](img/base-t-58-slider-dragged-768.png)). The Opacity number box is clipped at the right edge (764 > 752). |
| 4 | Split, select second piece, Choose a transition, tap Wipe | 0.90 + 0.55 + 0.70 + 0.77 s | Applied, cards are not clipped here (4 across); but only 2-3 rows of cards are visible at a time in the 130 px band ([61](img/base-t-61-transition-section-768.png), [62](img/base-t-62-transition-picked-768.png)). |
| 5 | Duration slider (436 px wide) | 0.84 s | 1.0 s to 2.5 s. Good. |
| 6 | Colour and looks, tap Autumn, Strength | 1.37 + 0.88 s | Works (look chips 125x44, slider 355 px) ([64](img/base-t-64-look-applied-768.png), [65](img/base-t-65-look-strength-768.png)). |
| 7 | Overflow | | No page-level horizontal scroll at 1024 or 768. Two controls spill past the panel's right edge (Opacity number box). |

Console: no errors in any run. No P0 found: nothing lost data or blocked the task once a handle existed.

## Findings
Ledger rows (ready to paste): | ID | What | Source | Lane | State |

| ID | What | Source (journey step) | Lane | State |
|---|---|---|---|---|
| FT4-1 (P1) | Effect sliders collapse to 23 px wide (colour Opacity slider 0 px) inside the 268 px Details panel at 1024x768 and 1280x800. By touch a 60 px drag moves the value 60 to 100, so no value can be set except by typing; the keyboard ring wraps a thumb-only box. At 768 portrait the same sliders are 299 px and fine. | J-T1 6-7, J-K1 7, 24 | ui | open |
| FT4-2 (P1) | At 1024x768 the transition picker overflows the 268 px Details column: second card column, search field, category chips and descriptions are cut at the panel edge (right 407 > 369 px); the Colour/Opacity number box also runs out. Picking works, but you cannot see or read half of what you pick. | J-T1 12, 6 | ui | open |
| FT4-3 (P1) | At 768x1024 the Edit sheet leaves a scroll area about 130 px tall (tabs above, preview below). Effect list, picker and parameters are read through a letterbox; adding an effect means scrolling a slit. | J-T2 2-4 | ui | open |
| FT4-4 (P1) | First-timer cannot find effects, transitions or looks. No Effects / Transitions / Filters tab in the left rail (Media, Audio, Text, Captions, Voice-over, Edit); nothing selected shows "Nothing selected"; the Ctrl+K palette has no command for effect, transition, look, filter, chroma, blur, colour, vignette, dissolve or preset ("No command matches that"). Effects live in Details > Video > a collapsed "Effects" row; "Colour and looks" is a second collapsed row; the transition is a third place at the bottom of Effects, under the list and Presets. | J-K1 3, 4, 24; palette check | ui | open |
| FT4-5 (P1) | A transition across a cut does nothing, silently, on two plain clips: whole imported clips have 0.0 s of footage after the cut, picking Wipe leaves the card pressed but no transition is written, no toast, no announcement; only a grey line says "0.0 s of footage left". The default first-timer case (import two clips, add a transition) therefore fails; the user must trim or split first, and nothing says so. | J-K1 11 | ui | open |
| FT4-6 (P1) | Keyboard: focus is lost to the page start after adding an effect from the picker, after saving a preset, saving a look and after adding Chroma key. Getting back to the new effect's first control was 78 Tab presses; the next control in the panel is where the user was, but focus is gone. (Colour chips keep focus, so the pattern is inconsistent.) | J-K1 6, 7, 19, 20, 23 | ui | open |
| FT4-7 (P2) | The timeline shows nothing for effects or transitions: no marker on the cut where a transition sits (cannot see, select or open it from the timeline; reachable only by selecting the incoming clip and scrolling to the bottom of Effects), and no badge on clips that have effects. CapCut shows both. | J-K1 13, J-T1 13 | ui | open |
| FT4-8 (P2) | The effect picker is 68 flat buttons with no search (the transition picker has one); Tab to Vignette took 39 presses. An open transition grid stays open across clips and pushes "Colour and looks" over 60 stops down, so Effects must be collapsed (13 Tab) first. | J-K1 5, 6, 16 | ui | open |
| FT4-9 (P2) | Announcements cover adds and applies only. Silent: slider and number changes, on/off, remove, reorder, keyframe toggle, transition chosen or refused (FT4-5), and effects-preset saved (only the failure is announced); the last message also lingers in the region. | J-K1 7, 9, 13, 20 | ui | open |
| FT4-10 (P2) | Alt+T (focus the timeline) does nothing while a select has focus (transition easing); arrows then change the select. Only Tab gets you out. (Not checked from a slider or a number field.) | J-K1 15 | ui | open |
| FT4-11 (P2) | No "copy effects from this clip to those": the only way to put one clip's stack on several is Save as preset then apply, and applying appends (clip1 ended with the stack twice). A CapCut user expects copy/paste of effects or "apply to all". | J-K1 21 | fx | open |
| FT4-12 (P2) | Chroma key: the Key colour is a native colour well (opens the OS picker, not testable here) and there is no eyedropper that samples the green from the preview, so the first step of keying is guesswork; defaults key greenscreen.mp4 only if the colour is exact. | J-K1 24 | fx | open |
| FT4-13 (P2) | At 768 portrait the time readout overlaps the previous-frame button and the Opacity number box is clipped at the right edge; at 1024 the same box runs past the panel. | J-T2 1, 3 | ui | open |
| FT4-14 (P3) | "Show matte" is a 24x24 px checkbox (target under 44 px) at the bottom of Chroma key, after four sliders. | J-K1 24, J-T1 16 | ui | open |
| FT4-15 (P3) | Every parameter is three tab stops (slider, number, keyframe): a 4-parameter effect is 12 stops; Chroma key is 17 stops to Add effect. Slider and number could be one stop. | J-K1 24 | ui | open |
| FT4-16 (P3) | The first clip (no clip before it) shows "Transition in" with the text "Plays over the clip underneath: put this clip on a track above..." and a full picker, which a first-timer reads as the way to transition into clip 1. | J-K1 16 (screenshot 13) | ui | open |
| FT4-17 (P3) | Ctrl+I with clips already on the timeline imports to the library only; Alt+1 puts focus on the search field, 6 Tab from the first card. A second clip is therefore "imported" but not on the timeline, with no toast pointing at the + button. (Documented rule; first-timer surprise.) | J-K1 22 | ui | open |

Counts: P0 0, P1 6, P2 7, P3 4.

Positive: axe 0 violations on every effects surface; every stop has a focus ring; sliders take arrows, PageUp/Down and typed numbers; colour and multi-clip panels announce; look and transition cards are 44 px; no horizontal page overflow at 1024 or 768; undo labels name the action.

## Slowest steps
1. Keyboard, getting back to a new effect's slider after adding it: 78 Tab presses (1.8 s with the arrows), because focus drops to the page start (FT4-6). Next: 39 Tab to Vignette in the unsearchable picker (0.9 s).
2. Tablet import of two 1080p clips: 2.3 s (1024) and 2.7 s (768) until both sit on the timeline; software decode here, so pessimistic.
3. Tablet "open Colour and looks and tap a look": 1.3 s (1024) and 1.4 s (768), the slowest tap step, probably the scroll-into-view and look pipeline compile on software.

Everything else was under 1 s per step; time is not the problem in these journeys, key presses and layout are.

## Where a first-timer would not find the effect / transition controls
- **Rail**: Media, Audio, Text, Captions, Voice-over only. No Effects, Transitions or Filters entry (CapCut has all three at top left). On a tablet "Edit" is the only door and it is named for position and size, not looks.
- **Nothing selected**: Details says "Click a clip on the timeline to change its position, size, speed and more"; effects are not mentioned.
- **Selected clip**: Details > Video tab, then three rows below Transform and Crop: "Effects" (collapsed), "Colour and looks" (collapsed), "Keyframe graph". On 1280x800 and 1024x768 the visible scroll area is about 300 px, on 768 portrait about 130 px.
- **Transitions** are not a place of their own: "Transition in" is the last block inside Effects, below the effect list, Add effect and Presets, and the first clip also shows it. The cut on the timeline has no icon, so the natural place to look (between the clips) offers nothing.
- **Palette (Ctrl+K)**: no effect, transition, look, filter, chroma, blur, colour command.
- **Transition between two whole clips** silently fails until a handle exists (FT4-5).
- **Looks** live in "Colour and looks" under the clip, a separate section from Effects whose Looks are also in the effect catalogue as category "look".
