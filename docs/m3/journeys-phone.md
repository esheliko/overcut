# M3 baseline: sound and words journeys, phones and tablets

**Run header.** 2026-12-04 (IST), repo commit `2d5e9b3`, the prebuilt `apps/web/dist` served with `vite preview` (port 4174). Method: r16 (`docs/m2/ux-r16-brief.md`): persona journeys, each step timed and screenshotted, findings rated P0 (blocks the task or loses data), P1 (a CapCut user would give up or be confused), P2 (noticeable), P3 (polish). Playwright Chromium with real touch input (`tap`, CDP touch drags).
**Caveats.** Emulated devices (iPhone 13, Pixel 5 presets; 360x640, 320x568, 1024x768, 768x1024 custom), no GPU, software video encode, desktop Chromium engine (no Safari/WebKit, no real iOS or Android file picker). Times are wall-clock including Playwright waits (about 3 s of fixed waits per run). The "4x" pass uses CDP `Emulation.setCPUThrottlingRate(4)`. Media made with ffmpeg: `vertical.mp4` 1080x1920 30 fps 20 s with a synthetic speech-like voice (no `flite`/`espeak` installed: harmonic buzz with 3.5 Hz syllable pulses and a slow level swell), `landscape.mp4` 1080p30 10 s, `music.mp3` 45 s. Gestures count taps and drags; the native file picker's own taps are not counted (the two files are fed to the page's file input).

## J-P1 Vertical social edit: import clip + music, lower the music under the voice, fade it out, export
Steps are the same on every device; sheet drags appear only where the control was below the fold. Times in ms (iPhone 13 / 360x640 / 360x640 at 4x CPU).

