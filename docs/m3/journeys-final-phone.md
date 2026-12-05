# M3 final audit: sound and words on phones and tablets

Run header
- Date: 2026-12-05 09:14 to about 10:00 IST. Commit `429fa9a` (branch `audit-final`, the built `apps/web/dist`, served with `vite preview` on :4181, stopped afterwards). Baseline: `journeys-phone.md` (commit `2d5e9b3`) and `journeys-w2.md` (wave 2, `b3a46f0`).
- Method: r16 (`docs/m2/ux-r16-brief.md`). Same journeys as the baseline: P1 vertical social edit with music under voice, P2 title and captions on a phone, P3 voice-over on a phone, T1 tablet music-under-voice. Devices: iPhone 13 and Pixel 5 (Playwright descriptors), 360x640 and 320x568 with touch (360x640 also at 4x CPU through CDP `Emulation.setCPUThrottlingRate`), tablets 1024x768 and 768x1024. All phone steps are real touch input (`tap`, `touchscreen.tap`, CDP touch drags). Native `<select>` choices (sound preset, text effect) are set with `selectOption`, which is not a touch. Findings P0 (blocks the task or loses data), P1 (a CapCut-level user gives up or is confused), P2 (noticeable), P3 (polish).
- Container caveats: no GPU, software decode and encode, 4 vCPU, desktop Chromium (no Safari, no real iOS or Android pickers or audio output). Exports were measured from the file with ffmpeg `ebur128`. File System Access pickers were removed, so Save uses the download path. Voice-over used Chromium's fake microphone (a tone). **Auto captions: the production model download is blocked by CSP in this build, so the speech model (whisper-tiny, SHA-256 checked against the registry) was served through the test hook exactly as `tests/smoke/captions.spec.ts` does (`page.route("**/__e2e-models/**")` plus `__overcutCaptions.useModelsAt`). The real download path was not exercised.** Share sheet and "Copy" on the Done card, sound-only export and GIF export were not driven (no share sheet in headless; the Done card shows Save only).
- Media: `vertical.mp4` 1080x1920 30 fps 20 s with a synthetic speech-like voice, `music.mp3` (60 s here, 45 s in the baseline; so the overshoot is 40 s, not 25 s), `speech.mp4` 1080x1920 20 s with the JFK clip (11 s of real speech, then silence) for captions. Scripts, raw files, exports: `/tmp/claude-0/s/469333312084/scratchpad/audit-final-p/`.
- Result in one line: no P0; one P1 new (auto-caption default overflows a 9:16 picture and the last line is cut off, preview and export) and one P1 carried (Opus-in-MP4); the music-under-voice job is now 18 gestures with noise reduction, a preset, ducking and a -14.0 LUFS export, and every M3 sound and text tool is reachable by touch with no horizontal scroll at 320.

## J-P1 Vertical clip + music, music under the voice, fade out, noise reduction, preset, ducking, export
Times in ms, iPhone 13 / Pixel 5 / 360x640 / 360x640 at 4x CPU. Baseline (iPhone 13 / 360x640 / 4x) in brackets where the step existed.
| # | Step | iPhone 13 | Pixel 5 | 360x640 | 360 4x | Result |
|---|---|---|---|---|---|---|
| 1 | Tap Media | 121 | 138 | 124 | 238 | sheet opens (650 / 749 / 974) |
| 2 | Import clip + music (2 files) | 118 | 83 | 122 | 54 | canvas set to 9:16 (toast); music lands on A2 (536 / 831 / 2971) |
| 3 | "The sound runs 40 s past the video: Trim to the video" appears, tap it | 5623 + 492 | 5416 + 481 | 5466 + 495 | 5797 + 747 | "Music trimmed to 0:20, Undo" (note appears after about 5.5 s, while the proxy copy starts) |
| 4 | Tap the music clip on A2 | 53 | 18 | 35 | 240 | strip shows Volume (606 / 669 / 925) |
| 5 | Tap **Volume** in the strip | 627 | 587 | 594 | 849 | sheet at peek with the Volume slider on screen (baseline: Edit, then a sheet drag: 1094 + 1043) |
| 6 | Drag Volume to 30% | 629 | 620 | 627 | 799 | 30 / 30 / 30 / 30 % (33 / 34 / 34) |
| 7 | Reach **Fade out** | 1 sheet drag (795) | 0 (on screen) | 1 drag (793) | 1 drag (944) | baseline: 0 / 1 / 2 drags |
| 8 | Drag Fade out to 3 s | 631 | 607 | 639 | 861 | 3.0 / 3.0 / 2.9 / 2.9 s |
| 9 | Close sheet | 524 | 440 | 457 | 686 | |
| 10 | M3: tap voice clip, Volume, reach **Reduce noise** | 2 gestures (813 + 935) | 1 (788) | 2 | 2 | toggle on, Strength 50% appears |
| 11 | M3: choose preset "Voice clarity" | 423 | 411 | 414 | 443 | Amount 100% appears |
| 12 | M3: Tools, Audio (mixer), tap **Duck under voice** on A2 | 1255 + 1265 | 1194 + 1184 | 1235 + 1197 | 1367 + 1260 | strips A1, A2, Master "Limiter -1 dBTP"; duck on, a -6 / -12 / -18 / -24 dB choice (default -12) |
| 13 | Export, Advanced (loudness shown), Export | 620 + 610 + 87 | 564 + 598 + 59 | 566 + 594 + 68 | 660 + 639 + 90 | defaults: Original 1080x1920, 30 fps, MP4, **Normalize loudness -14 LUFS Web** |
| 14 | Export runs | **57 s** (baseline 82) | 54 s | 52 s | 59 s | "Your video is ready" |
| | Total wall-clock (no Save) | 76 s | 70 s | 70 s | 81 s | baseline 87 / 89 / 102 s |
| | Taps + drags | 18 taps + 5 drags | 18 + 3 | 18 + 5 | 18 + 5 | baseline 12 to 14 gestures for the volume and fade job alone; here the volume and fade job is 6 (iPhone), 5 (Pixel) |

