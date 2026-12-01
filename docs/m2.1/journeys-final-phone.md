# M2.1 final journey audit: phone and tablet (P1-P5)

**Setup.** Built app of main (ab79c4c) on :4300, Playwright Chromium, same devices (iPhone 13, Pixel 5, 360x640, 844x390, tablets 1024x768 and 768x1024), real CDP touch, one 4x CPU pass, same media as `journeys-phone.md`. **All numbers are container numbers (4 vCPU, no GPU, software H.264 decode/encode, other audits sharing the CPU at times); a real phone will differ, export and 4K decode most.** No code edited. Scripts: scratchpad/final-phone.

## Timings (container)
| Step | Baseline | Final |
|---|---|---|
| 4K 3 min import to clip on timeline (normal / 4x) | 0.6 / 1.3 s | 1.0 / 1.6 s |
| Save after 4K import ("saving") | 1.2 s | 4.8 s (proxy build running at the same time) |
| 4K play 10 s, no proxy yet, normal: media / wall; frames over 33 ms; worst | 9.8 / 10.2 s; 1; 67 ms | 9.5 / 10.4 s; 1-6; 67-150 ms; presented 88 / dropped 197 / 9 stalls |
| Same at 4x | 9.3 / 10.8 s; 19; 450 ms | 8.2-9.5 / 10.3-11.2 s; 3-35 (two runs); 150-700 ms; 62 / 228 / 24 stalls |
| Proxy ready after (idle, normal / 4x) | none | about 60 / 47 s |
| 4K play with proxy ready, normal (1st / 2nd 10 s): shown / dropped / stalls | n/a | 175 / 116 / 3 and 110 / 187 / 4 |
| Same at 4x | n/a | 121 / 170 / 2 and 145 / 150 / 4; frame p95 16.7 ms, worst 83 ms |
| Ladder after proxy play | n/a | "light" (downs 3, ups 0), never back to full |
| Finger scrub 3 min 4K, frame p95 / drag to new picture | 16.7 (50 at 4x) / 235-324 ms (tap-seek) | 16.7 ms, worst 33-50 / 62-114 ms (74-115 at 4x) |
| 3 clips imported (portrait + 1080p + MP3) | ~1 s | 1.06 s |
| Export 1080x1920 30 s 902 frames (hidden after 11 s) | 172 s (5.2 fps) | 127.5 s (7.1 fps); file 11.8 MB (dialog "up to 25.3 MB") |
| ETA shown | "6 min" then "4 min" vs 2:52 | "about 3 minutes" at 4 s (real 2:03), "2 minutes" at 39 s (real 1:25) |
| UI while export hidden: frame p95 / worst / long tasks | 50 / 333 ms / 0 | 16.7 / 117 ms / 0; tap on timeline 129 ms |
| Reload at 20-25 s | silent loss | chip "Resume export 13%" 93 ms after reload; "4 s of video already done are kept"; resumed run 107 s (a full run 127 s) |
| GIF 5 s 480 px 15 fps / PNG still | n/a | 3.7 s, 1.42 MB (est 1.51) / 1.4 s, 280 KB (est 323) |
| Playhead-centred play 4 s: frames over 33 ms (normal / 4x), worst | free playhead | 10 of 522 / 16 of 532, 33 / 100 ms; Pixel 5 6 of 538 |

## Baseline findings: final state
| ID | State | Evidence |
|---|---|---|
| PHONE-1 | fixed | group trim -2 s, long-press reorder (b before a), detach, loop: picture and sound together; undo exact. Ripple trim not re-run (w1 fixed) |
| PHONE-2 | fixed | not re-run (w1: fixed) |
| PHONE-3 | fixed | resume chip and prompt, 107 s resumed vs 127 s fresh, output 11.8 MB, 30 s |
| PHONE-4 | improved, still short | no proxy: 88-62 shown, 197-228 dropped; with proxy 110-175 shown, 116-187 dropped, stalls 2-4 (was up to 24); ladder stays "light". Real-time clock holds, picture is half the frames |
| PHONE-5 | improved | present on a phone: freeze, reverse, loop (Edit > Speed, below the fold), replace, detach/attach, group (touch multi-select), GIF/WebP/APNG/still/ZIP. Freeze is wrong, see FP-1 |
| PHONE-6 | fixed | line fixed at x=225 (Pixel 5 227) while dragging, flinging, playing (4 s: 3.59 s under line vs tc 3:19) and pinching (4.00 to 4.03 and 4.05 s) |
| PHONE-7 | improved | 127 s vs 172 s; ETA closer; dialog still says "changes wait until it finishes" while Hide allows editing (unchanged text) |
| PHONE-8 | fixed | p95 16.7 ms, worst 117 ms |
| PHONE-9 | unchanged | export still warns "1 gap (10 s)" with "Show first gap" (good); import offers no loop/trim |
| PHONE-10 | unchanged | grab zone -20..+8 px (28 px) on a 12 s clip edge, was -16..+16; 1:1 trims: 3 px = 0.30 s, 8 px = 0.83 s, 12 px at 21 pps = 0.57 s, same at 4x |
| PHONE-11 | unchanged | 4K still copied whole ("Saving a copy... 13%"); not re-measured |
| PHONE-12, 13 | not re-run | export dialog still says "MP4 · the sound may not play in some apps" |
| PHONE-14 | unchanged | 844x390: timeline 398x299, picture 141x250, Projects link 85x36 |
| TAB-1 | unchanged | 768x1024: Media panel cuts captions, empty space under timeline, preview 122x217 (`final-tab-768.png`) |
| TAB-2 | unchanged | 1024x768 9:16: preview 137x243, third tile cut |
| TAB-3 | unchanged | Projects link 85x36 at 768, 1024, landscape |
| TAB-4 | pass | scrollWidth = viewport at all 6 sizes; export dialog fits (360x640 and 393 full width, 560 on tablets) |

