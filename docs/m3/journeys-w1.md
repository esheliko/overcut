# M3 wave 1 audit: titles and loudness, re-run of the baseline journeys

Run header
- Date: 2026-12-04 (21:56 IST at write time). Commit: `242b8d6` (the built `apps/web/dist`, served with `vite preview` on :4175). Baseline: `journeys-desktop.md` and `journeys-phone.md` (commit `2d5e9b3`).
- Method: r16 (`docs/m2/ux-r16-brief.md`): persona journeys, each step timed and screenshotted (deviceScaleFactor 1), findings rated P0 (blocks the task or loses data), P1 (a CapCut user gives up or is confused), P2 (noticeable), P3 (polish). Touch journeys use Playwright touch input (`tap`, CDP touch drags).
- Container caveat: no GPU, software video decode and encode, 4 vCPU, headless Chromium (no Safari, no real iOS or Android). Export times are pessimistic; UI step times are representative. Audible playback cannot be judged; loudness is measured from the exported file with `ffmpeg ebur128=peak=true`. The File System Access pickers were switched off (headless has no picker UI), so import and Save use the `<input>` and download paths. Scripts, media and raw shots: `/tmp/claude-0/s/538145885276/scratchpad/audit-w1/`.
- Media: the baseline files, reused so the numbers compare: `clip1.mp4` 1920x1080 30 fps 20 s with a synthesised voice (about -17.6 LUFS), `music.mp3` 60 s (-13 LUFS), `vertical.mp4` 1080x1920 20 s with a speech-like buzz. Machine times exclude think time; Playwright adds about 0.5 s of fixed waits on some steps.
- One thing the script had to work around: **titles cannot be exported from the UI at all (W1A-1)**. The exported frame in D2 was therefore made with the engine's export call from the page (the way `tests/smoke/text.spec.ts` does), on a project styled exactly as in the UI.

## J-D1 Talking head + music, normalize on export (1440x900)
| # | Step | Time (baseline) | Result |
|---|---|---|---|
| 1 | Open app to engine ready | 2.0 s incl. 1.5 s settle (0.4 s) | Same empty editor; the Text tool is now on the left rail below Media. |
| 2 | Import clip + MP3 in one pick | 0.8 s to 2 clips (1.3 s for 3 files) | Same: V1 + A1, music on A2, 60 s long. |
| 3 | Toast "Trim to the video" | 0.6 s (1.0 s) | Music cut to 0:20. |
| 4 | Click music clip, volume 25 %, fade in 2 s, fade out 3 s | 0.5 s (about 2 s) | Same Details > Audio panel (Mute, Volume, Fades, resets). Still no gain or ducking. |
| 5 | Play, read the meters | 5 s of playback | New. A strip under the preview shows a bar and "S -13.3 · I -13.3 LUFS" ([meters](img/w1-d1-meters.png)). Ten samples at 0.7 s: peak -6 to -16 dBFS, short-term -15.0 then -13.0 to -14.9 LUFS, integrated settles at -13.9 LUFS after 7 s. Cost 266-626 us per frame. The numbers agree with the file below. |
| 6 | Look for normalize | 0.1 s to open Export, one click on "Advanced" | New. Export > Advanced > "Normalize loudness": -14 LUFS Web (selected by default), -16 Podcast, -23 TV, Off; every chip is 44 px tall ([dialog](img/w1-d1-export-loudness.png)). |
| 7 | Export (Original, MP4, normalize left on) | 79 s for 20 s, 3.9x real time (169.7 s for 40 s, 4.2x) | Progress, "Your video is ready", 15.9 MB, Save. The ready sheet says nothing about the loudness it applied. Output H.264 1920x1080 + **Opus**. |
| 8 | Measure | `ffmpeg -af ebur128=peak=true` | **Integrated -14.0 LUFS**, LRA 1.6 LU, **true peak -3.5 dBFS** (baseline: -13.9 LUFS, -2.6 dBFS by accident of the inputs). The target is now reached by design and the peak is under -1 dBTP. |

