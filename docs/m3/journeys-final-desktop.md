# M3 final audit: desktop journeys (sound and words)

Run header
- Date: 2026-12-05 (09:43 IST at write time). Commit: `429fa9a` (branch `audit-final`, the built `apps/web/dist`, served with `vite preview` on :4180, stopped afterwards). Baseline: `journeys-desktop.md` (commit `2d5e9b3`, 2026-12-04); wave 2 format reference: `journeys-w2.md`.
- Method: r16 (`docs/m2/ux-r16-brief.md`): the same four persona journeys as the baseline (D1, D2, D3, F1), each step timed and screenshotted (deviceScaleFactor 1), findings rated P0 (blocks the task or loses data), P1 (a CapCut-level user gives up or is confused), P2 (noticeable), P3 (polish). Mouse for D1, D2 and F1; real keys (Tab, Shift+Tab, Enter, Space, arrows, Alt+T, Ctrl+I) for D3; only file choosers (headless) and the native colour well are scripted. Viewports 1440x900 (D1, D2), 1280x800 (D3, F1), 1920x1080 (layout, mixer, voice-over, sound-only). axe-core (wcag2a, 2aa, 21a, 21aa, 22aa) on the editor in seven states.
- Container caveat: no GPU, software video decode and encode, 4 vCPU, headless Chromium (Playwright 1.63), no Safari. Export times are pessimistic; UI step times are representative. Audible playback cannot be judged; loudness is measured from the exported file with `ffmpeg ebur128`. The File System Access pickers were switched off (as in the baseline), so Save uses the download path. Share and Copy buttons of the export card are capability-gated and were not shown in this browser, so they were not exercised. Full screen was toggled (`fullscreenElement` set) but not judged by eye.
- **Auto captions: the real download path could not be exercised.** Production model downloads are blocked by the CSP in this build (owner decision on the model host is open) and the container has no network to Hugging Face, so the pinned whisper-tiny cache of `tests/smoke/model-cache.ts` could not be filled and the `useModelsAt` test hook had nothing to serve. What was tested: the "model not installed" path (a clear note plus the AI models dialog opened at the captions model, with Download buttons, [shot](img/final-d-07-captions-no-model-1440.png)); caption styles, Karaoke and the export were tested on subtitles imported from an `.srt` (no word times). The speech-to-words accuracy, word-timed karaoke and the progress UI are covered only by `tests/smoke/captions.spec.ts`, not by this audit.
- Media (scratchpad `/tmp/claude-0/s/469333312084/scratchpad/audit-final-d/`): the baseline's files are gone, so they were re-made with ffmpeg: `clip1.mp4` 1920x1080 30 fps 20 s H.264 + AAC, a test-pattern picture with real speech (the repo's public-domain JFK clip looped to 20 s, mono, -15.3 LUFS); `music.mp3` 60 s (two sines + pink noise with tremolo, 128 kb/s); `cues.srt` with 2 cues. Numbers therefore compare in kind, not to the decimal. Scripts, logs and raw shots are in the scratchpad.
- Result in one line: every baseline "missing" feature now works end to end on desktop (title, lower third, shapes, subtitles with styles, mixer, duck, noise reduction, presets, voice-over, chapters, sound-only, help, a -14.0 LUFS default export), F1 now finishes in 9 clicks and 32 s; no P0, no P1, 7 P2, 9 P3, headed by a clipped Details panel and low-contrast primary buttons.