| # | Step | iPhone 13 | 360x640 | 360x640 4x | Result |
|---|---|---|---|---|---|
| 0 | Open app until engine ready | 556 | 535 | 1297 | ok |
| 1 | Tap Media (bottom bar) | 650 | 749 | 974 | sheet opens |
| 2 | Import vertical clip + music (2 files) | 536 | 831 | 2971 | clip lands V1 + A1, music on A2; canvas set to 9:16 by the first clip (toast); waveform and thumbnails need about 2.5 s more |
| 3 | Tap toast "Trim to the video" (music 45 s is 25 s past the picture) | 3242* | 2616* | 1498 | music trimmed to 0:20 (good: the app notices). *includes waiting for the toast |
| 4 | Tap the music clip on A2 | 606 | 669 | 925 | selected, clip strip appears (Split, Delete, Speed, Edit, Crop, Duplicate, Replace, Extend, Keyframe) |
| 5 | Tap Edit | 1094 | 1034 | 1427 | sheet at "peek": tabs Audio/Speed + an "Audio clip" explainer; Volume is not visible at 360x640 (slider at y=674 on a 640 screen), BP-1 |
| 6 | Drag sheet handle up (to reach Volume) | 1043 (1 drag) | 1060 (1 drag) | 1705 (1 drag) | Volume visible; the handle only works from its thin top bar, a drag from the tab row does nothing |
| 7 | Drag Volume slider to about 30% | 627 | 642 | 847 | 33 / 34 / 34 % (range 0-200) |
| 8 | Reach Fade out | 10 (already in view) | 968 (1 more drag) | 2192 (2 more) | |
| 9 | Drag Fade out to about 3 s | 653 | 678 | 772 | 2.7 / 2.6 / 2.6 s (range 0-10) |
| 10 | Close sheet | 582 | 563 | 877 | |
| 11 | Tap Export, then Export (defaults: Original 1080x1920, 30 fps, MP4) | 802 + 90 | 791 + 84 | 1014 + 241 | dialog is clear, defaults right |
| 12 | Wait for export | 74 247 (82 s) | 76 300 (84 s) | 82 582 (91 s) | "Your video is ready" + Save; tapping Save downloads `OverCut export 2026-12-04.mp4` (16 MB, 20.0 s, H.264 1080x1920 + **Opus**) |
| | **Total, wall-clock** | **87 s** | **90 s** | **102 s** | of which export 82 / 84 / 91 s |
| | **Gestures** | **12** | **13** | **14** | incl. selecting the clip and Save (not counted in the script's own tally) |

Pixel 5 (393x727): same as iPhone 13, 12 gestures, total 89 s, export 84 s. Images: `img/base-p-01-iphone-imported.png`, `img/base-p-02-360x640-edit-sheet.png` (peek, handle dragged, both sliders), `img/base-p-03-iphone-fades.png`, `img/base-p-04-export-done.png`.
Checks: ffmpeg astats on the export: RMS 8-12 s is -15.4 dB against -16.9 dB for the voice alone (music at 30% is audible), and the last 0.5 s equals the voice-only level (-26.9 dB): volume and fade out are rendered correctly. Without the trim step the export dialog warns "Your video has 1 gap (25 s) that will be black" (`img/base-p-09-320-edit-export.png`): good.
4x CPU: nothing failed, UI steps cost 1.5-3x their normal time (import 3.0 s), the export (worker) only +8%.
Gestures here are 12-14, of which 2-4 are sheet handling (drags on the handle or panel scroll).

### Touch targets and horizontal overflow
- 320x568, 360x640, iPhone 13, Pixel 5 and both tablets: every visible button, tab, input and menu item touched in the empty state, Media sheet, clip selected, Edit sheet, Export dialog is >= 44 px in both directions, **except the three Audio sliders (element 24 px high)**. Their touch zone is larger (drags starting up to 28 px above the line work, 10 px below does not, `shot`: probe at 320 wide), see BP-10. Clip strip buttons are 68x56. Fade handles (white dots on the clip) were not measured.
- No horizontal page scroll at 320 px (`scrollWidth` = 320) in: empty, Media sheet, imported, Edit sheet, Export dialog. The bottom tool strip does scroll sideways inside itself (BP-7).

## J-P2 Add a title and captions (expected missing)
| # | Step | Result |
|---|---|---|
| 1 | Look at the bottom bar (CapCut: Audio, Text, Captions, Stickers...) | Media, Overlay, Split, Canvas, Edit only (`img/base-p-01-iphone-imported.png`). Audio, Text and Captions tools exist in code (`App.tsx`, `soon: "M3"`) and are hidden |
| 2 | Tap Overlay ("Add as overlay on a new track") | media overlay, not text |
| 3 | Menu (three dots) | Theme, Smooth scrubbing, Commands, Projects, New/Open/Save, Versions, Keyboard shortcuts, Privacy, Add to Home Screen, About (`img/base-p-06-iphone-menu.png`) |
| 4 | Commands, type "text" / "caption" / "record" / "volume" | "No command matches that" for all four (`img/base-p-05-no-text-caption-record.png`) |

Result: dead end, no hint that it is planned. See "Missing" below.

## J-P3 Record a voice-over (expected missing)
Places a CapCut user looks: bottom bar Audio > Record (none), the Media sheet (Import only), the A1/A2 lane header menu (Rename, Move up/down, Add video/audio track, Remove track only: `img/base-p-07-lane-header-menu.png`), the palette ("record": no match). Missing, no hint.

## J-T1 Tablet: the same music-under-voice edit (touch, no export)
| # | Step | 1024x768 | 768x1024 | Result |
|---|---|---|---|---|
| 1 | Import 2 files (tool rail already has Media open) | 945 | 1053 | ok, "Trim to the video" toast |
| 2 | Tap toast | 1153 | 1283 | music trimmed |
| 3 | Tap music clip, tap Edit (left rail) | 634 + 1149 | 621 + 1142 | Details docked in the Media column (landscape) or above the picture (portrait) |
| 4 | Reach Volume (1 panel scroll) | 1130 | 1123 | Volume row cut off at the panel edge, BP-4 |
| 5 | Drag Volume to about 30% | 800 | 886 | 32 / 28 % |
| 6 | Reach and drag Fade out | 33 + 744 | 978 + 639 | 2.7 / 2.9 s |
| | Gestures (without export) | 6 | 7 | |

Targets all >= 44 px, no horizontal overflow at 1024 or 768. Images: `img/base-p-10-tablet-landscape-details.png`, `img/base-p-11-tablet-landscape-media.png`, `img/base-p-12-tablet-portrait-fades.png`, `img/base-p-13-tablet-portrait-chip-overlap.png`.

## Findings (rated)
| ID | P | What | Where | Evidence |
|---|---|---|---|---|
| BP-1 | P1 | The Edit sheet opens at "peek": tabs plus a large "Audio clip" explainer, no control. Volume and Fades are below the fold (slider at y=674 on a 640 px screen) and are reached only by dragging the thin top bar of the sheet handle (a drag from the tab row does nothing, no visible affordance); at 360x640 Fade out needs a second drag, at 4x CPU a third. CapCut has a Volume button on the toolbar. | 360x640, 320x568 (P2 on iPhone 13 / Pixel 5: 1 drag) | `base-p-02-360x640-edit-sheet.png` |
| BP-2 | P1 | Export is H.264 + **Opus in MP4**. The done sheet says "Some older apps (e.g. QuickTime) may play it without sound"; the sentence is cut off behind the footer at 360x640. A vertical social edit about sound can end up silent on iOS apps. Not verified on a real iPhone (no WebKit here); needs a device check. | all phones | `base-p-04-export-done.png` |
| BP-3 | P2 | No Volume, Fade or Detach audio in the clip action strip (Split, Delete, Speed, Edit, Crop, Duplicate, Replace, Extend, Keyframe); volume is "Edit" then sheet then drag, 4-5 steps. Detach audio exists only in the palette, which a phone user does not know. | phones | `base-p-01-iphone-imported.png`, `base-p-05-no-text-caption-record.png` |
| BP-4 | P2 | The "Audio clip: Set its volume and fades below..." explainer (about 170 px) sits above Volume in both the sheet and the docked Details; on tablets the Volume row is cut at the panel edge and Fade in/out need a panel scroll. | phone sheet, 1024x768, 768x1024 | `base-p-10-tablet-landscape-details.png`, `base-p-12-tablet-portrait-fades.png` |
| BP-5 | P2 | At half and full detent the sheet covers the timeline: you cannot see the music clip or its fade shape while dragging the slider; at 320x568 the Play button is half covered, so you cannot audition the level. | 360x640, 320x568 | `base-p-02-360x640-edit-sheet.png`, `base-p-09-320-edit-export.png` |
| BP-6 | P2 | After import at 320x568 the timeline shows only V1 and A1; the music lane A2 is below its fold. A tap where A2 should be landed on the Canvas tool and opened the Canvas dialog. A vertical swipe reveals it (V1 then hides). | 320x568 | `base-p-08-320-import.png` |
| BP-7 | P2 | Bottom tool strip is wider than 320 px: "Edit" is clipped to "E", no scroll hint (the strip scrolls inside itself; the page does not). | 320x568 | `base-p-08-320-import.png` |
| BP-8 | P2 | The "Full quality" toggle (536-580) overlaps "Jump to end" (509-553) by 17 px in the transport; a tap on the right part of Jump to end can hit the toggle. | 768x1024 | `base-p-13-tablet-portrait-chip-overlap.png` |
| BP-9 | P2 | Export of 20 s 1080x1920 takes 82-91 s (about 0.25x realtime) with software encode and no GPU; on-screen ETA is honest. Real phone numbers are field validation (#88); recorded as a baseline only. | all phones | `base-p-04-export-done.png` |
| BP-10 | P3 | Audio sliders are 24 px high elements; the touch zone reaches about 28 px above the line but only about 10 px below, so a touch just under the track does nothing. At 320 the slider is 155 px wide for 0-200% (about 1.3 % per pixel); the 52x44 number field next to it is the precise path. | all phones | no image (probe) |
| BP-11 | P3 | Media tiles on tablets: the "..." and "+" buttons sit on the thumbnail and cover the duration label; panel jargon "Smooth editing copies: 291 KB / Clear smooth editing copies"; portrait shows two tiles in a full-width strip. (Known as C-07.) | 1024x768, 768x1024 | `base-p-11-tablet-landscape-media.png` |

Worked well (keep): the "sound runs 25 s past the video / Trim to the video" toast and the export gap warning; music lands on its own audio lane; volume and fade render correctly in the file; no horizontal page scroll at 320; targets >= 44 px except sliders; 4x CPU did not break any step.

## Missing (planned M3), no P rating
| ID | Missing | Feature id | Where a phone user looks |
|---|---|---|---|
| BM-1 | Titles / text layers, fonts, styles | TX-01, TX-02, TX-03 | bottom bar "Text" |
| BM-2 | Auto captions from speech | TX-05, AI-01 | bottom bar "Captions" / Text |
| BM-3 | Caption styles, karaoke highlight | TX-06 | Captions panel |
| BM-4 | Subtitle track, SRT/VTT | TX-04 | Captions panel, Export |
| BM-5 | Voice-over recording | PM-10 (T2-05) | bottom bar Audio > Record, `+` on audio lane |
| BM-6 | Mixer: track gain, solo/mute per track | AU-02 | bottom bar "Audio", lane header (menu has only Rename, Move, Add, Remove) |
| BM-7 | Auto ducking of music under speech | AU-04 | Audio panel on the music clip |
| BM-8 | Noise reduction | AU-05 | Audio panel on the voice clip |
| BM-9 | Loudness normalization | AU-07 | Audio panel / Export |
| BM-10 | Level meters and loudness readout | PV-05 | near the transport |

## Counts
P0: 0. P1: 2 (BP-1, BP-2). P2: 7 (BP-3 to BP-9). P3: 2 (BP-10, BP-11). Missing (planned M3): 10 (BM-1 to BM-10).