## M2.1 ops by touch (P4)
Touch multi-select (More > Select several, taps add clips) then Group: works, strip shows Ungroup, group trim keeps sync. Replace: picker with 44 px rows, "That media is shorter than the clip" on the short file, replace + undo ok. Detach: "Detached the sound of 1 clip", undo ok. Reverse: "Its sound is silent while reversed", undo ok. Loop x2: "Later clips moved to follow", 4 clips in sync, undo ok. Keyframe graph (Edit > Video > Keyframe graph): key dragged by finger, readout "0.00 s . 12.9%", undo "keyframe graph edit"; targets 44 px. GIF dialog: chips Kind/Format/Length/Size/Rate, live thumbnail, estimate in large type (`final-phone-gif-dialog.png`).

## New findings
| ID | Sev | Finding | Evidence |
|---|---|---|---|
| FP-1 | P1 | Freeze frame ignores the playhead. Playhead at 5.8 s (phone) or 6.0 / 2.9 s (desktop, keyboard and mouse), clip selected, Speed > Freeze frame: the 2 s hold (0x) is put at the clip START (0:00-0:02), a zero-length "clip-a 0:00-0:00" is left on V1 and A1, the full 12 s clip follows from 0:02. Expected: split at the playhead, hold in the middle. Picture and sound are in sync only because the hold is silent. Reproduced 3 times; undo restores | `final-phone-freeze-wrong.png`, f3/f4/f5 logs |
| FP-2 | P2 | Quality ladder never climbs: after the proxy is ready and 20 s of play it still says "light" (downs 3, ups 0), 116-187 of about 290 frames dropped at normal CPU (W5 reported "ups 2"; container software decode) | p1x logs |
| FP-3 | P2 | Freeze, reverse, loop sit below the fold of the half-height Edit sheet (Speed tab shows presets, field, then needs a scroll) and the sheet leaves one thin timeline strip, so the playhead you freeze at is hardly visible; no strip button for them | `final-phone-speed-sheet.png` |
| FP-4 | P2 | A finger drag starting 15 px inside the left edge of a selected 12 s clip trims its start by 12 s (clip left at 1 frame, 0:00.03); the trim zone reaches about 20 px inside a 117 px clip | g3 log |
| FP-5 | P2 | 4x CPU, 4K without proxy: 35 of 595 frames over 33 ms and a 700 ms stall in one run (3 and 150 ms in another); noisy because other audits shared the CPU | p1b, p1x logs |
| FP-6 | P2 | Save after the 4K import stays in "saving" 4.8 s (1.2 s baseline) while the proxy builds; the page must stay open | p1.js log |
| FP-7 | P3 | 4K clip name overlaps its length ("mp4 3:00" garbled) and the timecode chip and the loop button are clipped at the picture's bottom edge | `final-phone-4k-proxy.png` |
| FP-8 | P3 | Edit sheet: the "Audio" tab label sits lower than "Video"/"Speed"; the close X overlaps the tab bar | `final-phone-speed-sheet.png` |
| FP-9 | P3 | After grouping two clips the selection text says "1 clip + linked audio" | g1 log |
| FP-10 | P3 | Group move by touch not verified: a drag on a selected clip near the visible end did nothing in 3 tries (no zoom-out room to hop a neighbour); only long-press reorder of one clip was confirmed | g2/g3 logs |

Not covered: real-device speeds, a 4K export, 4x export to completion, Pixel 5 export, ripple trim and reload of the MP3 (w1 fixed), PHONE-11/13, group move by touch.

**P0: 0, P1: 1**
