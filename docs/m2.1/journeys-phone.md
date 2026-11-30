# M2.1 baseline journeys: phone and tablet

Setup: built app (vite preview, :4300, COOP/COEP) driven by Playwright 1.x chromium with touch emulation (iPhone 13 390x844, Pixel 5, 360x640, 844x390, tablets 1024x768 and 768x1024), real CDP touch events, one 4x CPU-throttle pass (CDP). **All numbers are container numbers: headless chromium, no GPU, emulated phone; a real phone will differ (export especially).** Media: 2x 1080p30 12 s, 4K30 3 min H.264 (511 MB), 1080x1920 portrait 8 s, 30 s MP3, 2400x1600 JPG. No code was edited.

## Timings (container)
| Step | Normal | 4x CPU |
|---|---|---|
| App load to engine ready | 0.36 s | n/m |
| 4K 3-min clip: tap import to clip on timeline with poster | 0.6 s | 1.3 s |
| 4K + 1080p together: both on timeline | 2.9 s | 7.3 s |
| Save after 4K import (OPFS copy, "saving" state) | 1.2 s | n/m |
| Play 10 s of the 4K clip: media advanced / wall | 9.8 s / 10.2 s | 9.3 s / 10.8 s |
| Same: frame interval p50 / p95 / worst; frames over 33 ms | 16.7 / 16.7 / 67 ms; 1 | 16.7 / 33 / 450 ms; 19 |
| Same: long tasks | 3 (1.2 s total) | 15 (3.3 s total) |
| Finger scrub 3 min 4K (ruler), frame p95 | 16.7 ms | 50 ms |
| Tap-seek on 4K to picture visible (includes ~100 ms screenshot cost) | 235-324 ms | 330-720 ms |
| Import portrait + 1080p + MP3 (3 clips on timeline) | ~1 s | n/m |
| Export 1080x1920, 30 s, 902 frames, MP4 | 172 s (5.2 fps) | 94 frames at 25 s, same pace |
| Export ETA shown vs actual | "about 6 min" then "4 min" vs 2:52 | "3 min" |
| Export output | 11.9 MB (dialog said up to 23.8 MB) | |
| UI while export is hidden: frame p95 / worst, long tasks | 50 / 333 ms, 0 | |
| Phone tools: tap-select a clip | ~0.4 s incl. wait | |