## J-D2 Title "Hello שלום", styled, moved, exported (1440x900, keyboard only)
Focus and keys driven by Tab / Shift+Tab / Enter / typing; only the file chooser (headless) and the colour value were set by script.
| # | Step | Time | Result |
|---|---|---|---|
| 1 | Tab to Import, Enter, choose clip | 10 Tabs (8 at baseline), 2.2 s | Clip on the timeline; focus lands on "Collapse Media" (same as BD-2). |
| 2 | Tab to the Text rail button, Enter, Tab x2 to "Add text", Enter | 0 + 2 Tabs, 1.8 s | A 3 s title "Your text" at the playhead on a new T1 track, selected, Details opens on its Text tab. Focus stays on "Add text". |
| 3 | Reach the words field | **15 Tabs** (via the preview handles and transport) | Nothing moves focus to the words; a keyboard user has to find them. |
| 4 | Type "Hello " + "שלום" | 1.2 s | Preview and the clip label on the timeline show "Hello שלום", Hebrew in correct visual order. |
| 5 | Size 14 %: Tab x4, type | 0.2 s | Works. |
| 6 | Colour | n/a | A native colour well, no hex field and no swatches. Space on it changed nothing in headless Chromium (the OS picker is not drivable here); the value was set by script (#ffd400). W1A-3. |
| 7 | Outline: Tab x7, Enter, Tab x4 to width, type 12, outline colour black (script) | 1.0 s | Black outline plus soft shadow, readable on the colour bars. |
| 8 | Move: Shift+Tab x18 to the Details tabs (roving tabindex), Right, Enter, Tab x6 to Position Y, type 30, Enter | 1.6 s | Title moves down 30 %, no jump ([styled](img/w1-d2-title-styled.png)). |
| 9 | Export: Tab x37 from the page to Export, Enter, Tab x6 to Export, Enter | 0.2 s | **"Export didn't finish: One of your clips can't be read right now. Reconnect it in the Media panel, then try again."** (`media_unavailable`) ([failed](img/w1-p0-export-failed.png)). W1A-1. |
| 10 | Same project through the engine export call | 75 s, 1080p WebM, 20 s | The exported frame at 1 s has the title: yellow "Hello שלום" with the black outline, lower third, Hebrew shaped and ordered as in the preview ([frame](img/w1-d2-exported-frame.png)). The title ends at 3 s, as set. |

## J-F1 First-time user, 1280x800, no stored data: "shorter, add music, caption saying Hello, save the video"
| # | Step | Clicks (running) | Machine time | Result |
|---|---|---|---|---|
| 1 | First screen | 0 | 2.1 s | Empty editor, Import tile. |
| 2 | Import clip | 1 | 3.8 s | On the timeline. |
| 3 | Drag the clip end from 20 s to 8 s | 2 | 5.0 s | Picture and sound trimmed together. |
| 4 | Import music | 3 | 8.1 s | Toast "The sound runs 52 s past the video / Trim to the video". |
| 5 | Trim to the video | 4 | 9.0 s | Music cut to 8 s. |
| 6 | Text rail button, Add text | 5, 6 | 10.8 s (title on the timeline 1.7 s after the click) | Found in two clicks, no hunting (baseline: 3 wasted clicks, then impossible) ([title added](img/w1-f1-title-added.png)). |
| 7 | Click the words field, type "Hello" | 7 | 11.6 s | Needed the extra click: Add text does not focus the words. The title is 3 s on an 8 s video; covering the video needs another drag (not done). |
| 8 | Export, Export | 8, 9 | 12.7 s, error at 18.9 s | **Fails with the media error above.** Save never appears. |
| | Total | 9 clicks to the failure (would be 10 with Save, the baseline's 10 without a caption) | 18.9 s | The caption step now takes 3 clicks and 2.6 s; the task still cannot be finished. |

## J-P1 / P2 Vertical edit with music under voice, then a title (touch)
iPhone 13 (390x664 as emulated) and 360x640. Times in ms (iPhone 13 / 360x640); baseline in brackets.
| # | Step | iPhone 13 | 360x640 | Result |
|---|---|---|---|---|
| 1 | Tap Media, import clip + 60 s music | 686 + 635 | 681 + 628 | Same (baseline 650 + 536 / 749 + 831). Clip V1/A1, music A2, 9:16 canvas. |
| 2 | Toast "Trim to the video" | 3001 incl. wait | 3041 | Music trimmed to 0:20. |
| 3 | Select music, tap Edit | 541 + 1007 | 560 + 1023 | Edit sheet at peek, as before. |
| 4 | Reach Volume | 906 (1 drag) | 908 (1 drag) | Same as baseline (BP-1). |
| 5 | Volume to about 30 % | 635 -> 33 % | 638 -> 34 % | Same. |
| 6 | Reach and drag Fade out | 6 + 643 -> 2.7 s | 947 (1 more drag) + 643 -> 2.6 s | Same; 360x640 needs one more drag. |
| 7 | Close sheet, Export, Export (Original 1080x1920, MP4, normalize on by default) | 566 + 791 + 80 | 571 + 768 + 90 | Same dialog. |
| 8 | Wait for export | 76 s (82 s) | 76 s (84 s) | Done sheet "Your video is ready", 16 MB, 20 s, H.264 + Opus; the QuickTime sound warning is still there. Measured on the iPhone file: **-14.0 LUFS, true peak -4.0 dBFS**, LRA 0.4 LU. |
| 9 | Tap Save | 1570 | 1574 | Download works. |
| 10 | Text: the clip is still selected, so the bottom strip shows Split, Delete, Speed, Edit, Crop, Duplicate, Replace, Extend, Keyframe; tap the back chevron | 570 | 564 | One extra tap before "Text" is reachable ([strip](img/w1-p1-iphone-strip-selected.png)). W1A-4. |
| 11 | Tap Text, tap Add text | 820 + 1283 | 826 + 1305 | Title at the playhead, sheet at peek with the words field. |
| 12 | Tap the words, type "Hello שלום", tap size, type 14 | 978 + 719 | 978 + 750 | Works; the preview shows "Hello" over "שלום" ([360 sheet](img/w1-p2-360-text-sheet.png)). |
| 13 | Close sheet, Export, Export | 8.4 s incl. 7 s wait | 8.4 s | **Same media error as on desktop.** W1A-1. |
| | Gestures to the failed title export | 19 (1 more for 360x640: 20) | 20 | 12-14 for the audio edit and export, 6 for the title. |

Touch targets and overflow
- Every visible button, tab and input in the empty state, imported, Edit sheet, Export dialog (the loudness chips included), Text panel and the title's Text section is at least 44 x 44 at iPhone 13, 360x640 and 320x568. The text controls measured at 320: fonts 90x44, size, spacing, line and wrap fields 64x44, colour well 44x44, alignment, Outline, Shadow, Box 90x44, words 286x90.
- Audio sliders are still 24 px high elements inside a 44 px row (BP-10 unchanged).
- No horizontal page scroll at 320 (`scrollWidth` 320) empty, imported, Text panel and with a title; 360 and 390 too. The tool strip scrolls inside itself: at 320 it is 434 px wide and "Edit" is clipped (BP-7 unchanged); Text is the second item, fully visible ([320 strip](img/w1-p-320-strip.png)).

## Findings
| ID | P | What | Where | Evidence |
|---|---|---|---|---|
| W1A-1 | P0 | **Any project that holds a title cannot be exported from the UI.** The dialog fails at once with "One of your clips can't be read right now. Reconnect it in the Media panel" (`media_unavailable`, "A clip's file is not available."). Cause: `ExportDialog.tsx` `sources()` (and `sourcesOf`) asks the file store for every `clip.media` id on every track, including the text clips' null id (`MediaId::NONE`), finds no file and throws. The smoke test (`text.spec.ts`) calls the engine directly with only the video source, so it does not cover the dialog. The message points the user to a Media panel with nothing to reconnect. | 1440x900, 1280x800, iPhone 13, 360x640 (all) | [failed](img/w1-p0-export-failed.png), D2 step 9, F1 step 8, P2 step 13 |
| W1A-2 | P2 | Add text leaves focus on the "Add text" button and the words field is not focused: 15 Tabs to reach it on desktop, one extra tap on a phone (the keyboard does not open by itself). CapCut selects the placeholder text and opens the keyboard. | 1440x900 keyboard, phones | D2 step 3, F1 step 7, P2 step 12 |
| W1A-3 | P2 | Colour is a native colour well only: no hex field, no swatches, nothing to set an exact colour by keyboard (and the OS picker could not be driven here to confirm what the keyboard does). A caption's most common choice (white, yellow, black) costs a full picker round trip. | 1440x900 | D2 step 6 |
| W1A-4 | P2 | On a phone, with any clip or title selected the bottom strip is replaced by the clip actions; Text sits behind a back chevron (+1 tap, and nothing hints at it). After an export the music clip is still selected, so a second feature starts with that detour. | iPhone 13, 360x640, 320x568 | [strip](img/w1-p1-iphone-strip-selected.png) |
| W1A-5 | P2 | The Text sheet at peek shrinks the preview to about 50 px wide at 360x640 and leaves one timeline lane (T1): you cannot judge the title's size, colour or placement while editing it. Same cause as BP-5 for audio; the title makes it worse because the thing being edited is on the picture. | 360x640, 320x568 | [360 sheet](img/w1-p2-360-text-sheet.png) |
| W1A-6 | P3 | The ready sheet does not say that loudness was normalized (target, result). The feature is on by default but lives in Advanced, so a user never learns it ran or what it did; the QuickTime / Opus warning is still the only audio note. | 1440x900, phones | D1 step 7 |
| W1A-7 | P3 | Export > Advanced: the chip "WebM · smallest file, slower to make" is wider than its row and clipped at the right edge. | 1440x900 | [dialog](img/w1-d1-export-loudness.png) |
| W1A-8 | P3 | The meter strip is a 4 px bar with 11 px labels ("S -13.3 · I -13.3 LUFS") squeezed under the picture; the peak value jumps by 10 dB between samples and shows whole numbers only. It reads as decoration, not as a mixing tool. | 1440x900, phones | [meters](img/w1-d1-meters.png) |
| W1A-9 | P3 | A title lasts 3 s; a caption over a whole clip needs a trim drag on its edge (not on the Text panel, no "to end of clip" action). | 1280x800 | F1 step 7 |
| W1A-10 | P3 | The Details Text tab runs past the panel at 1440x900 (Line spacing is cut at the bottom; Outline, Shadow and Box add rows below the fold), and the Position tab is not in the Tab order (roving tabindex), so moving a title by keyboard takes 18 Shift+Tabs and an arrow key. | 1440x900 | [styled](img/w1-d2-title-styled.png), D2 step 8 |
| W1A-11 | P3 | Keyboard reach to the Export button: 37 Tabs from the page (baseline 5 from the canvas, not comparable); focus on open is still the dialog heading, now 6 Tabs to the Export button (baseline 8). | 1440x900 | D2 step 9 |

Counts: P0 1, P1 0, P2 4, P3 6. Loudness: -14.0 LUFS / -3.5 dBFS true peak (desktop), -14.0 LUFS / -4.0 dBFS (iPhone file).

## Baseline findings that changed
| Baseline | Status |
|---|---|
| BD-5 export has no audio controls or loudness feedback | **Fixed**: Export > Advanced > Normalize loudness (-14 / -16 / -23 / Off); the file lands at -14.0 LUFS, true peak under -1 dBTP. The remaining gap is feedback after the export (W1A-6). |
| BM-6 / BM-9 / BM-10 (loudness normalize, level meters, readout) | **Delivered** (normalize, master limiter, meters with short-term and integrated LUFS). Meter design is thin (W1A-8). Per-track gain, ducking, noise reduction (BM-5, BM-7, BM-8) are still missing, as planned. |
| BD-4 music joins at 100 % with no hint, no dB readout | **Improved**: the live S / I LUFS readout exists. Still joins at 100 % with no hint. |
| BD-M1 / BM-1 / BM-2 text and title missing, F1 step 6 impossible | **Delivered for titles** (Text tool, two clicks, Hebrew works). Captions, SRT, styles are still planned. The F1 task still cannot be finished because of W1A-1. |
| BD-1 Mute / Solo painted on the canvas | Same (still canvas-drawn, M and S on each audio track). |
| BD-2 30 Tabs to the timeline, focus falls to "Collapse Media" | Same (focus lands on "Collapse Media" after import; Tab to Import 10 vs 8). |
| BD-3 / BP-2 Opus in MP4, QuickTime warning | Same (H.264 + Opus; the sheet warns). |
| BD-6 Details > Audio overflows at 1440x900 | Same (heading under the tabs, fade hint cut off). |
| BD-7 export dialog focus on the heading | Same, slightly better (6 Tabs to Export, was 8). |
| BD-10 / BP-9 software export speed | Same (3.9x real time desktop; phone 76 s for 20 s, baseline 82-91 s). |
| BP-1 Edit sheet at peek, Volume below the fold | Same (1 drag on iPhone 13, 1 + 1 at 360x640). |
| BP-3 no Volume / Fade in the clip strip | Same (strip unchanged). |
| BP-5 sheet covers the timeline | Same; reproduced for the Text sheet (W1A-5). |
| BP-7 tool strip clipped at 320 | Same (434 px wide, "Edit" clipped; Text visible). |
| BP-10 audio sliders 24 px elements | Same (24 px element in a 44 px row). |
| BD-8, BD-9, BP-4, BP-6, BP-8, BP-11 | Not re-run (journeys did not touch them). |