## J-D1 Talking head with music, balance and loudness (1440x900)
Baseline in brackets.
| # | Step | Time (baseline) | Result |
|---|---|---|---|
| 1 | Open app | 0.3 s (0.4 s) | Empty editor, Media / Audio / Text / Captions / Voice-over rail. |
| 2 | Import clip + MP3 in one pick | 1.1 s, 1 pick (1.3 s) | V1 + A1 for the clip, music on A2 from 0, 60 s. Toast "The sound runs 40 s past the video / Trim to the video". |
| 3 | Trim music to the video | 1 click, 0.1 s (1 click) | "Music trimmed to 0:20 / Undo". |
| 4 | Look for a mixer, solo/mute, meters | 1 click on Audio (3 s of searching, nothing) | **Mixer exists** ([1920 shot](img/final-d-01-mixer-1920.png)): per track Mute, Solo, a dB box, a fader (0.5 dB per arrow key), "Duck under voice" with -6 / -12 / -18 / -24 dB, a sound preset (Voice clarity, Warm voice, Podcast, Music bed, Remove hum, Gate), thin level meters, and a Master strip "Limiter -1 dBTP". The preview shows "S -11.4 - I -10.1 LUFS" under the picture while playing. |
| 5 | A2 to -14 dB, Duck on, A1 "Voice clarity", A2 "Music bed" | 4 interactions, 0.2 s of machine time | All take effect instantly, one undo each. |
| 6 | Select the voice clip, Details > Audio, "Reduce noise" | 1.1 s (select + tab) | Mute clip, Volume, Fade in/out, **Reduce noise** with Strength, Sound preset ([shot](img/final-d-02-clip-noise-1440.png)). Below the fold at 1440x900 (scroll needed). |
| 7 | Loudness | Export > Advanced > "Normalize loudness" | Four chips: -14 LUFS Web (**selected by default**), -16 Podcast, -23 TV, Off ([shot](img/final-d-03-export-loudness-1440.png)). Baseline: nothing. |
| 8 | Export (Original, MP4) | 54.7 s for 20 s of 1080p (2.7x real time; baseline 169.7 s for 40 s, 4.2x) | "Your video is ready", 16 MB, Save. H.264 1920x1080 + **Opus** 48 kHz stereo in MP4 (unchanged). |
| 9 | Measure the export | `ebur128=peak=true` | **Integrated -14.0 LUFS**, LRA 4.2 LU, true peak -3.7 dBFS (baseline -13.9 LUFS by accident, -2.6 dBFS). The target is now met on purpose. |
| 10 | Ducking effect (sound-only WAV exports, Normalize off, duck off vs on) | 2 exports, 10 s each | Per-second mix level drops 2 dB while speech runs (the mix still holds the voice) and up to 11 dB in the pauses after speech, i.e. the dip releases slowly. Stems were not separated. |
| 11 | Sound-only export (1920x1080) | 10.2 s for 20 s | "Your sound file is ready", Opus 324 KB at **-14.0 LUFS**, true peak -1.1 dBFS; Opus / WAV / FLAC, same loudness chips. |
| 12 | Voice-over (fake mic) | Record click, 3-2-1, 3 s, Space | Lands on a new A3 lane at the playhead as "Voice-over 1.wav" (3.1 s); the panel says "Voice-over 1 (0:03) is on the timeline. Undo removes it." Muted-while-recording is the default, "Quieter" is the option. |
| 13 | 1920x1080 | n/a | The mixer fits without scrolling (at 1440x900 the Master strip sits 17 px under the fold, the panel body scrolls 511/470); five lanes fit in the timeline. |