## Persona walkthroughs (short)
- **P1**: import is fast and the 4K file is not decoded up front. No proxy or "optimize" offer anywhere (grep of page text, Media sheet, export). A 511 MB import is copied whole into OPFS ("497 MB of 2.0 GB kept"), so a few such files fill the quota. Playback keeps real time at 4x throttle but drops frames and stalls up to 450 ms. Scrub is fluid.
- **P2**: canvas auto-switches to 9:16 when a portrait clip is first. Split via the Split strip works (3 to 5 clips). Pinch zoom works (11.7 to 28.5 px/s). Export dialog warns about the black gap, then shows a stills preview, percent, frames, ETA, Hide and Cancel. Hide leaves an "Exporting n%" chip in place of Export and editing stays usable. A reload mid-export silently drops it, with no note and no resume.
- **P3 (issue #250)**: current model is a free playhead. The timeline canvas does not centre the playhead. A finger on the ruler moves the playhead to the finger; a finger on a lane pans, or trims/moves if it lands on a clip or edge. During play the playhead travels across the screen, and at the right edge the view page-flips in jumps (scrollx 0, 190, 377 px at 42 px/s). Pinch zoom anchors on the fingers, not the playhead, and can push the playhead offscreen (a "Back to the playhead" button appears). Friction: scrubbing needs the thin ruler (about 44 px tall) not the clips; after a pan the picture does not follow; frame-accurate positioning needs ruler drag + step buttons. There is a minimap overview strip when zoomed.
- **P4 summary**: see the single missing-features row below.
- **P5**: no horizontal overflow at any size (scrollWidth = viewport). All phone sizes pass the 44 px check for visible controls except the Projects link in landscape and tablets (85x36). Trim handle zone is about 32 px wide.

## Findings
| ID | Journey | Finding | Sev | Evidence |
|---|---|---|---|---|
| PHONE-1 | P2 | Ripple trim of the first clip (Magnetic on) shifts the later PICTURE clip left but leaves its linked SOUND where it was (about 3 s desync). Reproduced with and without a music track. `timeline-ops.md` says the linked sound's track follows. Undo restores. | P0 | img/phone-trim-desync.png |
| PHONE-2 | P2 | After a plain reload (8 s after import) the 235 KB MP3 is "Media missing" although the Media sheet counted it as kept; the video clips came back. Reproduced twice. | P1 | img/phone-reload-missing.png |
| PHONE-3 | P2 | A reload during export drops the export with no message and no way to resume; the user starts over (172 s in the container). | P1 | img/phone-exporting.png |
| PHONE-4 | P1/P2 | No proxy or lower-resolution preview offer for 4K/heavy media; a 4x-throttled play drops 19 frames in 10 s and stalls 450 ms. Missing (planned M2.1) as a feature; the stalls are the baseline. | P1 | img/phone-4k-imported.png |
| PHONE-5 | P1 | Missing (planned M2.1): freeze frame, reverse, replace clip, detach audio (only "Unlink picture and sound"), group, export as GIF or still. Looked in: selected-clip strip (Split, Delete, Speed, Edit, Crop, Duplicate, Unlink, Keyframe), More menu, Edit panel (Video, Audio, Speed tabs), top Menu, media tile (no long-press menu), Export (MP4 presets only: Original, TikTok/Reels, X, WhatsApp, Discord, Small). Speed has 0.5 to 2x, no reverse. | P1 | img/phone-edit-panel.png, img/phone-export-dialog.png |
| PHONE-6 | P3 | Playhead is free, not centred; timeline page-flips during play; pinch does not anchor on the playhead (issue #250, CapCut keeps the playhead fixed). | P1 | img/phone-playhead-free.png |
| PHONE-7 | P2 | Export on a phone is the slowest step (5 fps in the container; the ETA first says 6 min, then 3-4 min). The dialog says "Editing is paused" while Hide actually allows editing; the two disagree. | P2 | img/phone-exporting.png, img/phone-export-hidden.png |
| PHONE-8 | P2 | While exporting and hidden, the UI thread shows p95 50 ms and a 333 ms hitch (0 long tasks): scrub and tap feel jittery. | P2 | n/a |
| PHONE-9 | P2 | Music longer than the pictures leaves a hatched black hole on V1; export warns (good) but the import did not offer to loop, fade or trim. | P2 | img/phone-export-dialog.png |
| PHONE-10 | P2 | Trim handle hit zone is about 32 px wide (grabbed at -16..+16 px of the edge; -24 and +24 miss). Below 44 px, and an edge grab beside a neighbour is easy to miss on a thumb. | P2 | n/a |
| PHONE-11 | P2 | Media sheet covers the preview and timeline; no per-tile actions (long-press shows nothing); a 511 MB file is copied in full into the 2 GB device store. | P2 | img/phone-media-sheet.png |
| PHONE-12 | P3 | Preset named just "X" in Export is unclear; "MP4 - the sound may not play in some apps" appears on every export, even for plain AAC. | P3 | img/phone-export-dialog.png |
| PHONE-13 | P3 | Toasts ("1 file is missing", "Recovered unsaved changes") stack over the timeline lanes and hide clips right after a reload. | P3 | img/phone-reload-missing.png |
| PHONE-14 | P2 | Landscape 844x390: the timeline gets 398 px of width and the picture 156x278; the Projects link is 85x36. Usable but cramped; no horizontal overflow. | P2 | img/phone-landscape.png |
| TAB-1 | P5 | 768x1024: the Media panel is 190 px tall and cuts off tile captions while about 280 px below the timeline stays empty; the preview is a thin 122 px column. | P2 | img/tab-768-edit.png |
| TAB-2 | P5 | 1024x768 with a 9:16 project: the preview is 137x243, the Media panel cuts the third tile; the timeline is wide with empty space under 3 tracks. | P2 | img/tab-1024-edit.png |
| TAB-3 | P5 | "Projects" back link is 85x36 (below 44 px) on 768, 1024 and landscape phone; touch is first-class on tablets. | P3 | img/tab-1024-edit.png |
| TAB-4 | P5 | No horizontal overflow at 1024x768 or 768x1024; export dialog fits (560 px wide, within the viewport). | P3 (pass) | n/a |

## Not covered
Real-device decode/GPU numbers, a 4x-throttled export to completion, Pixel 5/360x640 export, safe-area insets on a real notch, and the 4K 3-min export. The 4K clip was not exported (172 s for 30 s at 1080x1920 would extrapolate to roughly 17 min for 3 min, a container estimate only).