320x568 (no export, as in the baseline): the same steps work, 14 taps and 5 drags, no failure, slider 155 px wide.
Checks on the files (ffmpeg): all four exports are 1080x1920, 20.0 s, H.264 + **Opus**, **-14.0 LUFS integrated, true peak -3.3 dBFS** (the loudness target works; in the baseline nothing aimed at a level). The fade shows: the last 0.5 s is about 1.5 dB under the 8 to 12 s section.
Touch targets: every visible button, tab, chip and menu row touched is at least 44x44 in the Media sheet, strip, Volume sheet (rows are 44 high), noise/preset view, Audio mixer (M, S, level field, duck, preset select), Export dialog and Done card. The only exceptions are the slider inputs (24 px tall in a 44 px row in the Volume sheet, 20 px in the mixer, same as BP-10). No horizontal scroll (`scrollWidth` equals the width) at 320, 360, 390, 393 in the Volume sheet, noise view, mixer and Export.
Picture and sheets: at peek the picture is 93x165 (iPhone 13), 82x147 (360), 45x80 (320); at "full" detent (where Fade out, Reduce noise and Preset live) it is **33x59 on iPhone and 360, 32x56 at 320** and the timeline is 89 px (`img/final-p-02-sheet-full-stamp.png`). Images: `final-p-01-imported-volume.png`, `final-p-03-noise-preset.png`, `final-p-04-mixer-duck.png`, `final-p-09-export-done.png`.

## J-P2 Title, template, shape, auto captions, karaoke, chapter, help, full screen, export with burned-in captions
iPhone 13 (times in ms; Pixel 5 / 360 at 4x CPU within 10 to 30%, 320 the same). Baseline: not possible (BM-1 to BM-4).
| # | Step | Time | Result |
|---|---|---|---|
| 1 | Media, import `speech.mp4` | 1950 | clip, canvas 9:16 |
| 2 | Tap Text | 630 | sheet at peek: Add text, Plain / Outline / Box, 8 templates, shapes, saved styles; picture 93x165 |
| 3 | Tap Add text | 706 | title at the playhead, words field focused and selected, "Your text" in the picture |
| 4 | Tap field, type the title | 987 | live in the picture |
| 5 | Reach animation "In" effect | 3441, **4 gestures** (3 Pixel, 5 at 320) | |
| 6 | In: Pop | 515 | native select |
| 7 | Text, template "Lower third" | 3516, **3 gestures** to reach the list (0 on Pixel) | "Alex Rivera" lower third; picture shrinks to 41x72 once 3 text lanes exist |
| 8 | Text, Shapes, Rectangle | 4104, 3 gestures | shape on a new lane |
| 9 | Tap Captions | 603 | "Make captions from speech", nothing uploaded |
| 10 | Tap Auto captions | **5.8 s** (6.8 s at 4x CPU, 7.6 s Pixel) for 20 s of audio | 3 cues, correct transcript, one track; Details opens on the first cue |
| 11 | Caption style Karaoke | 2544 (2 gestures to reach, 3 at 320) | spoken word turns yellow in the preview and in the export |
| 12 | More, Add marker, More, Edit marker | 1033 + 1023 | popover: Name, Colour, Chapter, Move to playhead, Delete; Chapter is below the fold of the popover (FP-5) |
| 13 | Menu, Help, search "caption" | 1583 + 690 | 3 topics, one-hand readable; Keyboard tab present |
| 14 | Full-screen preview | 953 | picture fills the screen with safe-area controls; Esc leaves it |
| 15 | Export (Burn in subtitles is offered), Export | 56 s | -14.0 LUFS, 1080x1920; title, lower third, shape and karaoke are in the frames |
| | Total (with export) | 123 s, 32 taps, 12 drags | |

