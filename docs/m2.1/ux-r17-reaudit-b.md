# UX round 17, re-audit B: phone, thumbs only

**Setup.** `main` @ 9b077d1, built `apps/web/dist`, `vite preview` :4212 (killed). Headless Chromium, real touch (CDP + `page.touchscreen`), same 3-file journey as the baseline ([audit B](ux-r17-audit-b.md)): portrait.mp4 + photo.jpg + music.mp3. iPhone 13 (390x664), Pixel 5, 360x640, 320x568, 844x390 landscape, dsf 1, one pass at 4x CPU. Headless rAF is vsync-locked (always 16.7 ms): fps proves "no long tasks", not real-device feel (#88). Scripts: `scratchpad/reaudit-b/`. Shots: `img/r17-reaudit/b-NN.png`.

## Timing (baseline vs now)
| Step | Baseline | Now (1x / 4x) |
|---|---|---|
| Import 3 files to "3 clips" | 0.53 s / 1.54 s | 0.38-0.54 s / 1.56 s |
| Tap select, pointerdown to click | ~32 ms / 72 ms | 24 ms / 64 ms |
| Trim end drag (24 px) | 60 fps, whole frame | 60 fps, snaps (147.000 f), bubble shows (b-02 style) |
| Scrub ruler / pinch 60 to 180 px / play | 60 fps; x2.99; 3.6 s in 4 s at 4x | 60 fps both passes; x2.99; 4 s plays 110 f (3.7 s) at 1x and 111 f at 4x |
| Play then Pause, timeline top | 366 / 410 (44 px jump each time) | 362 / 362 (0 px), 8 samples each |
| Import, timeline top over 4 s | 326, 332, 360, 347, 363 | 375, then 362 and static (one 13 px step, see BR-6) |
| Overlay: pick to handles | 330 ms | 100 ms |
| Export (project as imported) | 30 s content in 53 s | 13 s content (after "Trim to the video") in 30.2 s; ETA honest (23 s left at 9 s) |
| Reload to clips / open from Home | 0.52 s / 92 ms | 0.21 s / 89 ms |
| Media sheet open | n/a | 59 ms |

## Verdict on B-1..B-13 (5 fixed, 7 partly, 1 not fixed, 0 regressed)
| ID | Verdict | Evidence |
|---|---|---|
| B-1 Play/Pause and import jump | fixed | Play and Pause: top stays 362 over 8+6 samples. Quality row is a reserved slot and holds "Preparing smooth playback N%" inside it. Only a one-time 13 px step when the first clip lands (BR-6) |
| B-2 Edit/Speed/Crop sheet | partly | Sheet 226 to 170 px; toolbar + ruler + one whole V1 lane + playhead stay (tl 93 px, was 82); Volume/Fades reachable in Audio tab (b-07). But picture is still 68x121 (360: 59x105, 320: 41x72) with 44 px handles covering it (b-05, b-06) |
| B-3 Black tail on export | partly | After import a notice offers "Trim to the video" (138x44, shown ~4.6 s; tap trims music 30 s to 13 s). Export card still says "1 gap (17 s) that will be black", only "Show first gap" and a primary "Export anyway" (b-x export card): no trim there |
| B-4 Media sheet | partly | Sheet 365 to 200 px, ruler and playhead stay (b-08); tile menu (44 px rows): Add, Insert, Overwrite, Overlay, Tags, Preview (works), Remove (disabled with reason while on timeline) (b-09). Still: two taps 150 ms apart on "+" add twice (timeline 0,8 to 0,8,16,24) with no toast; only half a tile row visible (BR-5) |
| B-5 System Back leaves app | fixed | Back from editor lands on Projects; Projects button 44x44 |
| B-6 Recovery toast over lanes | fixed | After reload: no "Recovered" notice, nothing over lanes. Not re-tested with a genuinely unsaved edit |
| B-7 Trim zone at a cut | fixed | Portrait end at cut grabs -20..+20 px (44); photo start -28..+12; isolated end -12..+28 (44), all 44 |
| B-8 Details sliders | fixed | Slider 181 px (was 102). Whole 44 px row grabs: drag at -22..+8 px from centre edits the row, +12 reaches the next row; no scroll-instead dead band. D-05 holds (vertical and diagonal swipe on a slider scroll, values unchanged) |
| B-9 Picture too small | not fixed | At rest 86x153 on 390x664 (was 112x199, see BR-4); in Edit 68x121, same as before; overlay handles 44 px on an 86 px picture (x-overlay shot) |
| B-10 Landscape | partly | Projects 85x44 (was 36). With the Edit panel open the transport overlaps itself (BR-7) |
| B-11 Drag feel | partly | Lane dead zone 3 px (40 px drag moves 37, was 30); ruler still glides more after lift (+70% vs +49%). Pickup cue unchanged (faint teal outline), D-04 kept |
| B-12 Third lane | partly | Unzoomed, A2 is whole at 390x664 (tl 230) and 360x640 (214). After reload/zoom the 44 px overview returns (tl 186, A2 33 px visible, b-x reload); at 320x568 A2 is 13 px |
| B-13 Cosmetics | partly | Empty plate "Import media to start" hides the playhead line, spinner now inside reserved row. Home still shows two "New project" buttons (top 168x44, bottom 358x52); poster thumb fine |

Do-not-regress: targets >= 44 px in idle, selected, Edit, Audio (sliders are 24 px tall but the 44 px row grabs, B-8); no horizontal scroll at 320, 360, 390, 393, 844 (scrollWidth = viewport); no layout jump on Play/Pause; Undo/Delete no toast; trim zones 44 px. Toast over lanes: none (toasts sit on toolbar and ruler), but see BR-1.

## New findings
| ID | P | What | Where | Shot | Likely file |
|---|---|---|---|---|---|
| BR-1 | P1 | First import shows two notices at once: "Canvas set to 9:16 ... Change" (y 317-380) and "The sound runs 17 s past the video ... Trim to the video" (y 317-339) drawn on the same spot. Text overlaps and is unreadable, "Change" and "Trim" buttons stack over each other, both cover the toolbar and 18 px of the ruler for 4-6 s | Editor, phone, first import with music longer than video | b-01 | `App.tsx` toast host (`--toast-top`), gap notice component; queue or merge the two |
| BR-2 | P2 | "Drop media here" lane text is cut by the centred playhead: only "edia here" shows, left half of the dashed zone is not drawn. Seen after the first clip with one or two tracks | Timeline, phone, scroll 0 | b-04 | `timeline/draw.ts` ~line 429 (zone x from gutter to W, centre = playhead; left of playhead is masked) |
| BR-3 | P2 | First-run trim hint is marked seen before it can show. With 3 lanes after the first import, or one clip at 360x640 (needs 44 px under the last lane, only about 39 left), it is hidden and never returns (key `overcut.hint.trim`). At 390x664 with one clip it shows fine (b-03, close 44x44) | First run, phone | b-03 | `layout/TrimHint.tsx` (call `markSeen` only once `at` is set) |
| BR-4 | P2 | Picture at rest shrank: 86x153 vs 112x199 baseline (-23%). The 40 px "Full quality" row is now always reserved and the timecode moved beside the transport; it is the price of B-1 | Preview, phone | b-02 | `PreviewPanel.tsx`, `QualityControls.tsx`: float the pill over the picture or hide it when quality is full |
| BR-5 | P2 | Media sheet at 200 px: search and Import media rows use 125 px, so only the top 75 px of one tile row show (b-08). Thumbnails need a scroll to be seen. Tiles are 152-198 px tall | Media sheet, phone | b-08 | `media/MediaBin.tsx`, `layout/sheet.ts` (peek ~260 or collapse search into the header) |
| BR-6 | P3 | Layout steps on first clip: timeline top 375 to 362 and picture 166 to 153 px when the first clip lands (one jump, 0.5 s); after a reload the 44 px overview strip shrinks lanes 230 to 186 | Editor, phone | b-02 | `layout/` phone shell; reserve the overview strip |
| BR-7 | P2 | Landscape 844x390 with Edit panel open: transport buttons overlap each other (canvas chip 81-125 over Back to start 50-94 and Prev frame 102-146; Full-screen 227-271 over Next 206-250 and Jump 258-302), quality pill under them. Taps hit the wrong control | Editor, landscape, any side panel | b-10 | `styles.css` transport row in the narrow preview column (preview column 171 px wide) |
| BR-8 | P3 | Edit sheet keeps the Video tab's scroll when switching to Audio: it opens at "Fade out" and "Mute clip"; Volume and Fade in sit above the fold | Edit sheet | b-07 | `inspector/Inspector.tsx` (reset scrollTop on tab change) |
| BR-9 | P3 | At 320x568 the Edit-sheet picture is 41x72 and fully covered by the 44 px handles; the sheet leaves only the toolbar plus a 56 px timeline | Edit sheet, 320 wide | b-06 (360) | `layout/sheet.ts`, `TransformHandles.tsx` |

## Not verified
Real-device feel and frame times (#88); a genuinely unsaved-edit recovery notice; Speed/Crop sheet content (same geometry as Edit); Canvas dialog (lane L4, not phone-specific); export black-gap card after "Trim to the video" (project is then clean).
