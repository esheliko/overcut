# M2.1 wave 1 re-audit: proxies, export queue and resume, media copies, linked-sound edits

**Setup.** Main at e45a8c4 (#281 proxies, #278 export resume and queue, #282 copies survive reloads, #277/#280 ripple/roll/slide/speed keep sound in sync), built app on :4300 (COOP/COEP), Playwright Chromium headless, same method and media as the baseline (`journeys-desktop/phone/formats.md`). **Container: 4 vCPU, 16 GB, no GPU (SwiftShader), software H.264 decode and encode, no HEVC.** Desktop 1440x900 DSF 1; phone = iPhone 13 emulation (390x844, touch) and a 4x CPU throttle. Single runs, no edits to code. Ripple/roll/slide sync is judged from the timeline's own clip list (start/end of picture and sound), not by ear. Output files were checked with ffprobe.

## Before / after
| Journey | Metric | Baseline | Now |
|---|---|---|---|
| D1 | rows, 3 posters + clips on timeline (3:24) | 0.1 s, 1.8 s | 0.1 s, 2.0 s |
| D1 | "Saving a copy" of the 511 MB file | about 10 s | about 6 s |
| D1 | proxy | none anywhere | starts by itself at 1.7 s, "Making a lighter copy for smooth editing... N%" in the bin and a ring in the player bar; done at 278 s (48 MB), then "Preparing smooth scrubbing" to 297-302 s |
| D2 | 4K play 10 s, proxy NOT ready yet | 64 shown, 223 dropped, 56 stalls | 69 shown, 223 dropped, 65 stalls (phone run, same) |
| D2 | 4K play 10 s, proxy ready | 64 shown, 223 dropped, 56 stalls, worst 211 ms late | 261 shown, 35 dropped, 4 stalls, worst 56 ms (page 59.6 fps, p95 19.6 ms, one 105 ms long task) |
| D2 | same after a reload (proxy kept) | n/a | 252 shown, 44 dropped, 5 stalls, worst 52 ms |
| D2 | scrub, 5 ruler clicks | 0.6-0.9 s each | 73-96 ms each |
| D4 | export 24 s 1080p | about 230 s | 153.5 s; 12 s clip 60 s; ffprobe 24.000 s, 720 frames, audio 24.000 s |
| D4 | second export while one runs | impossible | "Export another" then Export: it waits and starts by itself (chip back to 0%) |
| D4 | reload at 40% of a 12 s export | gone, silent | "leave page?" prompt; back in 0.3 s; chip "Resume export 33%"; dialog Resume / Discard; resumed file 12.000 s, 360 frames, audio 12.000 s |
| P1 | 4K import to clip on timeline | 0.6 s | 0.3 s |
| P1 | 4K play 10 s, proxy not ready | frames over 33 ms: 1 | app counters 69 shown, 223 dropped, 65 stalls |
| P1 | 4K play 10 s, proxy ready / + 4x CPU | n/m (4x: 19 frames over 33 ms, 450 ms worst, 15 long tasks) | 189 shown, 109 dropped, 15 stalls / 163, 135, 12; 0 long tasks, worst frame 16.7 ms; scrub at 4x p95 16.7 ms (was 50) |
| P2 | export 1080x1920 30 s, 902 frames | 172 s (5.2 fps), reload loses it | 40% at 62 s (5.8 fps); reload: prompt + "Resume export 39%"; resumed run 123 s (7.3 fps); 30.067 s, 902 frames, 11.9 MB, Opus 30.067 s |
| F3 | reload at 50% of the 511 MB copy | media offline, re-pick 511 MB | prompt; clip back in 1.3 s, usable, plays; storage 520 MB at +3 s (copy complete), proxy restarts |

## Baseline findings: new state
| ID | State | Evidence |
|---|---|---|
| DESK-1 | improved | Smooth only once the proxy is ready (4.6 min here): 261/35 dropped vs 64/223, scrub 90 ms vs 700 ms. Before that unchanged (69/223). Progress is visible in the bin and player bar |
| DESK-2 | not re-run | 30 min timeline not repeated |
| DESK-3 | fixed | "Export another" queues; next export starts itself. No queue count shown (W1-3) |
| DESK-4 | fixed | prompt, resume chip, correct output (W1-2 on speed) |
| DESK-5, 6, 10-14 | not re-run | outside wave 1 |
| DESK-7 | unchanged | late ETA not captured; early ETA too high (W1-4) |
| DESK-8 | unchanged | dialog now says "you can watch and select, but changes wait until it finishes"; whether edits wait was not tried |
| DESK-9 | unchanged | 4K first clip still sets the project to 3840x2160 (img w1-desktop-import-proxy.png) |
| DESK-15 | improved | bin row and a toggle say "lighter copy" on/off; 511 MB copy 6 s |
| PHONE-1 | fixed | portrait trim by 3 s with Ripple on: picture and sound of clip-a both 0:08-0:20 to 0:05-0:17, with and without music. Roll +2 s: both 0:07-0:17. Slide +2 s: picture and sound 0:07-0:19, neighbour 0:19-0:29 both. Speed 2x: both 0:08-0:14, next clips both 0:14. In-points not checked |
| PHONE-2 | fixed | reload 8 s and 2.5 s after import: MP3 on A2, no "missing" text, no toast, Media sheet "On the timeline" |
| PHONE-3 | fixed | see P2 row |
| PHONE-4 | improved | with proxy 4x CPU: 0 long tasks, worst frame 16.7 ms (was 450 ms), 163 of 298 shown; not smooth, 135 still dropped |
| PHONE-5 | partly | a Detach button is in the selected-clip strip; freeze, reverse, replace, group not re-checked |
| PHONE-7 | unchanged | about 6-7 fps in the container; dialog wording changed (see DESK-8) |
| PHONE-11 | unchanged | 514 MB of 2.0 GB kept, now plus 48 MB for the proxy |
| PHONE-6, 8-10, 12-14, TAB-1..4 | not re-run | |
| FMT-4 | fixed | img w1-reload-during-copy.png; a 0.5 s flash of "File not found / Choose file" first (W1-6) |
| FMT-12 | fixed | queue, resume, proxies all delivered; proxy kept after reload (48 MB) |
| FMT-1..3, 5..11, 13 | not re-run | |

## New findings
| ID | Sev | Finding | Evidence |
|---|---|---|---|
| W1-1 | P2 | The proxy for a 3 min 4K clip takes 278 s (plus 25 s scrub prep) in the container; until then play stays at 6 fps and there is no "wait" cue beyond a small ring and the percentage. Real hardware will be faster, the wait is unmeasured there | d1/d2 timings, img w1-desktop-import-proxy.png |
| W1-2 | P2 | "Resume" shows "1 of 360 frames" and 0% again and the text promises the work done is kept, but time saved is not visible: 12 s clip 86 s resumed vs about 60 s fresh; phone 123 s resumed vs about 150-170 s fresh. Output is correct | img w1-desktop-resume-export.png, w1-phone-resume-export.png |
| W1-3 | P3 | A queued export is invisible: the dialog closes and the chip says only "Exporting 7%"; when the first finishes the dialog says "ready" while the chip shows the second at 0% | img w1-desktop-export-another.png |
| W1-4 | P3 | First ETA is far too high: "About 3 minutes left" at 3% for a job that took 60 s; "About 2 minutes" for a resumed run that took 80 s | d4 logs |
| W1-5 | P3 | Phone: while the proxy ring row is shown the timecode moves down onto the "9:16" chip and overlaps it | img w1-phone-timecode-overlap.png |
| W1-6 | P3 | After a reload the clips show "File not found / Choose file / Media missing" for about 0.5 s before the copy is found | f3 and d4 reload logs |

No new P0 or P1. Not covered: real-device speeds, proxy time on a laptop, a 4K export, edits during export, the 2 h sync.
