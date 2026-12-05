# M3 baseline: desktop journeys (sound and words)

Run header
- Date: 2026-12-04 (container clock; 19:17 IST at write time). Commit: `2d5e9b3` (built `apps/web/dist`, served with `vite preview`).
- Method: r16 method (`docs/m2/ux-r16-brief.md`): persona journeys, each step timed and screenshotted (deviceScaleFactor 1), findings rated P0 (blocks the task or loses data), P1 (a CapCut user gives up or is confused), P2 (noticeable), P3 (polish). Features that do not exist yet are "missing (planned M3, id)" with no P rating.
- Container caveat: no GPU, software video decode and encode, 4 vCPU, headless Chromium (Playwright). Export times are therefore pessimistic; UI step times (import, click, dialog) are representative. Audible playback cannot be judged here; loudness is measured from the exported file. The File System Access pickers were switched off in the script (headless has no picker UI), so import and Save used the `<input>` and download paths.
- Media (ffmpeg, in the audit scratchpad): `clip1/2.mp4` 1920x1080 30 fps 20 s, H.264 + AAC with a flite-synthesised voice (mono, -17.6 LUFS, looped to 20 s; not real speech but speech-like level and envelope); `music.mp3` 60 s, 3-tone chord + pink noise with tremolo, -13.0 LUFS; `portrait.mp4` 1080x1920 (made, not needed by these journeys). Script times exclude human think time.