## J-D2 Title, captions and subtitles (1440x900)
| # | Step | Time (baseline) | Result |
|---|---|---|---|
| 1 | Find text, captions, subtitles | Text and Captions are rail buttons (baseline: nothing, 5 s of searching) | Text panel: Add text, three look tiles (Plain, Outline, Box), 8 templates (Lower third, Big title, Caption, Quote, Call to action, Countdown, End card, Label), 5 shapes (Rectangle, Rounded, Ellipse, Line, Arrow) plus Import SVG, Saved styles. Palette: still no "caption", "title" or "add text" (see FD-15). |
| 2 | Text > Add text, type "Hello world" | 2 clicks, 0.8 s + 0.1 s | Title on a new T1 track at the playhead, **focus already in the words field** (baseline wave 1: 15 Tabs). Hebrew was checked in wave 2 and not repeated. |
| 3 | Outline, In = Pop, Out = Fade | 3 controls, 0.2 s | Details: font (Sans, Serif, Display), size, colour with swatches, alignment, letter and line spacing, width, Outline / Shadow / Box, Animation In / Out / Loop with presets and "Moves" (all at once, word by word, letter by letter) and length. The exported frame at 1.2 s shows the outlined title, fully in. |
| 4 | Save the look as a style | 1 field + 1 click, 0.1 s | "Saved styles" lists "My title" with Rename / Delete. |
| 5 | Lower-third template at 8 s | 1 click, 0.2 s | A new title "Alex Rivera" with focus in the field; typed "Priya Shah": left-aligned, on a dark box. New text lands on a free text track (T1, T2) when one is free at that time. |
| 6 | Arrow shape | 1 click, 0.2 s | Clip labelled with an arrow icon; Details: Arrow, Length, Colour, Thickness, a note that Move / rotate / fade is on the Position tab. |
| 7 | Import `cues.srt` | 0.8 s (baseline: rejected "not a video, audio or image file") | Toast "2 subtitles imported from cues.srt.", a "Subtitles 1" track, first cue selected on Details > Text with Start / End in seconds. Import is under Media > Import media; the Captions panel does not mention it (FD-15). |
| 8 | Caption style: Clean, Bold box, Outline, Karaoke | 1 click each, ~1 s | One click restyles the whole track ("Style changes apply to every subtitle on this track"). Karaoke explains itself: "The word being said lights up. Subtitles without word times light up whole." ([shot](img/final-d-06-caption-styles-1440.png)). The row is cut off at the right edge (FD-1). |
| 9 | Captions > Make captions from speech | 1 click, 0.9 s | No model: "The speech model, Whisper tiny (152 MB), is not installed yet. AI models is open: download it there, then make captions again." and the dialog (Whisper tiny 152 MB, base 291 MB, MIT, "Downloads from huggingface.co", Download buttons). Real run not possible here (see header). |
| 10 | Markers and chapters | More > Add marker x3 (1.6 s), right-click each > "Chapter" (2.8 s) | Markers 3, 10 and 16 s on the ruler ([shot](img/final-d-05-text-tracks-markers-1440.png)). |
| 11 | Export (burn in subtitles, chapters) | 54.2 s for 20 s | Done card: Save, "Save .srt" / "Save .vtt" (subtitle files), "Chapters in the video: 3 ... The first chapter starts at 00:00 (its marker is at 00:03). Video sites need 3 or more, each at least 10 s long." with `.vtt`, `.txt`, Copy ([shot](img/final-d-09-export-done-chapters-1440.png)). |
| 12 | Verify the files | ffmpeg | Frames at 1.2 s (outlined title + "Hello friends" in a bold box), 3.5 s ("Second line"), 9 s (lower-third box, yellow arrow) all as built ([frames](img/final-d-08-export-frames.png)). `.srt` sidecar byte-for-byte the two cues. Chapters `.txt`: `00:00 Marker 1`, `00:10 Marker 2`, `00:16 Marker 3`. |

## J-D3 Keyboard-only: import, trim, music, mixer, export (1280x800, real keys)
| # | Step | Keys (baseline) | Result |
|---|---|---|---|
| 1 | Tab to "Import media" | **14 Tabs** (8) | Five rail buttons were added in front. Visible focus ring everywhere checked. |
| 2 | Enter, pick clip | 1 | Focus lands on the new library card (baseline: "Collapse Media"). |
| 3 | To the timeline | Alt+T, 1 key (30 Tabs) | Alt+T focuses the canvas. |
| 4 | Trim to 8 s | Home, 8x Shift+Right, Enter, `]` = 11 keys | "Undo trim of end of clip1.mp4". |
| 5 | Add music | Home, Ctrl+I = 2 keys (baseline: Tab route) | Ctrl+I opens the chooser from anywhere. Music lands at the playhead on a free track; with the playhead at the end (before Home) it landed after the video with no toast (FD-8). |
| 6 | "Trim to the video" toast action | 44 Shift+Tabs from the canvas (baseline: not verified) | Reachable (`tl-fit-action`, also Tab 2 from the page start) but far from where focus is (FD-7). |
| 7 | Open the mixer | 60 Shift+Tabs from the timeline to the rail's Audio button, Enter | No key for the panels; the palette has "Open the mixer". |
| 8 | Mixer by keyboard | 14 Tabs to the A2 fader; ArrowLeft x10 = -5.0 dB; 1 Tab to Duck, Space | Mute, Solo, dB box, fader, Duck, preset are all in the Tab order (baseline: Mute / Solo painted on the canvas, unreachable; that was fixed in wave 2). |
| 9 | Export | Alt+T, 11 Tabs to Export, Enter; **dialog focus lands on the first control** ("Video"); 5 Tabs to the Export button; Enter (baseline: 5 Tabs, focus on the heading, 8 more Tabs) | Done in 23 s for 8 s of picture; focus lands on the done heading; 2 Tabs to Save, Enter downloads. |
| | Total | 187 key presses, 27.8 s machine time incl. the export | End to end without the mouse. |
| axe | wcag2a/2aa/21a/21aa/22aa | Empty editor, media loaded, mixer, export dialog: **0 violations**. Text panel, caption styles, captions panel and voice-over panel: serious violations (FD-2, FD-3). |

