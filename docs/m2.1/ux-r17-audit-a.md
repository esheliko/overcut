# UX round 17, audit A (desktop power user)

Setup: main @ eab3e66, `apps/web/dist` via `vite preview :4201`, Playwright (headless Chromium, software GL, `?e2e=bare` for the project hook), dark theme, 1440x900 (all journeys) and 1920x1080 (editor, export, palette), DPR 1, mouse + keyboard. Media: beach, city, portrait, photo, music as given. axe (`@axe-core/playwright`, wcag2a+aa): 0 violations on editor 1440 and 1920, export dialog, palette, 320 px editor. No horizontal scroll at 320 px or on any view. D-01..D-08 not reported.

Timing note: each step includes my 150-400 ms settle wait, so the app itself answered inside one or two frames everywhere; the table is "what a script waits", not a speed claim. Export time is real (software rendering, no GPU).

## Timings (ms)
| Journey 1, mouse, 50 s edit | ms | Journey 2, keyboard only | ms |
|---|---|---|---|
| Import 5 files, all 5 on the timeline | ~1200 | Import (Ctrl+I opens a native picker, not drivable; used the file input) | 1079 |
| Portrait to PiP (select, delete, seek, card menu "Add as overlay") | 479 | Alt+T, Home, 6 x Shift+Right | 49 |
| Scale 35 / keyframe diamond + X,Y at 22 s | 277 / 354 | Escape, Enter (pick clip), S split | 287 |
| Seek 28 s, X,Y (2nd keyframe) | 271 | 2 x Shift+Right, `[` trim, Delete (ripple) | 446 |
| Split @6 s / trim start `[` / ripple delete | 321 / 330 / 336 | M marker, Ctrl+K "speed" | 381 |
| Speed 2x (ripples later clips and sound) | 512 | Ctrl+E dialog, 12 x Tab, Esc | 462 |
| Music: volume 60, fade in 1, fade out 3 | 521 | | |
| 3 markers (M) | 819 | Journey 3 | ms |
| Open export dialog | 68 | 20 splits, then 20 x Ctrl+Z (state identical to before) | 1162 / 947 |
| Export 1080p30 MP4, 30 s, 902 frames | 74 000 | "Show first gap" | 797 |
All journeys finished; no P0. PiP keyframes interpolate correctly (checked mid-point). Ripple edits carry the PiP and the sound along.

## Known items, status
| Item | Now |
|---|---|
| First clip silently sets the canvas | STILL PRESENT (A-1) |
| Toast / tooltip covering picture, lanes or window edge | STILL PRESENT (A-8, A-9) |
| Export: no 60 fps, no 4K, no explicit 1080p | STILL PRESENT (A-7) |
| Music longer than pictures: loop / fade / trim offered | STILL PRESENT, only a "gap will be black" warning (A-4) |
| "Show first gap" selects the gap | STILL PRESENT (A-5) |
| Export shows no picture while exporting | FIXED: live frame, % and frames (a-05) |
| Ripple / roll trims drive the preview | FIXED for ripple (preview shows the tail frame, name chip shows new length); roll refuses un-trimmed clips with a clear toast (not tested on trimmed clips) |
| No marker list | PARTLY: list exists (More > Marker list, rename/delete/jump) but is hidden (A-11) |
| Waveform colour per lane | PARTLY: music is gold, all other sound green; two sound lanes look the same (A-17) |
| Canvas dialog native selects | FIXED (chips); export Advanced still has 4 native selects (A-6) |