Frames of the export (`final-p-07-export-frames-caption-cut.png`): the first cue, "And so my fellow Americans ask not what your country can do", wraps to five lines at the default caption size on the 9:16 picture and **the fifth line ("country can do") is cut off at the bottom edge** in the preview, the full-screen view and the exported file (FP-1). The later cues (two to three lines) fit.
Overflow 320: none. Targets: every visible control at least 44 px except the Help search field (42 px high).
Images: `final-p-05-text-template-shape.png`, `final-p-06-karaoke-fullscreen.png`, `final-p-08-marker-popover.png`, `final-p-12-help-captions.png`.

## J-P3 Voice-over (baseline: missing)
| # | Step | iPhone 13 | Pixel 5 | 360 4x | 320 | Result |
|---|---|---|---|---|---|---|
| 1 | Media, import clip | 2064 | 1820 | 2329 | 1904 | |
| 2 | Tap **Voice-over** (strip) | 654 | 592 | 790 | 590 | sheet: Record, "While recording the video's sound is Muted / Quieter" |
| 3 | Tap Record | 3464 | 3392 | 3498 | 3397 | 3-2-1 countdown, then "Recording 0:00", the video plays, level bar and a large Stop button |
| 4 | Tap Stop | 1596 | 1596 | 1759 | 1555 | "Voice-over 1 (0:04) is on the timeline. Undo removes it"; new audio lane at the playhead (0.00 + 4.05 s) |
| 5 | Close, Undo | 1101 | 1199 | 1445 | 1069 | take removed in one step |
| | Taps | 6 | 6 | 6 | 6 | 3 to record and keep (Voice-over, Record, Stop) |

Fine: no horizontal scroll at 320 to 393; the picture stays visible and playing during the take (93x165, 49x87 at 320). Options "Muted / Quieter" are labels 44 px high (the radio is 20 px). Not tested: a real microphone, permission denial, a headset.

## J-T1 Tablet music-under-voice (touch)
| # | Step | 1024x768 | 768x1024 | Result |
|---|---|---|---|---|
| 1 | Import 2 files | 3957 | 4053 | "Trim to the video" note |
| 2 | Tap the note | 661 | 593 | trimmed |
| 3 | Tap music clip, tap Edit (rail) | 756 + 880 | 751 + 890 | Details docked in the Media column; Audio tab selected |
| 4 | Drag Volume to 30% | 629 | 614 | 30% (sliders are 44 px high here) |
| 5 | Fade out: **1 panel scroll**, drag to 3 s | 1466 | 1466 | 3.0 s; the row starts at y 486 under the panel bottom (461 / 456) |
| 6 | Voice clip, Reduce noise (1 scroll), preset, rail Audio, Duck under voice | 618 + 1752 + 445 + 849 + 667 | similar | all work |
| | Gestures | 9 taps + 4 drags | 9 + 4 | baseline 6 to 7 for volume and fade only; here it includes noise, preset and duck |

No horizontal overflow, targets at least 44 px except the mixer level sliders (20 px) and the media tile "..." and "+" that still sit on the thumbnail (BP-11). A touch that misses a slider and lands on the timeline toolbar moves the playhead (happened once when the Fade out row was cut off). Image: `final-p-11-tablet-fade.png`.

