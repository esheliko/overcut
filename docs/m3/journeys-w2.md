# M3 wave 2 audit: subtitles, export with a title, phone audio reach, keyboard Mute / Solo

Run header
- Date: 2026-12-04 (23:21 IST at write time). Commit: `b3a46f0` (the built `apps/web/dist`, served with `vite preview` on :4176, stopped afterwards). Baselines: `journeys-w1.md` (commit `242b8d6`), `journeys-desktop.md` and `journeys-phone.md` (commit `2d5e9b3`).
- Method: r16 (`docs/m2/ux-r16-brief.md`): persona journeys, each step timed and screenshotted (deviceScaleFactor 1), findings rated P0 (blocks the task or loses data), P1 (a CapCut user gives up or is confused), P2 (noticeable), P3 (polish). Touch journeys use Playwright touch input (`tap`, CDP touch drags). Keyboard journeys press real keys; only file choosers (headless) and the native colour well were driven by script.
- Container caveat: no GPU, software video decode and encode, 4 vCPU, headless Chromium (no Safari, no real iOS or Android). Export times are pessimistic; UI step times are representative. Audible playback cannot be judged; loudness is measured from the exported file with `ffmpeg ebur128`. The File System Access pickers were switched off (headless has no picker UI), so import and Save use the `<input>` and download paths. Exported files were decoded with ffmpeg and looked at. Scripts, media and raw shots: `/tmp/claude-0/s/538145885276/scratchpad/audit-w2/`.
- Media: `clip1.mp4` 1920x1080 30 fps 20 s with a synthesised voice, `music.mp3` 60 s, `vertical.mp4` 1080x1920 20 s (the baseline files, reused so numbers compare); `cues.srt` with 6 cues, one Hebrew ("שלום עולם"); `bad.srt` with `->` instead of `-->` on line 2.
- Result in one line: the W1A-1 P0 is gone (a project with a title and subtitles exports from the dialog, 78 s for 20 s), F1 now finishes end to end, music is two taps from its Volume slider on a phone, and Mute / Solo are reachable and clean in axe. No P0, no P1.

## J-D2 Title "Hello שלום" + subtitles, restyled, exported through the dialog (1440x900, keyboard only)
Focus and keys driven by Tab / Shift+Tab / Enter / Space / typing. Times (W1 run in brackets where the step existed).
| # | Step | Time (W1) | Result |
|---|---|---|---|
| 1 | Tab to Import (10 Tabs), pick clip | 1.7 s (2.2 s) | Clip on the timeline. Same focus landing on "Collapse Media". |
| 2 | Tab to the Text rail button (0 Tabs after Shift+Tab), Enter, Tab x2 to "Add text", Enter | 1.7 s (1.8 s) | Title on a new T1 track. Focus stays on "Add text". |
| 3 | Reach the words field | **15 Tabs** (15) | Unchanged (W1A-2). |
| 4 | Type "Hello " + "שלום" | 0.9 s (1.2 s) | Preview and the clip label show "Hello שלום", Hebrew in the right visual order. |
| 5 | Media rail button, Enter, Tab x4 to Import, choose `cues.srt` | 1.8 s | Toast "6 subtitles imported from cues.srt.", a "Subtitles 1" track on top with 6 clips, first cue selected, Details on its Text tab with the words, **Start 0.500 s** and **End 2.500 s** ([import](img/w2a-d2-restyled.png) shows the result after the edits). Focus stays on "Import media". |
| 6 | Reach the cue's words: **19 Tabs** from Import | 0.3 s | Nothing moves focus into Details after the import (W1A-2 again, now for cues). |
| 7 | Type "Welcome, friends", Tab x2 to End, type 2.8, Enter | 1.1 s | End shows `2.800`, Start `0.500`; one undo step. The seconds-with-three-decimals fields are keyboard friendly. |
| 8 | Restyle the track: Tab x5 to Size, type 7, colour #ffd400 by script (native well) | 0.6 s | Every cue takes the style at once (the track-wide note above the fields says so). Undo reads "Undo Subtitle style". The colour is still a bare colour well (W1A-3). |
| 9 | Export: 22 Tabs from the page to Export, Enter, 6 Tabs to the Export button, Enter | 0.9 s to open, **78 s** to finish (W1: error after 0.2 s) | Dialog opens, focus on its heading (as W1A-11). Done card: "Your video is ready", 15.9 MB, 0:20, MP4. |
| 10 | Tab x4 to Save, Enter; Tab x4 to Save .srt, Enter | 0.1 s | Downloads "Untitled project.mp4" and "Untitled project.srt"; note "Untitled project.srt downloaded." |
| | Total key presses | 154 | |

