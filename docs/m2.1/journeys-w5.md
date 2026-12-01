# M2.1 wave 4+5 re-audit: groups, centred phone playhead, markers and gaps, export polish, crash reports, replace/insert/overwrite/extend

**Setup.** Main at 1601449 (#290 groups/Batch, #292 proxy and ladder, #293 centred phone playhead, marker list, gap selection, #294 local crash reports, #295 export polish, #296 replace/extend/insert/overwrite), built app on :4300 (COOP/COEP), Playwright Chromium headless, same media and method as `journeys-phone/desktop/w1/w3.md`. **Container: 4 vCPU, 16 GB, no GPU (SwiftShader), software H.264 decode/encode.** Desktop 1440x900 DSF 1; phone = iPhone 13 (390x844) and Pixel 5 (393x851) emulation with real CDP touch, plus one pass at 4x CPU. Single runs. Sync judged from the timeline clip list (picture and sound start/end), not by ear. Files checked with ffprobe.

## Before / after
| Journey | Metric | Before | Now |
|---|---|---|---|
| P3 | playhead while dragging / flinging / playing / pinching | free, travels across the screen, page-flips (scrollx 0, 190, 377 at 42 px/s), pinch anchored on the fingers | fixed at x=225 of 390 (Pixel 5: 227) in every state (head box 215-235); time under the line = timecode (play 4 s: 3.79 s vs 113 frames) |
| P3 | gestures | ruler drag moved the playhead to the finger | ruler and lane drags both scroll under the line; tap on a clip selects only; pinch keeps the line's time (4.00 -> 4.03 -> 3.95-4.05 s) |
| P3 | fling and play frames | n/m | iPhone: fling 0 of 100 frames over 33 ms; play 4 s 6 of 512 (worst 50 ms). Pixel 5: 0 / 4 of 522 (33 ms). 4x CPU: fling 2 of 99 (50 ms), play 10 of 530 (worst 100 ms) |
| P3 | precise trim of the selected clip, ripple on | handle zone about 32 px (-16..+16) | edge drag is 1:1 (3 px at 9.75 px/s = 0.30 s; 12 px at 21 px/s = 0.57 s; same on Pixel 5 and at 4x); preview shows the frame under the edge on each of 5 steps; zone -24..+10 px (about 35 px) |
| D6 | group 3 clips (a, b, portrait), move +3 s, trim end -2 s / -3 s, undo each, ungroup | no groups | Ctrl+G; selecting one member selects all; move 0-12/12-24/24-32 to 3-15/15-27/27-35, pictures and sounds equal; trims ripple the group, in sync; undo restores each; ungroup then click selects one clip |
| D6 | replace vfr (10 s) with clip-a (12 s) | no replace | via clip menu picker or bin menu: timing kept 0-10, picture and sound both switch, undo restores; a shorter media is refused with "That media is shorter than the clip" |
| D6 | insert / overwrite clip-a at playhead 5 s (bin menu, `W` key) | none | insert splits vfr at 5 s, clip-a 5-17, rest moves +12 s with its sound (8 clips, in sync); overwrite 5-17 covers the old range (6 clips, in sync); undo one step each |
| D6 | extend (E): a trimmed to 9.07, playhead 11 s | none | cut rolls to 11.00 (a 0-11, b 11-21.07), picture and sound together, says "Edit extended to 00:11:00"; undo one step |
| M | marker list, "Show first gap", Delete on the gap | none | phone More > Marker list: 3 rows, jump/rename/delete, 44x44 targets, jumps land on the exact frame. Gap (clip-b deleted, ripple off): dialog "1 gap (12 s)", Show first gap closes the dialog, selects 12.0-24.0, Delete closes it: vfr 24-34 becomes 12-22 with its sound, undo restores |
| W3-1 | 4K 3 min: Play pressed 1.7 s after import (10 s), proxy | build starved at 2%, 1.1 MB, no retry | proxy finishes: 48 MB at 53 s with the play running (83 s when played at 3 s; idle 34 s earlier). Play before the proxy: 117-128 shown / 154-170 dropped (was 170/125). After: 278 shown / 21 dropped / 3 stalls, scrub 33-90 ms (was 185-297) |
| W3-1 | quality ladder | "light" forever (down 3, up 0) | steps back up: proxy rung, then "full" (downs 3, ups 2) |
| D4 | Pause | 16 s ("Pausing after the current part") | 1.0 s: "Pausing…" at 0.24 s, "Paused at 13%" at 0.75 s, the second job starts by itself |
| D4 | queue rows | both "Export", icon-only | "Untitled · MP4 1080p 13% · About 1 minute left [Pause] [Cancel]" and "Untitled · MP4 720p Waiting (2nd in line)"; worded Pause, Cancel, Resume, Remove; chip "Exporting 13% · 1 waiting" |
| D4 | reload at 40%, queue of 2 | resume at 33% | prompt, back in 0.29 s, "Resume export 33%", both jobs listed (720p at 33%, 1080p at 7%); finished 34 s after resume; file 1280x720, 12.000 s, 360 frames, Opus 12.000 s |
| D4 | live picture | stills at best | big live frame in the dialog and a thumbnail in the queue row; two samples 2.5 s apart differ |
| D4 | 12 s 1080p MP4, make time | 60-62 s | dialog open (live picture) 88.2 and 86.3 s; Hide 62.3 s |
| D4 | size estimates vs files (2 s picture exports) | PNG seq 199 MB vs 17.5; APNG 28.1 vs 3.85; PNG still 3.32 MB vs 0.28; GIF 2.14 vs 0.54 | GIF 617 KB vs 538; WebP 564 vs 683; APNG 4.54 MB vs 3.85; PNG still 330 vs 280 KB; JPEG 100 vs 107; WebP still 46 vs 70; PNG seq 20.5 vs 17.5 MB; JPEG seq 5.95 vs 6.58. Video: 1080p "up to 9.52 MB" vs 9.59 MB; 720p "up to 2.68 MB" vs 2.76 MB |
| D4 | GIF dialog | four selects, "5 s from the playhead" | chips (Kind, Format, Length, Size, Rate), picture preview, estimate in large type; with I/O set, Length defaults to "In/out 0:03-0:07": 4 s, 60 frames, 480x270 GIF 1.14 MB (est 1.3 MB), 3.7 s |
| C | crash report | only Copy on the crash screen | Menu > Privacy: "Local only", keep-on-device tick (off), Copy and Save of a session report; crash screen (`?e2e&force-error`): Copy, Save, "Include file names" tick; export failure details: Copy (3.4 KB, has the cause, no file name). 0 requests after the page loaded, 0 outside the origin (CSP is `connect-src 'self'`) |
| C | reload flash of "File not found / Choose file" | about 0.5 s | none seen at 25 ms sampling (1080p pair and 4K + 1080p) |

## Earlier findings: state
| ID | State | Evidence |
|---|---|---|
| PHONE-6 | fixed | centred line, scroll-under, pinch around it; see table |
| PHONE-10 | unchanged | handle zone -24..+10 px, about 35 px, under 44 |
| PHONE-5 | improved | group, replace, extend, detach now in the selected-clip strip (68x56 buttons); freeze and reverse clip still absent |
| DESK-6 | improved | detach/attach, group, replace work; freeze and reverse clip still missing |
| DESK-1, PHONE-4 | improved | with proxy 278/21 and ladder back to full, scrub 33-90 ms; before it 117-128 / 154-170 (unchanged, noise) |
| W3-1 | fixed | 48 MB proxy despite Play at 1.7 s; ladder ups 2 |
| W3-2 | fixed | pause 1.0 s; "Untitled · MP4 1080p" vs "720p". Two jobs with identical settings would share a name (not tried) |
| W3-3 | improved | the ladder now climbs back to full; E3 itself not re-run |
| W3-4 | fixed | pictures within 35% (worst WebP still -34%) |
| W3-5 | fixed | chips, preview, I/O default |
| W1-3, DESK-3 | fixed | "1 waiting", named rows |
| W1-4, DESK-7 | improved | "About 1 minute left" at 13% (real 75 s left); resumed "about 31 s" at 36% (real 34 s) |
| W1-6, FMT-4 | fixed | no flash |
| FMT-6 | fixed | Copy in the export failure details and the crash screen |
| DESK-8 | unchanged | dialog still says changes wait until it finishes; not tried |
| DESK-9 | unchanged | 4K first clip sets the project to 3840x2160 |
| FMT-7 | worse | 12 s 1080p MP4 88 s with the dialog open vs 62 s hidden (W5-1) |
| W3-6, W3-7, W1-5, PHONE-7, DESK-2, FMT-8, FMT-9 | not re-run | |

## New findings
| ID | Sev | Finding | Evidence |
|---|---|---|---|
| W5-1 | P2 | The live picture costs a third of the export speed: the same 12 s 1080p MP4 takes 88.2 s and 86.3 s with the dialog open (the default view) and 62.3 s after Hide. Nothing tells the user that hiding is faster | e3/e4/e5 logs, `w5-desktop-export-live.png` |
| W5-2 | P2 | Extend (E) failures show engine text: "That edit was not possible: Batch { index: 0, cause: OutOfRange }" (playhead inside the clip, or before a start with no spare footage). The other new edits give plain reasons ("That media is shorter than the clip") | d6d log |
| W5-3 | P2 | The phone has no touch way to select several clips (a tap selects one; More has no Select all; no strip action), so Group is reachable only with a keyboard (Ctrl+A, then the strip's Group). Once grouped, one tap selects the group and Ungroup is in the strip | d6p3/d6p4 logs |
| W5-4 | P3 | With two queued jobs at 1440x900 the dialog scrolls (792 px content in 758): the action row (Hide, "Export another" wrapping to two lines, Cancel export) is cut at the bottom until scrolled | `w5-desktop-queue.png` |
| W5-5 | P3 | Markers all get the name "Marker"; the list tells them apart only by time. The list stays open over the timeline after a Jump | `w5-phone-marker-list.png` |
| W5-6 | P3 | "Up to about" size is slightly exceeded: 1080p 9.59 MB vs 9.52, 720p 2.76 vs 2.68 | e3/q2 logs |
| W5-7 | P3 | Playing on a phone repaints the whole canvas per frame: at 4x CPU 10 of 530 frames over 33 ms, worst 100 ms (normal CPU 6, 50 ms). No like-for-like baseline (the old free playhead moved only a layer) | `p3-x4.log` |

No new P0 or P1. Not covered: real-device speeds, phone insert/overwrite from the long-press bin menu, tap on a hatched gap by touch, E3 re-run, the group's dashed outline (not distinguishable from selection in the shot), audible sync, a 4K export.

Images: `w5-phone-centred-play.png`, `w5-phone-marker-list.png`, `w5-desktop-group.png`, `w5-desktop-queue.png`, `w5-desktop-export-live.png`, `w5-desktop-gif-range.png`, `w5-crash-screen.png`, `w5-export-failure-copy.png`.