## Findings
| ID | Sev | What happened (plain words) | Where / screenshot | Suggested fix (likely source) |
|---|---|---|---|---|
| A-1 | P1 | I imported portrait.mp4 first, then beach.mp4. The whole project silently became 9:16 (1080x1920) and the landscape clip sits small inside it. No note, no undo cue. Only the Canvas dialog says "Matches your first clip". | Editor 1440; a-03 (a-14 dialog) | Say it when it happens: toast "Canvas set to 9:16 from portrait.mp4. Change" with a Canvas action; for a first clip that is not 16:9 ask once. `media/plan.ts:95`, `canvas.ts adoptedFormat`, `App.tsx` toast |
| A-2 | P2 | With 4 lanes the Details panel is only ~450 px tall. For the music clip "Fade in" is cut in half and "Fade out" is below the fold; Speed tab ends in a cut "Loop plays" row. I have to scroll the panel for the most common audio controls. | Editor 1440x900; a-01 | Put Fade in/out next to Volume in one row, or let Details use the full right column height; keep section order compact. `inspector/AudioSection.tsx`, `inspector.css` |
| A-3 | P2 | Layout jump: adding the 4th lane (PiP overlay) makes the timeline grow 339 to 390 px; the preview and Details shrink 508 to 457 px and the picture gets smaller under my hands. 3 lanes is stable. | Editor 1440x900; a-07 then a-08 | Fix the timeline height and scroll lanes inside it (CapCut), or reserve room for 5 lanes up front. `layout/split.ts`, `Timeline.tsx` |
| A-4 | P2 | Music (30 s) is longer than the pictures (22 s after my cuts). Nothing happens at the edit; the only hint is a hatched tail and, in Export, "1 gap (8 s) that will be black". No offer to trim the music to the picture, fade it out, or loop. Inspector Length says 30:01, transport says 30:02. | Editor + export; a-09 | Export warning gets actions: "Trim music to picture", "Fade out music", plus a clip-menu "Fit to project end"; make Length and total use one rounding. `export/ExportDialogView.tsx`, `inspector/detailsModel.ts` |
| A-5 | P2 | "Show first gap" moves the playhead and outlines the hatched gap, but Details still says "Nothing selected", Delete does nothing, right-click shows no menu and a click on it selects nothing. Closing the gap needs Ctrl+Del from the More menu. | Export > Show first gap; a-09 | Make a gap a selectable item (click and from "Show first gap"): Delete/Ctrl+Del closes it, a right-click menu offers Close gap / Fill with black. `timeline/gaps.ts`, `ExportDialog.tsx:56` |
| A-6 | P3 | Export > Advanced uses four native selects (Resolution, Frame rate, Format, Quality) although the design system says pickers are chips. They look and behave differently from the Canvas dialog. | Export dialog; a-04 | Use `export/Chips.tsx` rows. `export/ExportDialogView.tsx:295-303` |
| A-7 | P2 | Export offers resolution Same/720p/480p and frame rate Same/25/24 only. No 60 fps, no 4K, no explicit "1080p" label (a 1080p project says "Same as project"). The Canvas dialog does offer 50/60 fps, so export and canvas disagree on what is possible. | Export Advanced; a-04 | Offer 1080p / 1440p / 4K and 24/25/30/50/60 (greyed with a reason if the source is smaller); show "1080p" in the label. `export/model.ts` |
| A-8 | P2 | Toasts land on the bottom edge of the picture, just above the transport: "No extra footage to roll: trim one of the clips first" and "There is no gap before the selection" both sit on the preview I am judging. | Editor 1440; a-02, a-13 | `--toast-bottom` is measured to the wrong anchor; measure the transport row top (or timeline top) so the toast clears the picture. `App.tsx:364`, `styles.css:165-169` |
| A-9 | P2 | Tooltip of the rightmost toolbar button ("Fit timeline to the window") is cut off by the window edge (about 66 px outside). Toolbar tooltips also drop onto the ruler and the top lane (Ripple tip is 320x60 over the ruler and V2). | Editor 1440; a-06 | Clamp tooltips to the viewport and flip them to the left for right-edge buttons; keep them shorter than the ruler row. `styles.css:873 .tb-tip`, `layout/ToolButton.tsx` |
| A-10 | P2 | Keyboard: Shift+Up/Down (previous/next marker) and Up/Down (previous/next cut) do nothing while any clip is selected, which is right after every edit. They only work after Esc. Next cut also skips the end of the overlay clip (0:04, 0:14, 0:19, then not 0:22). | Editor 1440; (keys, no shot) | Marker jumps should work with a selection (Up/Down is only lane/selection movement without Shift); include all lanes in "next cut". `timeline/TimelineCanvas.tsx:803`, `timeline/markers.ts:75` |
| A-11 | P2 | A marker list exists, but only under Timeline More > Marker list. The palette has add/edit/prev/next but no "Marker list", and there is no shortcut or ruler affordance. Times in it read 00:03:00 while the transport reads 00:00:03:00. | More menu; a-11, a-10 | Add the command to the palette and a key (e.g. Shift+M), show the same timecode format. `Timeline.tsx:685`, `timeline/MarkerMenu.tsx` |
| A-12 | P3 | Marker names are drawn over the ruler time labels ("Marker 2" on top of 0:10, "Marker 3" on 0:15), so both are hard to read. | Editor 1440; a-12 | Put marker labels in their own strip under the ruler or hide the tick label under a marker. `timeline/draw.ts` |
| A-13 | P3 | Hover/press gaps: no hover change on the bin card "+" and tag buttons, the "Make a lighter copy" switch, "Clear lighter copies", and the Details headers Crop & flip / Keyframe graph / Speed; no press change on any Details header or tab. Bin card buttons are 35x35, the Canvas pill is 72x28. | Editor 1440 (computed-style sweep of 49 controls) | Apply the r16 T2-06 hover/press tokens to these classes. `interaction-states.css`, `inspector.css`, `home-library.css`, `media/MediaBin.tsx` |
| A-14 | P3 | Canvas dialog shows the same choices twice: five ratio tiles on top and a "Shape" chip row (16:9, 9:16, 1:1, 4:5, 21:9) below, plus Custom size. | Canvas dialog; a-14 | Keep one row (tiles) and put "Match first clip" / "Custom" beside it. `ProjectDialogs.tsx` |
| A-15 | P3 | Export says "About 4 minutes left" at the start; the 30 s export took 74 s. The line "MP4 · the sound may not play in some apps" sits right under the headline size of the default option, which reads as a warning on the normal case. | Export dialog; a-05 | Smooth the estimate (hide it until 5%); move the QuickTime caveat to the format detail. `export/useExport.ts`, `ExportDialogView.tsx` |
| A-16 | P3 | Edit history shows two entries named just "Edit" (the Scale and Position Y changes) between "Clip transform" entries. | Edit history (More); no shot | Name them "Clip scale" / "Clip position". `timeline/EditDialogs.tsx:43`, inspector commit labels |
| A-17 | P3 | Every non-music sound lane uses one green waveform; two sound lanes (A1 voice, A3 effects) cannot be told apart by colour. The test tones render as flat lines, so wave shape was not judged. | Timeline; a-08 | Tint per lane from the track colour. `timeline/soundLane.ts waveInk` |
| A-18 | P3 | Bin cards: every video card carries a "Making a lighter copy for smooth editing... 0%" block plus a switch, doubling card height; 5 items need scrolling, and the transport row also gains a "Full quality" chip / status text that nudges the play cluster by about 3 px when it appears. | Media bin and transport; a-07 | One-line progress on the card poster; fixed-width status slot in the transport. `preview/proxy/ProxyHint.tsx`, `PreviewPanel.tsx` |
| A-19 | P3 | Export dialog focus: Tab from "Export anyway" leaves the dialog to the page body (one stop) before wrapping to Close. | Export dialog (keys) | Trap focus with a sentinel. `export/ExportDialog.tsx` |
| A-20 | P3 | Position X/Y take values up to 100 %; 50 % already puts the PiP fully off the picture (I typed 70 and got an invisible clip with handles floating outside). No cue. | Inspector, PiP | Clamp or tint the field when the clip is entirely off canvas. `inspector/transformModel.ts` |

## Counts and checks
Counts: P0 0, P1 1 (A-1), P2 9 (A-2, A-3, A-4, A-5, A-7, A-8, A-9, A-10, A-11), P3 10 (A-6, A-12 to A-20). Total 20.
Do-not-regress: no toast over the transport (but over the picture edge, A-8); no horizontal scroll at 320/1440/1920; layout jump found (A-3); axe clean (4 views + 320).
Not tested: a real 4K-ish first clip (no such file in the set; portrait first covers the rule), roll on an already-trimmed cut, native file picker (Ctrl+I), audio loudness.
Screenshots: `docs/m2.1/img/r17-audit/a-01.png` to `a-14.png` (01 Details crop, 02 roll toast, 03 portrait first, 04 export Advanced, 05 exporting, 06 tooltip clipped, 07 3 lanes, 08 4 lanes, 09 gap, 10 marker list, 11 More menu, 12 marker labels, 13 gap toast, 14 Canvas dialog).