Verification of the files (ffmpeg, no UI): H.264 1920x1080 + Opus, 20.0 s.
- Frame at 1.0 s: yellow "Welcome, friends" (7 % size, black outline) in the lower third and white "Hello שלום" at the centre, Hebrew correct ([1 s](img/w2a-d2-frame-1s.png)).
- Frame at 2.6 s still shows the cue (it now ends at 2.8 s) and the title (to 3 s). Frame at 6.5 s shows the yellow Hebrew cue "שלום עולם" only, correctly shaped ([6.5 s](img/w2a-d2-frame-hebrew.png)).
- The sidecar `diff` against `cues.srt`: only cue 1 changed (`00:00:00,500 --> 00:00:02,800`, `Welcome, friends`); cues 2 to 6 are byte for byte the input, the Hebrew one included; the title is not in it (correct). The one other difference is an extra blank line at the end of the file (P3, W2A-9).

Malformed `.srt` (`bad.srt`, 1440x900 and phones)
- Desktop: a toast within 0.7 s: `bad.srt could not be read as subtitles (line 2: expected a time range like 00:00:01,000 --> 00:00:02,500, found "00:00:01,000 -> 00:00:02,000"), so it was skipped.` The project is untouched (1 clip). It names the file and the line and says what happened ([toast](img/w2a-d2-bad-srt.png)). Problems: the text is rendered with an arrow ligature, so "expected" and "found" show the same arrow and you cannot see what is wrong (W2A-2); the toast is gone between 0.7 s and 6.7 s and is not dismissible. A `.vtt` without the header gives `line 1: a WebVTT file must start with WEBVTT`.
- Phone (360x640 and 320x568): the same text in a red card with a close button, over the picture, no horizontal scroll ([320](img/w2a-p-320-bad-srt.png)).

## J-D3 Mute and Solo by keyboard (1440x900)
Clip + music (A1, A2). Real keys; axe-core 4 with wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa.
| # | Step | Result |
|---|---|---|
| 1 | Tab from the page start to "Mute A1" | 43 Tabs (not a sensible route; Alt+T is the shortcut to the timeline). |
| 2 | Alt+T, Tab | 1 Tab: focus on **Mute A1**, `aria-pressed=false`, a 2 px teal ring ([shot](img/w2a-d3-mute-solo.png) shows the painted M and S states on A1). |
| 3 | Space on Mute A1, Tab, Space on Solo A1 | Both flip (`aria-pressed` true; the painted M turns red and S teal). Tab order then continues Mute A2, Solo A2, then the "Trim to the video" toast. |
| 4 | Timeline, Enter (select the clip at the playhead), Shift+M, Shift+O, Shift+O, Shift+M | Mute A1 true, Solo A1 true, Solo false, Mute false: the shortcuts act on the selected sound's track and each press is one state change; the buttons' `aria-pressed` follow. |
| 5 | axe, whole page, and the track switches alone | **0 violations** on both (30 rules passed on the page). |
- Names are "Mute A1", "Solo A1", "Mute A2", "Solo A2" (BD-1 fixed). On a phone these four buttons are in the accessibility tree at `opacity: 0` with `pointer-events: none` (the painted switches are not shown there); a touch user gets Mute / Solo from the track-name menu (A1 chevron: Mute, Solo, Lock, Hide, each a 266x44 row, two taps).

