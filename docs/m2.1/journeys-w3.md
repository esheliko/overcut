# M2.1 wave 2+3 re-audit: proxies, export queue, detach/attach, VFR, format messages, GIF/still export

**Setup.** Main at 5ec3844 (#283 VFR, #284 detach/attach + reorder, #286 export queue, #287 quality ladder + playhead-first proxy + E3, #288 format matrix, #289 GIF/WebP/APNG/still/sequence), built app on :4300 (COOP/COEP), same method and media as `journeys-desktop/phone/formats/w1.md`. **Container: 4 vCPU, 16 GB, no GPU (SwiftShader), software H.264 decode/encode, no HEVC.** Desktop 1440x900 DSF 1; phone = iPhone 13 emulation with 4x CPU throttle. Single runs. Sound sync judged from the timeline clip list (start/end of picture and sound), not by ear. Outputs checked with ffprobe, Pillow and a byte-level read of WebP/APNG/GIF headers (ffprobe cannot decode animated WebP).

## Before / after
| Journey | Metric | Baseline | W1 | Now |
|---|---|---|---|---|
| D1 | proxy of the 3 min 4K clip (idle) | none | 278 s + 25 s scrub prep | **34 s** (48 MB), "Preparing smooth scrubbing" until about 60 s; phone 4x: 29 s |
| D1 | 511 MB copy | about 10 s | about 6 s | about 5 s |
| D2 | play 10 s, proxy NOT ready | 64 shown, 223 dropped, 56 stalls, worst 211 ms | 69 / 223 / 65 | 149 / 138 / 0 stalls, worst 132 ms; ladder steps full to light in 3 downs |
| D2 | play 10 s, proxy ready (idle build) | same as above | 261 / 35 / 4, worst 56 ms | 298 / 1 / 1, worst 37 ms (page 60.1 fps, p95 19.4 ms, 0 long tasks) |
| D2 | scrub, 5 ruler clicks | 0.6-0.9 s | 73-96 ms | before proxy 0.4-1.4 s; with proxy 23-62 ms |
| D2 | user plays right after import (proxy build competes) | n/a | n/a | build stalls at 0%, ends at 2% with a 1.1 MB stub: play 170 / 125, scrub 185-297 ms (W3-1) |
| D4 | second export while one runs | impossible | waits, invisible | chip "Exporting 8% · 1 waiting", toast "Added to the export queue (2nd)", "Exports" panel with Pause/Cancel and Resume/Remove |
| D4 | Pause | n/a | n/a | "Pausing after the current part…" for 16 s, lands at 33% (4 s part); the next export starts by itself; Resume re-queues it |
| D4 | reload at 40% (queue of 2) | job lost | prompt, "Resume export 33%", resume 86 s vs 60 fresh | prompt, back in 0.25 s, chip "Resume export 33%", both jobs "Paused at 33%", "4 s of video already done are kept"; resume starts at 33%, rest done in 28 s; file 12.000 s, 360 frames, audio 12.000 s |
| D4 | ETA | "38 s left" at 68%, real 75 s | "3 min" at 3%, real 60 s | "Working out the time left…", then "about 58 s" at 9% (real about 55 s); resumed "about 24 s" at 36% (real 25 s) |
| D5 | formats offered | MP4, WebM, WebM AV1 | same | + GIF & pictures tab: GIF, animated WebP, APNG, PNG/JPEG/WebP still, PNG/JPEG sequence (no audio-only) |
| D6 | detach, move, attach; reorder | no detach; PHONE-1 desync | n/a | see below, all in sync |
| F1 | HEVC / ProRes refusal | "MP4 isn't supported yet", "damaged", cause hidden | n/a | cause and next step in the card, not clipped on desktop |
| F2 | VFR frame step across the rate change | picture repeated every 3rd step | n/a | 0 of 64 steps differ from the file's frame table (gap hold exact) |
| P1 | 4K play 10 s, 4x CPU, no proxy | 19 frames over 33 ms, 450 ms worst, 15 long tasks | 69 / 223 / 65 (no throttle) | 101 / 188 / 1, 4 frames over 33 ms, worst 167 ms, 3 long tasks |
| P1 | same, proxy ready, 4x CPU | n/m | 163 / 135 / 12, 0 long tasks, worst 16.7 ms | 186 / 107 / 3, 1 frame over 33 ms (50 ms), 1 long task 52 ms; ladder still "light" |
| E3 | /diagnostics "Heavy-media check (E3)" | n/a | n/a | desktop 60 s: "2 target(s) missed" (laptop tier: 55.97% dropped vs 1%, jump p50 72 ms vs 50; edit p95 0.74 ms and memory 9.5 MB pass). Phone tier at 4x: 85 s, "1 target(s) missed" (58% dropped; jump p50 70.9 ms vs 80 passes). Details line: 516 shown, 656 dropped, exact picture after jump p50 262 ms, sound gaps 0, quality light (down 3, up 0) |

**Export of a 2 s range** (clip-a, 1080p30, 62 source frames; make time, size, ffprobe):
| Format | Time | Size | Check |
|---|---|---|---|
| MP4 | 15 s | 1.72 MB | H.264 1920x1080 30 fps, 63 frames, 2.100 s, Opus 2.100 s |
| WebM VP9 | 15 s | 0.92 MB | 63 frames, Opus |
| GIF (default 480x270, 15 fps) | 1.6 s | 538 KB | 30 frames, 2.000 s, loops forever |
| Animated WebP (720x406) | 5.2 s | 683 KB | 60 frames, 2000 ms, loop 0 |
| APNG (720x406) | 4.2 s | 3.85 MB | 60 frames, 2.000 s, plays 0 (forever) |
| PNG / JPEG / WebP still | 0.6 s each | 280 / 107 / 70 KB | 1920x1080, the playhead frame |
| PNG / JPEG sequence | 18.9 / 14.4 s | 17.5 / 6.6 MB zip | 60 frames `frame_00001` to `00060` |
D6 (desktop): "Detach audio" (menu, Ctrl+Shift+S) then moving clip-b's sound +4 s moves only the sound (16-28 s, picture 12-24 s); selecting both and "Attach audio" snaps the sound back to 12-24 s. Drag-reorder of clip-a by +300, +450, +600 px: picture and sound moved together every time (`clip-b 0-12 | clip-a 12-24`; with the portrait clip between, `clip-a` picture and sound both 20-32 s). Undo restores. Images: `w3-desktop-reorder-sync.png`.

## Baseline and W1 findings: state
| ID | State | Evidence |
|---|---|---|
| DESK-1 | improved | smooth once the proxy is ready (298/1, scrub 23-62 ms) and 34 s instead of 278 s; before it, 149/138 dropped vs 64/223; but see W3-1 |
| DESK-3 | fixed | queue chip, toast and panel (`w3-desktop-queue-panel.png`) |
| DESK-4 | fixed | prompt, resume chip, resumes at 33% not 0 |
| DESK-5 | fixed | 7 new formats work and verify; audio-only still absent |
| DESK-6 | partly | detach/attach exist and work; freeze, reverse, group, replace not re-checked |
| DESK-7, W1-4 | improved | no early guess; mid-job ETAs within a few seconds |
| DESK-8 | unchanged | dialog still says changes wait until it finishes; edits during export not tried |
| DESK-9 | unchanged | 4K first clip still sets the project to 3840x2160 (`w3-desktop-proxy-interrupted.png`) |
| DESK-15 | improved | "lighter copy" toggle and storage line; a "Full quality" chip appears for heavy media |
| PHONE-1 | fixed | reorder, detach/attach keep picture and sound together (desktop); W1 covered phone ripple/roll/slide |
| PHONE-4 | improved | 4x, no proxy 101/188 vs 69/223 (w1) and 450 ms worst frame down to 167 ms; with proxy 186/107 vs 163/135; still not smooth |
| FMT-1, FMT-2 | fixed | exact texts below |
| FMT-3 | improved | toast "anim.gif is an animated GIF. It comes in as a still picture (its first frame)."; still 5 s long (source 2 s) |
| FMT-5 | fixed | 64 steps incl. 4:09-4:29 and 8:18-9:18: shown picture changes exactly where the source has a frame |
| FMT-7 | unchanged | 2 s 1080p MP4 15 s (7.5x real time), software |
| FMT-8, FMT-9 | unchanged | MP4 label still "the sound may not play in some apps"; video size list 1080/720/480, fps 30/25/24 (GIF/picture tab goes to 1080p, 30 fps) |
| FMT-10, FMT-11, FMT-12 | fixed | refusal messages, GIF/still/sequence, queue/resume/proxy |
| W1-1 | improved | 34 s idle vs 278 s |
| W1-2 | fixed | resume starts at 33%, remainder 28 s |
| W1-3 | fixed | "1 waiting", panel |
| W1-5, W1-6, DESK-2, DESK-10..14, FMT-6, FMT-13 | not re-run | |

Refusal texts (exact, shown in the bin card and as a toast): `This video uses H.265 (HEVC), which this browser can't play. Open it in Chrome on Windows, Mac or Android, or convert it to H.264 (MP4).` and `This video uses ProRes 422 HQ, which this browser can't play. Open it in the OverCut desktop app, or convert it to H.264 (MP4).` Desktop card: full text, no clipping (`w3-desktop-refusal.png`). Import matrix: H.264, VFR, MKV VP9, GIF (still), MP3, JPG, portrait all accepted in 0.3-0.8 s.

## New findings
| ID | Sev | Finding | Evidence |
|---|---|---|---|
| W3-1 | P1 | If the user presses Play (or scrubs) in the first seconds after import, the proxy build is starved at 0%, then ends at about 2% with 1.1 MB: the bin shows "Lighter copies for editing: 1.1 MB", the per-clip "lighter copy" toggle disappears and nothing offers a retry. The 4K clip then plays like unproxied (170 shown, 125 dropped, scrub 185-297 ms). Idle import gets the full 48 MB in 34 s. Reload retry not tried | `w3-desktop-proxy-interrupted.png` vs `w3-desktop-proxy-done.png`; x3 and d1 logs |
| W3-2 | P2 | Pause waits for the end of a 4 s part: 16 s of "Pausing after the current part…" at 1080p software. The two queue rows are both called "Export", Resume/Remove are icon-only, so with two similar jobs you cannot tell which is which | `w3-desktop-queue-panel.png` |
| W3-3 | P2 | E3 and the ladder in the container: E3 misses 2 targets (56% dropped) and the ladder ends on "light" even on a phone-tier run with the proxy ready (down 3, up 0). Real-device numbers are unmeasured | `w3-desktop-e3-result.png` |
| W3-4 | P3 | Size estimates are far too high for pictures: PNG sequence "About 199 MB" vs 17.5 MB, APNG 28.1 vs 3.85 MB, PNG still 3.32 MB vs 280 KB, GIF 2.14 vs 0.54 MB (MP4/WebM within 35%) | `w3-desktop-gif-pictures.png`, e2 log |
| W3-5 | P3 | GIF & pictures dialog: four native selects, a mostly empty dialog, default length "5 s from the playhead"; length is 2/5/10 s or the whole edit, no in/out range | `w3-desktop-gif-pictures.png` |
| W3-6 | P3 | Phone Media sheet: the refusal card's last line and "Details" sit under the bottom tab bar, text cut at "H.264 (MP4" (the toast above shows it in full) | `w3-phone-refusal.png` |
| W3-7 | P3 | E3 copy says "about 2 to 3 minutes", it took 60 s (desktop) and 85 s (phone 4x); the "Full quality" chip has no pressed state, so it reads as a status, not a toggle | e3 logs, `w3-desktop-proxy-done.png` |

No new P0. One new P1 (W3-1). Not covered: real-device speeds, the 4K export, edits during export, reload retry of an interrupted proxy, phone export of GIF/stills, audible A/V sync.
