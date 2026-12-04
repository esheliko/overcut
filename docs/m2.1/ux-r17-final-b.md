# UX round 17, final re-audit B: phone, thumbs only

**Setup.** `main` @ 5f03739 (+ docs), built `apps/web/dist`, `vite preview` :4222 (killed). Headless Chromium, real touch (CDP + `page.touchscreen`), same journeys as [audit B](ux-r17-audit-b.md) and [re-audit 1](ux-r17-reaudit-b.md): portrait.mp4 + photo.jpg + music.mp3. iPhone 13 (390x664), Pixel 5, 360x640, 320x568, 844x390 landscape, dsf 1; the import/Play pass was also run at 4x CPU. Headless rAF is vsync-locked: no real-device feel (#88). Scripts: `scratchpad/final-b/`. Shots: `img/r17-final/b-01..06.png`.

## Measured
| Check | Baseline | Re-audit 1 | Now |
|---|---|---|---|
| Play then Pause, timeline top | 366 / 410 | 362 / 362 | **380 / 380 (0 px)**, 8 + 6 samples, 1x and 4x |
| Import 3 files to "3 clips" | 0.53 s | 0.4 s | 0.8 s (4x: 2.3 s) |
| Picture at rest, 390x664 (3 clips) | 112x199 | 86x153 | 96x171 (360: 82x147, 320: 70x124) |
| Picture in Edit sheet 390 / 360 / 320 | 68x121 | same | 68x121 / 59x105 / 41x72 (unchanged) |
| Media sheet | 365 px | 200 px, 75 px of tiles | 183 px, whole tile row (174x124, 116 px visible) |
| Two notices at first import | overlapped | overlapped | one at a time (canvas 0.6-3.5 s, then gap notice to 6+ s) |
| Overflow 320/360/390/393/844 | none | none | none |

## Verdict on the re-audit-1 leftovers and BR-1..9 (9 fixed, 6 partly, 2 not fixed, 0 regressed)
| ID | Verdict | Evidence |
|---|---|---|
| B-2 Edit sheet | partly | Lane + ruler + playhead stay (tl 93 px). Audio tab opens at Volume/Fades (all three visible, 44 px rows). Picture still 68x121 |
| B-3 Black tail | fixed | Export card has "Trim to the video" (149x44) next to "Show first gap"; tap: card goes to "11 MB, 0:13", toast "Music trimmed to 0:13 Undo" |
| B-4 Media sheet | partly | Tile menu and preview work. Two taps 80 ms apart on "+" still add twice (1 to 3 clips), no toast (r12) |
| B-9 Picture size | partly | At rest +12% vs re-audit but -14% vs baseline (see BR-4); Edit unchanged |
| B-10 Landscape | fixed | Projects 85x44; Edit open: transport is two rows, no overlap (b-02), all 44 px |
| B-11 Drag feel | partly | Lane 40 px drag moves 38, glides +42%; ruler 40 px moves 52 and glides +67%: still two feels |
| B-12 Third lane | partly | Unzoomed A2 whole at 390 and 360. Zoomed or after reload (overview back): A2 about 16 px at 390 (was 33), 0 at 320 (BF-3) |
| B-13 Cosmetics | fixed | Home has one "New project" (358x52); top bar has Import 44x44 (b-06) |
| BR-1 Two notices | fixed | Sequential, never two visible (maxToasts 1 at 390, 393, 360, 320, 844); not over picture/transport. But see BF-1 |
| BR-2 "Drop media here" | fixed | No clipped text; dashed zone is drawn right of the playhead only (b-03 style shot), label not seen |
| BR-3 Trim hint | fixed | Shows once really on screen: 1 clip at 390 and 360 (close 44x44), 3 clips after about 8 s. But see BF-2 |
| BR-4 Picture at rest | partly | 96x171 vs 112x199 baseline (-14%), vs 86x153 before. Quality pill now floats under the transport (b-03) |
| BR-5 Media tiles | fixed | A whole 124 px tile row shows at 183 px sheet |
| BR-6 Layout step | not fixed | First clip: timeline top 421 to 380, picture 366x212 to 120x212 to 96x171 (3 steps, 4x: 2.3 s). After reload overview strip: lanes 213 to 169 |
| BR-7 Landscape transport | fixed | b-02: Back to start/Prev/Next/Jump 302 row, Play/quality/Full-screen 346 row, no overlap |
| BR-8 Audio tab scroll | fixed | Audio opens at Volume (498), Fade in, Fade out visible |
| BR-9 320 Edit picture | not fixed | 41x72, panel 160 px, timeline 56 px |

Do-not-regress: Play/Pause jump 0 px; targets >= 44 px (idle, selected, Edit, Audio, Media tile buttons, Export card, hint close, landscape); no horizontal scroll at any width; Undo/Delete no toast; Back from editor lands on Projects, Projects button 44x44. Failing: notices over toolbar (BF-1), hint over lane (BF-2).

## New findings
| ID | P | What | Where | Shot | Likely file |
|---|---|---|---|---|---|
| BF-1 | P2 | Notices still sit on the timeline toolbar: the canvas/gap/"Music trimmed" toast is y 335-398 while the toolbar is 333-377, so Undo, Redo, Select, More and Fit are hidden for 3-6 s on every first import (also at 360, 393, 320; landscape is clear). They are `pointer-events:none` outside their own buttons, so taps pass through, but the owner rule is "never over toolbar controls" | Editor, phone portrait | b-01 | toast placement: `--toast-top` taken from the canvas top, not the toolbar top (`App.tsx`, `layout/`) |
| BF-2 | P2 | First-run trim hint (314x46) sits on the lowest lane: over the empty A1 drop zone with one photo, over the music clip with 3 lanes (design comment in `TrimHint.tsx` admits it). It hides the clip it talks about and the lane label. Close 44x44, shown once | Phone, first run | b-03, b-04 | `layout/TrimHint.tsx`, `timeline/hintSlot.ts`: put it in the ruler/toolbar slack or above the bottom bar |
| BF-3 | P3 | Timeline top moved 362 to 380 when the picture grew, so with the overview strip (zoomed or reloaded) only about 16 px of A2 shows at 390 and none at 320 (B-12 slightly worse than re-audit) | Timeline, phone | none | `layout/` phone shell, `timeline/Overview.tsx` |
| BF-4 | P3 | Console: `ERR_FILE_NOT_FOUND` for one resource after reload (headless, source unknown); no visible effect | Reload | none | check poster/thumb URL after reload |

## Not verified
Real-device feel and frame times (#88); overlay handle size on the new small-picture rule (r18 target `strip-overlay` not found at this width, overlay pick-to-handles was 104 ms); unsaved-edit recovery notice; export render of the trimmed project.