## J-F1 First-time user, 1280x800, no stored data: "shorter, add music, caption saying Hello, save the video"
| # | Step | Clicks (running) | Machine time | Result |
|---|---|---|---|---|
| 1 | First screen | 0 | 2.1 s | Empty editor, Import tile. |
| 2 | Import clip | 1 | 3.8 s | On the timeline. |
| 3 | Drag the clip end from 20 s to 8 s | 2 | 5.0 s | Picture and sound trimmed together. |
| 4 | Import music | 3 | 8.1 s | Toast "The sound runs 52 s past the video / Trim to the video". |
| 5 | Trim to the video | 4 | 9.0 s | Music cut to 8 s. |
| 6 | Text rail button, Add text | 5, 6 | 10.8 s | Title on the timeline. |
| 7 | Click the words field, type "Hello" | 7 | 11.6 s | Extra click needed (W1A-2). |
| 8 | Export (opens the dialog) | 8 | 12.6 s | Dialog, 8 s, about 6.8 MB. |
| 9 | Export (go) | 9 | 12.7 s | Progress; **done after 30 s** (8 s of video, 3.8x real time). |
| 10 | Save | 10 | 43.0 s | Downloads "OverCut export 2026-12-04.mp4", 6.47 MB, 0:08. |
- **F1 completes end to end: 10 clicks, 43 s of machine time (30 s of it the export), no error** (W1: 9 clicks, 18.9 s, then "Export didn't finish"). The saved file is H.264 + Opus 8.07 s, the frame at 1 s has the white "Hello" in the centre, the caption ends at 3 s (so 5 s of the 8 s have none; W1A-9 unchanged) and the loudness is -14.0 LUFS.

## J-P1 / P2 Music under voice with Volume, subtitles, a title, export (touch)
iPhone 13 (390x664 as emulated), 360x640 and 320x568 (no export at 320). Times in ms, iPhone 13 / 360x640 / 320x568. "Taps" counts every touch gesture.
| # | Step | iPhone 13 | 360x640 | 320x568 | Result |
|---|---|---|---|---|---|
| 1 | Tap Media, import clip + 60 s music | 690 + 591 | 694 + 705 | 720 + 633 | Same as W1. |
| 2 | Tap "Trim to the video" | 3010 | 3102 | 3008 | Music 0:20. |
| 3 | Tap the music clip | 557 | 583 | 543 | Tool strip switches to the clip actions; **Volume is the 4th button, fully on the first screen** (x 198 to 266 at every width, 56 px tall, 68 wide). The strip is 770 px wide and scrolls inside itself. |
| 4 | **Tap Volume** | 816 | 832 | 815 | Edit sheet on the Audio tab with the **Volume slider on screen** (y 498 on iPhone 13, above the strip at 593; 482 vs 569 at 360; 412 vs 497 at 320) and Fade in; no explainer card above it. |
| 5 | Drag the slider toward 30 % | 632 -> 37 % | 650 -> 39 % | 650 -> 41 % | Slider range is 0 to 200 %; the aim of 30 % landed 7 to 11 points high (W2A-8). |
| 6 | Tap Volume again | 547 | 576 | 574 | Sheet closes. |
| | **Taps from nothing selected to a moving Volume slider** | **2** (clip, Volume) | **2** | **2** | W1: select, Edit, 1 drag (iPhone 13) and select, Edit, 2 drags (360x640): 3 and 4 gestures. |
| 7 | Tap Media (the clip actions replace the strip: back chevron first), tap Import, pick `cues.srt` | 1045 + 1978 | 1106 + 1994 | similar | Toast "6 subtitles imported from cues.srt." Six purple cue clips on a new top track, cue 1 selected, sheet at peek on its Text tab with Start and End. |
| 8 | Import `bad.srt` | n/a (picked up after) | 933 | 926 | Red card as above. |
| 9 | Close sheet, tap back (a cue is selected, so the strip shows the cue actions), Text, Add text | 581 + 467 + 1961 | 565 + 485 + 1953 | 580 + 475 + 1951 | Title added; the sheet opens on the Text section; focus is on the sheet handle, not the words (W1A-2). |
| 10 | Tap the words, type "Hello שלום" | 838 | 844 | 828 | Works. |
| 11 | Close sheet, Export, Export | 1354 + 83 | 1351 + 84 | n/a | Dialog opens at once. |
| 12 | Wait for the export | **77 s** | **78 s** | | Done sheet: 16 MB, 0:20, H.264 1080x1920 + Opus; the QuickTime sound note is still there (W1: 76 s). **W1A-1 fixed: no media error.** |
| 13 | Tap Save, then scroll to and tap Save .srt | 1571 + 1280 | 1574 + 1298 | | Both download; the `.srt` holds the six cues. |
| | Gestures, start to Save .srt | 20 (incl. 1 scroll) | 20 | 17 to the export dialog | W1 (to the failed export, no Save): 19 and 20. |
- Exported iPhone file: 1080x1920, 20 s; frame at 1 s: white "Hello שלום" in the middle and the cue "Welcome to the show" wrapped on two lines at the bottom; frame at 6.5 s: the Hebrew cue. **-14.0 LUFS, true peak -3.8 dBFS** (the music is quieter, as set).

