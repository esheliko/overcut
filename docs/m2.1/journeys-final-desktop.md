# M2.1 final journey audit: desktop (D1-D7 re-run)

**Setup.** Built app from main at ab79c4c (vite preview :4300, COOP/COEP), Playwright Chromium headless, 1440x900 DSF 1 (the 1920x1080 pass was not run: the layout work is the phone/tablet audits'; every number here is 1440x900). Same media and method as `journeys-desktop.md`: `long-4k30-3min.mp4` (511 MB), `clip-a/b-1080p30.mp4`, `music-30s.mp3`, `photo-2400x1600.jpg`, `portrait-1080x1920.mp4`, `vfr-720p.mp4`, a 2 s clip. **Container only: 4 vCPU, no GPU (SwiftShader), software H.264 decode/encode, no HEVC.** The container was shared with other audits: the first perf runs were taken at 3-5% idle CPU and **discarded**; every number below was taken at 85-100% idle (checked from /proc/stat before the run). Single runs. Audio judged from a Web Audio tap (ScriptProcessor on `AudioDestinationNode`, 21 ms buffers), not by ear. Exports checked with ffprobe. Scripts: scratchpad `final-desktop/`. At 16:24 a `pkill` of headless Chrome (mine) may have cut a parallel audit's browser.

## Timings (container, quiet CPU)
| Journey | Step | Baseline | Final |
|---|---|---|---|
| D1 | 3 files in, 511 MB copy saved | about 10 s | 97% at 6.5 s, done 7 s |
| D1 | proxy offer / progress | none | auto-starts at 2.3 s, "Making a lighter copy for smooth editing… N%" in bin + size; **ready 46 s** (3 min 4K, idle); 68-73 s when the CPU was shared |
| D2 | 4K play 10 s, proxy ready | 64 shown / 223 dropped, 6 fps | 277 / 24, stalls 0, "Lighter preview" chip, rung half; page rAF 59.7 fps |
| D2 | 4K play 10 s, 12 s after import (proxy part-built) | same row | 293 / 1, 0 stalls |
| D2 | 4K scrub (app `scrubMs`) | 0.6-0.9 s typical | first seek 350-580 ms, then 85-190 ms |
| D2 | 30 min timeline zoom x5, ctrl+wheel x20, pan x30 | 58-60 fps, p95 20-24 | 58-60 fps, p95 17-18 ms, 0-1 long task (max 55 ms) |
| D2 | 30 min timeline play 10 s | 87 / 204 dropped | 298 / 1 dropped, 2 stalls |
| D2 | 30 min seek by ruler | 13 ms handler, 160-495 ms | 8 ms handler, 182 ms preview |
| D3 | split / move during play | page 60 fps, 171 of 245 dropped | page 58-60 fps, 0 long tasks; **sound: 0 silent buffers at a split, a move, a second split** (only silence = the 1.23 s gap I made, exactly 57 buffers); trim drag pauses play (FD-2) |
| D4 | 24 s 1080p MP4, dialog open | about 230 s (extrapolated) | **149 s** (hidden: 115 s, 23% faster) |
| D4 | ETA | 68%: "38 s", real 75 s | 7%: "About 2 minutes" (real 139 s); resumed 35%: "37 s" (real 26 s); 79%: "9 s" (real 7 s) |
| D4 | 2nd export while one runs | impossible | "Untitled · MP4 720p Waiting (2nd in line)", chip "Exporting 8% · 1 waiting"; Pause "Paused at 8%" in 2.5 s, 2nd starts itself |
| D4 | reload at 41% (queue of 2) | job gone silently | unload prompt, back in 0.3 s, "Resume export 33%", finished 29.8 s later; ffprobe 1280x720 h264, 360 frames, 12.000 s, Opus 12.000 s |

## D5 formats (2 s clip, ffprobe)
MP4 H.264 720p 24 fps OK (660 KB, est 667); WebM VP9 720p OK (404 KB, est 513); WebM AV1 480p OK (188 KB, est 216); WebM VP9 1080p 25 fps OK. GIF 480x270 32 frames (572 KB, est 658); animated WebP 63 frames (719 KB, est 592); APNG 720x406 (4.04 MB, est 4.77); PNG still 1920x1080 (280 KB); JPEG still (107 KB); WebP still (70 KB); PNG sequence ZIP 60 files (17.5 MB, est 20.5); JPEG sequence 60 files (6.6 MB, est 5.95). All pictures within 25%. Still missing: 60 fps, 1080p/4K choices beyond project/720/480, audio-only (U-03).

## D6 / D7 results (all re-run)
Work: detach/attach audio (Ctrl+Shift+S, context menu), group (w5), replace, insert/overwrite, extend (w5 plus plain-text refusals), reverse (sound silent, said so), loop x3 (9 clips, in sync, undo one step), keyframe graph (3 keys, arrow and drag edit, copy/paste of the selected key onto another clip), image background (photo fills the bars behind the portrait clip, `final-desk-image-bg.png`), Collect media (dialog "2 files, 27 MB"; with a stub folder it copied both files byte-exact, "Undo puts the old links back"), crash report (Menu > Privacy: Copy/Save, keep-on-device tick, file names tick). **Freeze frame fails (FD-1).** D7: waveform is green on sound lanes and amber on music (no longer one ink); roll and ripple-trim drags change the preview frame (hash differs at each step); "Show first gap" selects the gap, Delete closes it; live picture while exporting; canvas dialog is chips, no native select; marker list with Marker 1/2/3, jump, rename, delete; hover and press change toolbar, bin item and snap toggle.

## Baseline findings: final state
| ID | State | Evidence |
|---|---|---|
| DESK-1 | **fixed** (container) | proxy auto, visible %, ready 46 s; 277/24 vs 64/223; scrub 85-190 ms |
| DESK-2 | kept, improved | 30 min play 298/1, pan/zoom 58-60 fps |
| DESK-3 | fixed | named rows, "1 waiting" |
| DESK-4 | fixed | prompt, resume at 33%, 360 frames |
| DESK-5 | improved | GIF/WebP/APNG/stills/sequences all work; 60 fps, 1080p/4K choice, audio-only still missing (P3, U-03) |
| DESK-6 | improved | all ops work except **freeze (FD-1)** |
| DESK-7 | improved | ETA within 40% early, 30% late |
| DESK-8 | **worse** | dialog promises "changes wait", Hide then S does nothing, nothing queued (FD-3) |
| DESK-9 | unchanged | a 4K first clip makes the project 3840x2160 (`final-desk-import-proxy.png`) |
| DESK-10 | fixed | Shape, Frame rate, Background are chips |
| DESK-11 | fixed | marker list |
| DESK-12 | fixed | green vs amber waveform |
| DESK-13 | unchanged | "No extra footage to roll: trim one of the clips first" (plain text now) still sits at y 458-500 over the bottom of the preview |
| DESK-14 | not re-verified | native `title` tooltip, not capturable headless |
| DESK-15 | improved | per-clip "Saving a copy…", "Making a lighter copy…", "Lighter preview" chip, "Full quality" switch |
Earlier phase items now checked: W5-1 unfixed (no Hide hint in the dialog; hidden 115 s vs 149 s open), W5-5 half (names Marker n; list stays open after Jump), A-02 fixed (no holes), W5-4 not re-tried.

## New findings
| ID | Sev | Finding | Evidence |
|---|---|---|---|
| FD-1 | **P1** | **Freeze frame ignores the playhead.** a 12 s clip, playhead 2, 5, 6 or 9 s (set by keys, ruler, play/pause): the 2 s hold is inserted at the clip START (0-2 s, speed 0x) and the clip is not split; an empty `0:00.00 to 0:00.00` clip stays on picture and sound (a few-tick sliver, `Speed.tsx` passes `s.playhead` to `freezeOps`, which treats it as about 0). Toast says "Froze the frame at the playhead". Split at the same playhead works. Undo restores. The phone audit saw the same | `final-desk-freeze-at-start.png`, d6f/d6h logs |
| FD-2 | P2 | Trim drag during play: mouse down on an edge stops playback (play false, sound silent), the preview jumps to the edge frame, after drop it returns to the old frame and stays paused. Baseline: trim during play kept playing. Split and move keep playing. May be the edge-preview by design: then resume on drop | d3t log |
| FD-3 | P2 | Editing while an export runs is silently dead: after Hide, S or the Split button (enabled, no tooltip) does nothing, shows nothing, queues nothing (clip list identical after the export ends). The dialog text says "changes wait until it finishes" | `final-desk-edit-blocked.png`, e12h log |
| FD-4 | P3 | The export dialog still gives no hint that Hide is faster (115 s vs 149 s for 24 s of 1080p); big empty area under the buttons | `final-desk-export-live.png` |
| FD-5 | P3 | Marker list stays open over the timeline after Jump (3 rows, `final-desk-marker-list.png`) | d7d log |
| FD-6 | P3 | 4K second play of 10 s in the container: ladder falls half, then light (223 shown / 89 dropped, rung light) while the first play stayed on half (277/24). No GPU, so a floor, not a verdict | d2p log |

Not verified: 1920x1080 pass, HEVC (unsupported here), DESK-14 tooltip, `/diagnostics` E3 device run, a 2 h A/V drift, real GPU/hardware decode numbers.

**P0: 0, P1: 1**