## J-F1 First-time user, 1280x800, no stored data: "shorter, music, caption Hello, save"
| # | Step | Clicks (running) | Machine time | Result |
|---|---|---|---|---|
| 1 | First screen | 0 | 0.4 s | Empty editor, Import tile obvious. |
| 2 | Click Import, choose clip | 1 | 0.5 s | Clip on the timeline. |
| 3 | Drag the clip's right edge from 20 s to 8 s | 2 | 1.7 s | "8 seconds of media". |
| 4 | Import music (Import in the bin) | 3 | 1.9 s | Music lands at 0 on a new track; toast "The sound runs 52 s past the video / Trim to the video". |
| 5 | Click "Trim to the video" | 4 | 0.2 s | "Music trimmed to 0:08". |
| 6 | Text rail, Add text, type "Hello" | 6 | 0.4 s | **Task finishes.** Title "Hello" on T1 (3 s long, centred), focus in the words field. Baseline: impossible. |
| 7 | Export, Export | 7, 8 | 26.0 s for 8 s | "Your video is ready". |
| 8 | Save | 9 | 0.05 s | `OverCut export 2026-12-05.mp4`, 8.07 s, "Hello" in the frame at 1.5 s, -14.0 LUFS ([timeline](img/final-d-12-f1-hello-1280.png)). |
| | Total | **9 clicks + 1 typed word** (baseline 10 clicks, caption missing) | **31.9 s** (52.6 s) | Done, no dead ends. |

## Findings
No P0. No P1. IDs continue the baseline's style; BD-n items that are still present are marked.