Touch targets and overflow
- Visible buttons, tabs and inputs in the empty state, imported, the clip strip, Volume sheet, subtitle Text sheet, title, Export dialog (and its Done sheet) are at least 44 px, apart from the audio sliders (24 px tall inside a 44 px row, BP-10 unchanged: 225 x 24 at iPhone 13, 195 x 24 at 360, 155 x 24 at 320). The strip buttons are 56 px tall.
- No horizontal page scroll at 390, 360 and 320 (`scrollWidth` equals the viewport in every state measured: imported, Volume sheet, bad `.srt` card, title, export dialog, Done sheet).
- With the Volume sheet at peek the preview is 68 x 121 px (iPhone 13), 59 x 105 (360x640) and 41 x 72 (320x568) and at 320 the music clip itself is off screen (W2A-5).

## Findings
| ID | P | What | Where | Evidence |
|---|---|---|---|---|
| W2A-1 | P2 | **The sidecar buttons are half-hidden in the Done card.** The card scrolls under its sticky footer: at 1440x900 "Save .srt" and "Save .vtt" are cut in half by the Save button's divider; on a phone (390x664, 360x640) they sit 70 to 100 px under the footer and only appear after a scroll, which nothing hints at. A user finishing the export sees one button, Save, and never learns that subtitles can be saved too. Keyboard users find them (4 Tabs from Save) because focus scrolls them in. | 1440x900, iPhone 13, 360x640 | [desktop](img/w2a-d2-done-sidecar.png), [phone](img/w2a-p1-iphone-sidecar.png), `sidecarBtn` y 609 vs footer top 536 |
| W2A-2 | P2 | The malformed-file message is right in content (file, line, expected, found) but the text hides the difference: `-->` is drawn as an arrow ligature, so "expected 00:00:01,000 → 00:00:02,500, found 00:00:01,000 → 00:00:02,000" shows the same arrow twice and the user cannot see that they typed `->`. On wide screens the toast also vanishes within about 7 s and has no close button, so a 150-character message is gone before it is compared with the file. | 1440x900 (phones show a dismissible card) | [toast](img/w2a-d2-bad-srt.png), [320](img/w2a-p-320-bad-srt.png) |
| W2A-3 | P2 | **A clean video plus a `.srt` cannot be produced.** Per `docs/features/subtitles.md` the cues are drawn into every export and the sidecar holds only the tracks that are drawn (hidden or muted tracks are left out of both). A user who wants soft subtitles for YouTube or a player (the reason the sidecar exists) has no way to export the picture without the burned-in text. The Done card even says "for players that show them on request" under a video whose subtitles are already in the picture. Read from the spec and the card text; the hidden-track case was not run. | all | spec "Behaviour"; Done card text in D2 step 9 |
| W2A-4 | P2 | Importing a subtitle file selects the first cue and opens its Text tab, but focus stays on "Import media": 19 Tabs to the cue's words on desktop, one extra tap plus a keyboard-open tap on a phone. Same cause as W1A-2 (Add text); the 15 Tabs for the title are also unchanged. After the import the phone strip shows the cue actions, so Text and Import are behind the back chevron (W1A-4), once more on the way to the title. | 1440x900 keyboard, phones | D2 steps 3 and 6, P1 steps 7 and 9 |
| W2A-5 | P2 | With the Volume sheet at peek the picture is 68 x 121 px (iPhone 13), 59 x 105 (360x640), 41 x 72 (320x568) and the timeline shows one lane or none; at 320 the clip being mixed is not visible. Setting music under voice means judging by the number alone; the sheet is not a mixing view. Same family as BP-5 and W1A-5, still unfixed, and now more visible because the slider itself is easy to reach. | iPhone 13, 360x640, 320x568 | [iPhone](img/w2a-p1-iphone-volume.png), [320](img/w2a-p-320-volume.png) |
| W2A-6 | P3 | Fade out is under the tool strip on all three phones when Volume opens (the Fade in slider is visible); it takes one drag of the sheet. The slider is 24 px tall (BP-10). | iPhone 13, 360x640, 320x568 | `fadeOutVisible: false`; shots above |
| W2A-7 | P3 | The Volume drag is coarse: the slider covers 0 to 200 %, so 30 % sits at 15 % of a 155 to 225 px track. Aiming at 30 % gave 37, 39 and 41 %. The number field next to it is exact but needs the keyboard. | phones | P1 step 5 |
| W2A-8 | P3 | After the track colour and size were changed, the editor preview still showed the old white, larger text about 0.6 s later; a second look at 2.5 s was right (yellow) and the export was right. Seen once; a short lag after a style change, not a wrong result. | 1440x900 | [restyled](img/w2a-d2-restyled.png) (the preview there is stale) |
| W2A-9 | P3 | The saved `.srt` ends with one extra empty line compared with the imported file (otherwise byte for byte equal). Harmless to players. | all | D2 diff |
| W2A-10 | P3 | In headless Chromium the first Enter on the focused Import button opened no file chooser (twice in a row), Space did; later Enters worked. Probably the harness (user activation), not the app; worth a check in a real browser. | 1440x900 | D2 step 1 and 5 log |