## Findings
| ID | P | What | Where | Evidence |
|---|---|---|---|---|
| FP-1 | P1 | **Auto captions overflow a 9:16 picture.** A normal 60-character cue (the first sentence of the JFK clip) wraps to five lines at the default caption size and style and the last line is cut off at the bottom of the picture, in the preview, in full screen and in the burned-in export. Repro: iPhone 13, import a vertical clip with speech, Captions, Auto captions, scrub to the first cue (or export with Burn in subtitles). Karaoke has the same size. A user must find Size (cue Details) and shrink it before export; nothing warns. Control: Captions tool, cue style Size / default caption style (`caption-style-*`, `text-size`). | all phones, portrait projects | `final-p-06-karaoke-fullscreen.png`, `final-p-07-export-frames-caption-cut.png` |
| FP-2 | P1 (carried BP-2) | Export is still H.264 + **Opus in MP4**; the Done card says "Some older apps (e.g. QuickTime) may play it without sound". The sentence is now fully visible at 360x640 (fixed), but a vertical social edit meant for iOS apps can still end up silent. Not verifiable here (no WebKit). Control: Export dialog, Advanced, Format MP4. | all phones | `final-p-09-export-done.png` |
| FP-3 | P2 | The sheet's "full" detent, where Fade out, Reduce noise and Sound preset live, shrinks the picture to 33x59 (iPhone, 360) or 32x56 (320) and the timeline to 89 px, so the clip being mixed is hardly visible and you cannot judge the level (BP-5 / W2A-5 not fixed). With three or more text lanes the picture is 41x72 even at peek (iPhone 13). | iPhone 13, 360, 320 | `final-p-02-sheet-full-stamp.png`, `final-p-05-text-template-shape.png` |
| FP-4 | P2 | Fade out is under the strip at peek on iPhone 13, 360x640, 320x568 (1 sheet drag; Pixel 5 shows it). Reduce noise and Sound preset need 2 gestures (1 on Pixel); the text animation row 4 to 5, templates and shapes 3 gestures. Volume itself is 2 taps. | phones | step tables above |
| FP-5 | P2 | The marker popover is a 215 to 235 px scroll area that also covers the tool strip: **Chapter** (the toggle chapters depend on), Move to playhead and Delete sit below its fold (y 686 on a 664 px screen), the colour swatches are cut in half. A tap scrolls it into view, nothing hints at it. | iPhone 13, Pixel 5, 360, 320 | `final-p-08-marker-popover.png` |
| FP-6 | P2 | On the Done card the "Chapters in the video" block (.vtt, .txt, Copy) sits at y 610 behind the sticky footer (Save at 536, Export again at 600) and appears only after a scroll that nothing suggests (W2A-1 again; the subtitle buttons "Save .srt / .vtt" are now fully visible above the footer). | iPhone 13 (390x664) | `final-p-09-export-done.png` |
| FP-7 | P2 | Tablets: the Fade out row (and Reduce noise) is cut by the bottom of the docked Details panel (486 against 461 and 456) and needs a panel scroll; the portrait panel leaves most of the 1024 px height unused (BP-4 unchanged). | 1024x768, 768x1024 | `final-p-11-tablet-fade.png` |
| FP-8 | P3 | "Canvas set to 9:16" and "Music trimmed" notes stay about 6 to 10 s over the timeline toolbar (Undo / Redo) and the first lanes; at 320 the second one also covers the back arrow. | phones | `final-p-10-voiceover-320.png`, `final-p-01-imported-volume.png` |
| FP-9 | P3 | Audio sliders are still 24 px high (20 px in the mixer and on tablets' mixer); the number field is the precise path (BP-10). | phones, tablets | probe |
| FP-10 | P3 | Voice-over shows "Space or Esc also stops." to touch users; the Record button is cut by 2 px by the strip at 320. | phones | `final-p-10-voiceover-320.png` |
| FP-11 | P3 | Text and caption lanes carry the video "V" badge (T1, T2, T3, a tiny icon for captions); at 320 the project title truncates to "Untitled...". | phones | `final-p-05-text-template-shape.png` |
| FP-12 | P3 | Help search field is 42 px high (the only sub-44 field outside sliders). | phones | probe |

## Against the baseline
- Fixed since the baseline: Volume is in the strip (2 taps, slider on screen; BP-1, BP-3), the explainer card is gone, export loudness is aimed (-14.0 LUFS on all four exports, was an accident), "Trim to the video" and the export gap warning still work, the QuickTime warning is readable at 360, and text, templates, shapes, captions with karaoke, voice-over (3 taps), mixer, ducking, noise reduction, presets, chapters, help and full screen all exist and work by touch with no horizontal scroll at 320. Export is faster in this run (52 to 59 s against 82 to 91 s for the same clip).
- Still open or new: sheets still crush the picture at full detent and with several lanes (FP-3), Fade out needs a drag on three of four phones (FP-4), Opus-in-MP4 (FP-2), the default caption size breaks long cues on a portrait picture (FP-1, new), and two things hide behind popover and footer edges (FP-5, FP-6).

## Counts
P0: 0. P1: 2 (FP-1, FP-2 carried). P2: 5 (FP-3 to FP-7). P3: 5 (FP-8 to FP-12).