| ID | P | What | Where (viewport) | Evidence |
|---|---|---|---|---|
| FD-1 | P2 | Details > Text (titles and subtitles) is wider than its panel: the content runs 10 px past the right edge of the window (text area, "Size 8 %" and "Letter spacing 0 %" lose their "%", the Left / Centre / Right and Outline / Shadow / Box rows touch the edge, the 4th caption style "Karaoke" and the colour hex are cut). Same at 1280, 1440 and 1920; the panel itself has no horizontal scroll. Repro: add any title, look at Details. Control: the text section of Details (`.text-sec`, `text-words` grid, `caption-styles` row). | 1280, 1440, 1920 | [04](img/final-d-04-text-details-clipped-1440.png), [06](img/final-d-06-caption-styles-1440.png) |
| FD-2 | P2 | The teal primary buttons in the new panels use white text on `#2de2d6`: contrast 1.62:1 (axe `color-contrast` serious): "Add text" (`.text-add`), "Make captions from speech" (`.captions-run`), "Record voice-over" (`.rec-main`). "Import media" and the dialog's Export use dark text. Also the look-tile samples (decorative, `aria-hidden`) are flagged. The A11Y exit criterion is not met for the Text, Captions and Voice-over panels. | 1440x900 | [13](img/final-d-13-add-text-contrast.png) |
| FD-3 | P2 | Look and template tiles (`text-preset-*`, `text-template-*`, 8 nodes) fail axe `label-content-name-mismatch` (serious): the accessible name is "Add text: Plain" while the visible text is "Aa Plain" or a sample. Voice-control users cannot say what they see. The smoke axe test covers only the help panel. | 1440x900 | none (axe output in the scratchpad) |
| FD-4 | P2 | The "Plain / Outline / Box" tiles and the templates **add a new title** instead of styling the selected one (accessible name "Add text: Outline"). A user who types "Hello world", then clicks "Outline" to restyle it, gets a second "Your text" title stacked on the same spot and a garbled preview ("HYourtextd"). Only the button above them says "Adds a title at the playhead". | 1440x900 | [06](img/final-d-06-caption-styles-1440.png) (stacked titles in the preview) |
| FD-5 | P2 | With a title, a lower third and subtitles, the timeline at 1440x900 shows only four lanes: the audio lane is below the fold (scroll to see it). Same shape as r16 DESK-4. At 1920x1080 all five lanes fit. | 1440x900 | [05](img/final-d-05-text-tracks-markers-1440.png) |
| FD-6 | P2 | (BD-3, unchanged) Export audio is Opus in an MP4; the done card still warns "Some older apps (e.g. QuickTime) may play it without sound". | 1440x900 | [09](img/final-d-09-export-done-chapters-1440.png) |
| FD-7 | P2 | Keyboard reach got longer for the panels: 14 Tabs to Import (8 before, five rail buttons), 60 Shift+Tabs from the timeline to the Audio rail button, 44 Shift+Tabs from the canvas to the toast action "Trim to the video". No key opens Media, Audio, Text or Captions (Alt+T, Ctrl+I, Shift+R and the palette's "Open the mixer" exist). Once inside, Tab order is clean (mixer: 10 Tabs to the A2 fader). | 1280x800 | log in scratchpad |
| FD-8 | P3 | After a keyboard trim the playhead sits at the end of the video; Ctrl+I of music then lands after the video, on the same audio track, with no toast ("1 file imported" only) and a 60 s black tail. Export warns "1 gap (60 s) that will be black / Show first gap". The F1 mouse path (playhead at 0) gets the music under the picture and the trim toast. | 1280x800 | scratchpad `x-tail-export.png` |
| FD-9 | P3 | The done card has two buttons that both read ".vtt": "Save .vtt" (subtitles) and ".vtt" (chapters, accessible name "Save chapters as .vtt"). The chapter hint ends with the generic "Video sites need 3 or more, each at least 10 s long" and does not say which chapter is too short (the last of the test's three is 4 s). | 1440x900 | [09](img/final-d-09-export-done-chapters-1440.png) |
| FD-10 | P3 | Mixer meters are 3 px unlabelled bars (no dB scale, no peak number); the Master strip is under the fold at 1440x900; the "S -11.4 - I -10.1 LUFS" text under the picture is tiny and overlaps the picture's lower edge. | 1440x900, 1920x1080 | [01](img/final-d-01-mixer-1920.png) |
| FD-11 | P3 | "Saved styles" (Style name, Save style, the same help sentence) appears twice at once: in the Text panel and at the bottom of Details. | 1440x900 | scratchpad `x-d2-text.png` |
| FD-12 | P3 | A new title is 3 s long wherever it goes; "Hello" on an 8 s video disappears at 3 s with no hint how to stretch it (drag the edge). | 1280x800 | [12](img/final-d-12-f1-hello-1280.png) |
| FD-13 | P3 | (BD-6, unchanged) Details > Audio overflows at 1440x900: "Reduce noise" strength, its explanation and the Sound preset are under the fold. | 1440x900 | [02](img/final-d-02-clip-noise-1440.png) |
| FD-14 | P3 | Export > Advanced: the chip "WebM - smallest file, slower to make" touches the next column (right edge 723 px vs the Quality column at 726 px). | 1440x900 | [03](img/final-d-03-export-loudness-1440.png) |
| FD-15 | P3 | Discoverability: the palette finds nothing for "caption", "title", "text", "volume", "subtitle", "shape", "chapter", "noise" or "duck" (only "mixer", "record", "marker", "export", "help", full screen and `Ctrl+I`). The Captions panel offers only the speech button and does not mention importing an `.srt` (that lives under Media > Import media and in the Help article). | 1440x900 | scratchpad `pal.js` output |
| FD-16 | P3 | A voice-over lane (A3, "Voice-over 1.wav") is coloured amber like the music lane, so voice and music look the same on the timeline. | 1920x1080 | [11](img/final-d-11-voiceover-1920.png) |

## Compared with the baseline
- Gone: all nine "missing" rows (BD-M1 to BD-M9 as far as testable) and BD-1, BD-2 (mostly), BD-4, BD-5, BD-7, BD-8 (partly), BD-9. A mixer, noise reduction, ducking, presets, a -14 LUFS default, text, templates, shapes, subtitles with styles, voice-over, chapters, sound-only export and Help exist and work; F1 is 9 clicks and 31.9 s (was 10 clicks and 52.6 s with the caption impossible).
- Still there: BD-3 (Opus in MP4) and BD-6 (Details overflow); new in M3: the clipped Details text tab, low-contrast primary buttons and unlabelled tiles (a11y), and longer Tab routes to the panels. Counts: P0 0, P1 0, P2 7, P3 9 (baseline: P0 0, P1 0, P2 5, P3 5, 9 missing).

Working scripts, media, logs and raw shots: `/tmp/claude-0/s/469333312084/scratchpad/audit-final-d/`.