Counts: P0 0, P1 0, P2 5, P3 5. Not re-checked: the hidden-track export (W2A-3), real iOS / Android, audible playback.

## Earlier findings that changed
| Earlier | Status |
|---|---|
| W1A-1 (P0) a project with a title cannot be exported from the UI | **Fixed.** Export from the dialog works with a title and six subtitle cues on desktop and phone; F1 completes. |
| W1A-2 Add text does not focus the words | Same, 15 Tabs; and the same gap for a newly imported `.srt` (W2A-4). |
| W1A-3 colour is a native well only | Same: `text-colour` is `type=color`, no hex field or swatches, and now the whole subtitle track depends on it. |
| W1A-4 Text is behind a back chevron on a phone | Same, and again after an `.srt` import (a cue is selected). |
| W1A-5 the Text sheet shrinks the preview | Same for the subtitle and Volume sheets (W2A-5). |
| W1A-9 a title lasts 3 s | Same (F1: the caption covers 3 of 8 s). Subtitles import with real times, so they do not have the problem. |
| W1A-10 Details Text tab overflow, Position not in the Tab order | Same; the cue's Text tab adds Start, End and a note above the fields, so the style rows start lower. |
| W1A-11 Tab counts to Export | Same (22 Tabs from the page, 6 from the dialog heading to the Export button). |
| W1A-6, W1A-7, W1A-8 (loudness note, chip clipping, meter strip) | Not touched in these journeys (loudness still -14.0 LUFS). |
| BD-1 Mute / Solo painted on the canvas, not keyboard reachable | **Fixed**: real buttons named "Mute A1", "Solo A1", focus ring, Space, Shift+M / Shift+O, 0 axe violations. On a phone the painted switches stay absent; the track menu has Mute and Solo as 44 px rows. |
| BP-1 / BP-3 / BP-4 Volume below the fold, nothing in the clip strip | **Fixed**: Volume in the strip (first screen at 390, 360 and 320), slider on screen on open, 2 taps from nothing selected (was 3 to 4 gestures). Fade out still needs a drag (W2A-6). |
| BM-1 / BM-2 / BD-M1 captions and subtitles missing | **Delivered**: SRT and VTT import, cue editing with Start and End, one track style, Hebrew and Arabic shaping, burn-in, `.srt` / `.vtt` sidecar. Styles presets and auto captions are later waves. |
| BP-5 the sheet covers the timeline, BP-7 strip clipped at 320, BP-10 24 px sliders | Same (BP-7: the strip now holds 11 clip actions and is 770 px wide; Volume is within the first 266 px). |