## J-D1 Talking-head edit with music (power user, 1440x900; also looked at 1920x1080)
| # | Step | Time | Result |
|---|---|---|---|
| 1 | Open app, empty editor | 0.4 s to engine ready | No onboarding, empty editor with Import tile ([01](img/base-d-01-empty-1440.png)). |
| 2 | Import 2 clips + MP3 in one pick | 1.3 s to 3 items on the timeline | All three are auto-placed: V1 + A1 for the clips, A2 for the music, music starting at 0 and 60 s long ([02](img/base-d-02-imported-1440.png)). |
| 3 | Fix the music running 20 s past the video | 1 click, 1.0 s | Toast "The sound runs 20 s past the video / Trim to the video" trims it to 0:40. Good. |
| 4 | Click music clip, set volume 25 %, fade in 2 s, fade out 3 s | ~2 s (typing in the numeric boxes) | Details > Audio has Mute clip, Volume 0-200 %, Fade in, Fade out, each with reset; fade dots also on the clip ([03](img/base-d-03-audio-inspector-1440.png)). Export measured music at -11.3 dB vs source (25 % = -12 dB, linear as documented), so volume and fades work. |
| 5 | Look for a mixer / solo / mute per track | 3 s | Each audio track header has M and S (drawn on the canvas) plus a track menu with Mute, Solo, Lock, Hide, Rename, Move, Remove ([04](img/base-d-04-track-menu-1440.png)). No track gain, no meters, no master section, no dB readout anywhere. |
| 6 | Look for normalize / loudness | palette: "loud", "normal", "volume", "gain", "meter", "duck" | Nothing (only "Speed: back to normal"). Export dialog has presets for destination and size, no audio options ([05](img/base-d-05-export-gap-1440.png)). |
| 7 | Export (Original, MP4) | 169.7 s for 40 s of 1080p30 (4.2x real time, software) | Progress, "keep editing", Hide / Export another / Cancel; then "Your video is ready", 31.9 MB, Save ([06](img/base-d-06-export-ready-1440.png)). Output: H.264 1920x1080 30 fps + **Opus** 48 kHz stereo in MP4. |
| 8 | Measure export loudness | `ffmpeg -af ebur128=peak=true` | **Integrated -13.9 LUFS**, LRA 1.7 LU, true peak -2.6 dBFS. Number depends on the inputs and a 25 % music level; nothing in the app aimed at a target (voice track is mono, which ebur128 counts as dual mono in the stereo export, +3 LU vs the source file's -17.6). |
| 9 | 1920x1080 | n/a | Same layout, more room; lanes stay 60 px high so the lower third of the timeline is empty ([07](img/base-d-07-layout-1920.png)). |

## J-D2 Title text and subtitles (power user, 1440x900)
| # | Step | Time | Result |
|---|---|---|---|
| 1 | Look in the top menu (...), timeline More, tool menu, media bin | 5 s | Nothing for text, titles, captions or subtitles. Tools: Select, Ripple, Roll, Slip, Slide. |
| 2 | Palette (Ctrl+K): text, title, caption, subtitle, srt, words, lower third, sticker, effect, filter, transition | 4 s | "No command matches that" for all ([08](img/base-d-08-palette-no-caption-1280.png)). |
| 3 | Import a `.srt` | 1.5 s | Rejected with a clear card: "hello.srt is not a video, audio or image file, so it was skipped" ([09](img/base-d-09-srt-rejected-1440.png)). |

Result: text, captions and subtitles do not exist. A user has no hint where to look; there is no Text or Captions entry in the media panel, the empty states or the menus.

## J-D3 Keyboard-only pass (1440x900, Tab / Shift+Tab / Enter / Space / arrows)
| # | Step | Result |
|---|---|---|
| 1 | Tab from page load to "Import media" tile | 8 Tabs (Projects, name, Commands, Theme, Menu, Collapse Media, Search, Import). Visible focus ring on every stop except the Search field and the splitter (no ring in the computed style; not re-checked by eye). Enter opens the file chooser. |
| 2 | Import clip, then Tab to "Import more" and Enter | Works, 2 Tabs; after the first import focus falls to "Collapse Media" (the tile it was on disappears). |
| 3 | Tab to the timeline | **30 Tabs** from the first import (each library card adds stops: tags, menu, add, proxy switch, free copies...). No skip-to-timeline. Canvas is a slider, "Timeline, playhead position", focus ring visible ([10](img/base-d-10-keyboard-focus-1440.png)). |
| 4 | Move playhead and trim | Home, Shift+Right x3 (3 s), Enter picks the clip at the playhead, `]` trims its end: undo label "Undo trim of end of clip1.mp4". Works and is announced through the aria-valuetext and the summary. |
| 5 | Add music | Import path as in step 2. Library "+" button is a normal button. Toast action "Trim to the video" was not met in the Tab order (not verified whether it is reachable). |
| 6 | Volume and fades | Tab from Details: Mute clip, Volume (number, slider), Fade in, Fade out are all reachable in order. |
| 7 | Mute / solo a track | M and S are painted on the canvas, not in the Tab order. Keyboard routes: Shift+M "Mute the track"; "Solo the track" has no key (palette only). |
| 8 | Space plays/pauses | Works from the canvas. |
| 9 | Export | 5 Tabs from the canvas to Export; Enter; dialog focus lands on the "Export video" heading, 8 more Tabs to the Export button; Enter starts it. |
| axe | `@axe-core/playwright` (wcag2a, 2aa, 21aa) | 0 violations on the empty editor, with media on the timeline, and on the export dialog. The canvas (clips, M/S, ruler) is invisible to axe. |

## J-F1 First-time user, 1280x800, no stored data: "make my clip shorter, add music, put a caption saying Hello, save the video"
| # | Step | Clicks (running) | Machine time | Result |
|---|---|---|---|---|
| 1 | First screen | 0 | 2.4 s | Empty editor, no tour or sample. Import tile is obvious. |
| 2 | Click Import, choose clip | 1 | 4.7 s | Clip is on the timeline on its own. |
| 3 | Shorten: drag the clip's right edge from 20 s to 8 s | 2 | 6.1 s | "Undo trim of end of clip1.mp4"; picture and sound trimmed together. The edge is a thin handle; no hint until the toast "Drag an edge to trim" appears. |
| 4 | Import music (Import in the bin) | 3 | 9.4 s | Music lands at 0 on a new track, 60 s, at 100 % ([11](img/base-d-11-f1-music-1280.png)); toast "The sound runs 52 s past the video / Trim to the video". |
| 5 | Click "Trim to the video" | 4 | 10.3 s | Music cut to 8 s. Volume not touched (100 %, no fade). |
| 6 | Caption "Hello": top menu, timeline More, palette "caption" | 5, 6, 7 | 11.9 s | **Cannot be done.** No text or caption feature anywhere ([08](img/base-d-08-palette-no-caption-1280.png)). |
| 7 | Export, Export, Save | 8, 9, 10 | export 38.9 s for 8 s (software) | Dialog defaults to Original, one button; "Your video is ready"; Save downloads `OverCut export 2026-12-04.mp4`. |
| | Total | 10 clicks (7 without the caption search) | 52.6 s machine time | Task finished except the caption. A human adds thinking time; the three caption-hunting clicks are pure waste. |

## Missing (planned M3), no P rating
| ID | What a CapCut user expects | Planned | Where they look today |
|---|---|---|---|
| BD-M1 | Text layer / title with font, colour, stroke, background | TX-01, TX-02 (M3 ledger T1-03) | Media panel, toolbar, palette: nothing |
| BD-M2 | Auto captions in one click with word timing | AI-01 / TX-05 (T1-02) | Palette, Details, a "Captions" button: nothing |
| BD-M3 | Subtitle track, SRT/VTT import, edit, export, burn-in | TX-04 (T1-05) | Import of `.srt` is rejected |
| BD-M4 | Caption styles, karaoke highlight | TX-06 (T1-06) | n/a |
| BD-M5 | Mixer: per-track gain, master limiter, level meters | AU-02 (T1-07). Mute and solo already exist per track. | Track header, track menu: M/S/Lock/Hide only |
| BD-M6 | Loudness normalize with a LUFS target (-14) | AU-07 (T1-09) | Palette, export dialog: nothing |
| BD-M7 | Auto ducking of music under voice, keyframed volume | AU-04, AU-01 (keyframed gain) | Details > Audio has only volume and fades |
| BD-M8 | Noise reduction | AU-05 (T1-08) | Details > Audio: nothing |
| BD-M9 | Guided first edit, sample project, contextual tips | UX-08 (T1-10) | First screen is an empty editor |

## Findings (existing behaviour)
No P0. No P1 found in these journeys at the CapCut bar for what exists; the P1-sized gaps are the missing features above.

| ID | P | What | Where (viewport) | Evidence |
|---|---|---|---|---|
| BD-1 | P2 | Mute and Solo are painted on the canvas: not focusable, no accessible name; Solo has no shortcut (Mute is Shift+M). Fails the A11Y exit criterion for audio flows. | 1440x900 | [04](img/base-d-04-track-menu-1440.png) |
| BD-2 | P2 | Keyboard reach: 30 Tabs from the first import to the timeline canvas, no skip link; after importing, focus falls to "Collapse Media". | 1440x900 | [10](img/base-d-10-keyboard-focus-1440.png) |
| BD-3 | P2 | Export audio is Opus in an MP4; the finished dialog warns "some older apps (e.g. QuickTime) may play it without sound". CapCut-level sharing expects AAC. | 1440x900 | [06](img/base-d-06-export-ready-1440.png) |
| BD-4 | P2 | Music joins at 100 % on top of the voice (-13 vs -17.6 LUFS in this test) with no hint; the user must select the clip and find Details > Audio. No level meter or dB readout, so balance is by ear only. | 1280x800, 1440x900 | [11](img/base-d-11-f1-music-1280.png), [03](img/base-d-03-audio-inspector-1440.png) |
| BD-5 | P2 | Export has no audio controls and no loudness feedback: the file landed at -13.9 LUFS / -2.6 dBFS true peak by accident of the inputs. | 1440x900 | [05](img/base-d-05-export-gap-1440.png) |
| BD-6 | P3 | Details > Audio overflows the panel at 1440x900 (the "Audio clip" heading scrolls under the tabs, the fade hint is cut off); same cut-off hint at 1920x1080. | 1440x900, 1920x1080 | [03](img/base-d-03-audio-inspector-1440.png), [07](img/base-d-07-layout-1920.png) |
| BD-7 | P3 | Export dialog opens with focus on the heading, not on the first control; 8 Tabs to the Export button. | 1440x900 | not imaged |
| BD-8 | P3 | Import places a 60 s music clip straight on the timeline, so the export dialog warns "1 gap (20 s) that will be black" until the music is trimmed; the toast fixes it in one click, but the dialog button reads "Export anyway". | 1440x900 | [05](img/base-d-05-export-gap-1440.png) |
| BD-9 | P3 | At 1920x1080 the lanes stay 60 px and the lower third of the timeline panel is empty. | 1920x1080 | [07](img/base-d-07-layout-1920.png) |
| BD-10 | P3 | Software export is 4.2x real time here (170 s for 40 s). No GPU in the container, so only a reference for the Windows laptop run, not a finding on its own. | container | none |

Counts: P0 0, P1 0, P2 5, P3 5, missing 9. Export LUFS: -13.9 integrated.

Working scripts and raw screenshots: `/tmp/claude-0/s/538145885276/scratchpad/audit-desktop/`.
