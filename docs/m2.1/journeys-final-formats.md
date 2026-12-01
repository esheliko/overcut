# M2.1 final journey audit: formats, VFR, reliability, export

**Setup.** Main at ab79c4c (#305), built app on :4300 (COOP/COEP), Playwright Chromium headless, fresh profile per file, no stored data, 1280x800; phone 390x844 touch (DSF 2) for messages. Container: 4 vCPU, no GPU, H.264/VP9/AV1/Opus/AAC decode OK, **no HEVC, no AAC encode**: where a result depends on that it is marked "container". Facts from ffprobe/Pillow and byte-level WebP/APNG reads. Sound = A1 clip present and playhead runs (not audible). Extra fixtures made with ffmpeg for the ADR 0004 rows (AVI, TS, FLV, FLAC, Ogg, WAV, M4A, AV1, MPEG-4 Part 2, MJPEG, AC-3, VP8/Vorbis, PNG/WebP/BMP/AVIF/TIFF/SVG, fragmented MP4, garbage/truncated/empty files, a .txt). Not testable: real HEIC (a synthetic header was used), WMV, AIFF, DNxHD, DV, E-AC-3, ALAC, a real folder picker (stubbed with an OPFS handle, as the smoke test does). Single runs. Scripts: `scratchpad/final-formats/`.

## F1 format matrix (import into an empty project; time = to card/clip)
| File (ffprobe) | ADR 0004 row | Result | Plays / sound | Duration vs ffprobe |
|---|---|---|---|---|
| clip-a 1080p30 H.264/AAC | yes | accepted 0.4 s | plays, A1 | 12 s = 12 s |
| vfr-720p.mp4, t-ok.mov, t-frag.mp4, t-av1.mp4, t-vp8.webm (Vorbis), clip.mkv VP9/Opus, t-ok.mkv | yes | accepted 0.3-0.5 s | play, A1 | 3.08 = 3.083, 5:01 = 5.008, rest exact |
| music-30s.mp3, t-a.wav, t-a.m4a | yes | accepted | A1, tc runs | 30:02 = 30.04 |
| photo jpg, png, webp, bmp, avif; portrait mp4 | yes | accepted | still 5 s / plays | 8 s = 8 s |
| anim.gif | still + note | accepted as a still, toast `anim.gif is an animated GIF. It comes in as a still picture (its first frame).` | canvas static | 5 s vs 2 s |
| hevc-1080p.mp4 (container) | device | refused | n/a | n/a |
| prores.mov | no, named | refused | n/a | n/a |
| t-avi / t-ts / t.flv | no | `OverCut can't open AVI files yet. Convert it to H.264 (MP4), then import that.` (same for MPEG-TS, FLV) | n/a | n/a |
| t-a.flac / t-a.ogg | no | `OverCut can't open FLAC files yet. Convert it to AAC (M4A) or WAV, then import that.` (Ogg same) | n/a | n/a |
| t-mpeg4.mp4 / t-mjpeg.mov | no, named | `This video uses MPEG-4 Part 2 (Motion JPEG), which this browser can't play. Open it in the OverCut desktop app, or convert it to H.264 (MP4).` | n/a | n/a |
| t-ac3.mp4 (H.264 + AC-3) | no, named | whole file refused: `The sound in this file uses Dolby Digital (AC-3), which this browser can't play. Open it in the OverCut desktop app, or convert it to AAC (M4A) or WAV.` | n/a | n/a |
| t-p.tiff / t-s.svg / HEIC header | no | `This picture is TIFF, which this browser can't open. Open it in Safari, or convert it to JPG or PNG.` / `OverCut can't open SVG files yet. Convert it to PNG, then import that.` / same as TIFF with HEIC | n/a | n/a |
| garbage / truncated / empty .mp4, .txt | invalid | `Can't read t-garbage.mp4. It may be damaged, or MP4 isn't supported yet.` / `...It may be damaged or not really a MP4 file.` / `t-notes.txt is not a video, audio or image file, so it was skipped.` | n/a | n/a |
Refusal texts exact: HEVC `This video uses H.265 (HEVC), which this browser can't play. Open it in Chrome on Windows, Mac or Android, or convert it to H.264 (MP4).`; ProRes `This video uses ProRes 422 HQ, which this browser can't play. Open it in the OverCut desktop app, or convert it to H.264 (MP4).` Every refusal names the format and gives a next step, is never clipped (desktop card, 390 px Media sheet, card height = content height), 0 px horizontal overflow, 0.3-0.4 s to reject. A mixed batch (good + HEVC + AVI + AC-3 + txt) imports the good file and lists each refusal. Rows checked: every Containers/Codecs/Image row except those listed untestable; all match the ADR text. Evidence: `img/final-fmt-hevc-desktop.png`, `final-fmt-phone-refusal.png`, `final-fmt-mixed-import.png`.

## F2 VFR (vfr-720p.mp4: 30 fps to 4.967 s, gap, 8.000 s on; 188 frames, avg 18.9 fps)
- Timeline 10:00 = container; project 1280x720 30 fps. Frame stepping vs the file's pts table: **0 of 62 steps differ** (4:00-5:00, across the gap 4:24-5:10, 8:00-9:02) when the picture is given 700 ms; with 280 ms, 3 of 30 steps showed the new picture late (software decode, see FF-4).
- Export MP4 (40 s): 10.000 s, 300 frames 30 fps CFR, Opus 10.000 s; frames: 4.9 s = frame 147, 5.0-7.9 s hold frame 149 (4.967), 8.0 s = frame 150 (pixel-identical to source), 9.0 s and 9.9 s match. **Audio offset vs source by cross-correlation: 0.0 ms.** Size 2.67 MB vs estimate "up to 3.85 MB".

## F3 reliability
- **Reload during 511 MB import:** at 1 s and 5 s (copy 69%): "leave page?" prompt, back in 0.3 s, clip on the timeline, plays, OPFS copy finishes at 511,303,400 bytes (identical), proxy restarts; no "missing" text. At 150 ms ("Reading...", nothing placed yet): no prompt, bin and project empty, silent (FF-3).
- **Relink** (copy wiped): "File not found on this device / Choose file"; wrong file `That file does not match. Choose the original file again.`; right file restores 3:00, plays.
- **Export failure** (simulated encoder crash): `Export didn't finish. The video encoder stopped unexpectedly. Try again, or pick a smaller size or another format.`, Try again, Change settings, Technical details, **Copy crash report** (3.1 KB JSON, cause + encoder config, no file name). No-encoder case: unchanged from baseline (not re-run). `img/final-fmt-export-fail-copy.png`.
- **Crash screen** (`?e2e&force-error`): Reload, "Include file names" (off), Copy crash report (1.4 KB), Save crash report (downloads `overcut-crash-<time>.json`, 1.4 KB, valid JSON). Menu > Privacy: Copy works. **0 requests after load (all three).** Headless caveat: with the native save picker present the Save click produced no download; with `showSaveFilePicker` removed it downloads. `img/final-fmt-crash-screen.png`.
- **Collect media** (Menu > Collect media...; Chromium File System Access, picker stubbed with an OPFS directory): dialog default "Keep files where they are"; "Copy every file into one folder": "3 files, 964 KB", space note, Done `Copied 3 files into Collected. The project now uses the copies. Undo puts the old links back.`; the 3 files in the folder are byte-identical in size. Not offered at 390 px touch (no folder write on phones; by design). `img/final-fmt-collect.png`.

## F4 exports (5 s clip.mkv, 1280x720; make time includes the live preview; ffprobe/Pillow)
| Format | Make | Size (estimate) | Check |
|---|---|---|---|
| MP4 H.264+Opus (container) | 14 s | 1.84 MB (<=1.94) | 1280x720 30 fps, 151 frames, 5.033 s, audio 5.033 s |
| WebM VP9 / AV1 | 17 / 17.5 s | 1.07 (1.48) / 1.05 (1.2) MB | 151 frames, 5.033 s, Opus |
| GIF (480x270, 15 fps) | 3.1 s | 1.63 (1.62) MB | 76 frames, 5.07 s, loops forever |
| Animated WebP / APNG (720x406, 30 fps) | 9.7 / 8.1 s | 1.71 (1.55) / 10.2 (11.9) MB | 151 frames, 5.033 s, loop forever |
| Still PNG / JPEG / WebP | 0.6 s | 137 (187) / 61.2 (61.1) / 36.8 (27.9) KB | 1280x720, correct type and extension |
| Sequence PNG / JPEG (zip) | 21 / 15 s | 21.1 (29.2) / 9.1 (9.07) MB | 151 files `frame_00001..00151`, 1280x720 |
Estimates are within 40% everywhere (baseline PNG sequence was 11x off).

## Baseline findings: final state
| ID | State | Evidence |
|---|---|---|
| FMT-1 | fixed | headline now names the real cause and next step, full text on desktop and phone; residual FF-2 |
| FMT-2 | improved | headline says "ProRes 422 HQ"; Details still say "apch video (apch)" (FF-5) |
| FMT-3 | improved | toast explains still; still is 5 s, source 2 s, not animated (as the matrix says) |
| FMT-4 | fixed | prompt, clip back, copy completes; only the first ~0.3 s is unprotected (FF-3) |
| FMT-5 | fixed | 0 of 62 steps differ |
| FMT-6 | fixed | Copy crash report in export failure and crash screen, Save works |
| FMT-7 | improved | MP4 14 s (was 35), WebM 17 s (24), AV1 17.5 s (30), VFR 40 s (70); still software, no device measure |
| FMT-8 | unchanged | MP4 label still `the sound may not play in some apps` (container has no AAC encode) |
| FMT-9 | unchanged | video size 1280x720/854x480, fps same/25/24; picture tab offers 320-1280 and 10-30 fps |
| FMT-10 / 11 / 12 | fixed | matrix messages, GIF/WebP/APNG/still/sequence, queue/resume/proxies (proxy builds seen; queue not re-run) |
| FMT-13 | kept | wrong-file relink sentence, export failure plain cause + Try again |

## New findings
| ID | Sev | Finding | Evidence |
|---|---|---|---|
| FF-1 | P2 | A playable H.264 video with an AC-3 track is refused whole; the video could come in muted with a note (CapCut would). E-AC-3/ALAC untested | t-ac3.mp4 |
| FF-2 | P3 | Garbage file named .mp4 still says `MP4 isn't supported yet` (container blamed); truncated/empty say `a MP4` and give no next step (re-download/re-export) | t-garbage/t-trunc |
| FF-3 | P3 | Reload in the first ~0.3 s of a large import ("Reading...") drops it silently: no prompt, nothing left | f3a |
| FF-4 | P3 | Step-forward picture can arrive over 280 ms late in software decode (3 of 30 steps); correct after 700 ms | f2 |
| FF-5 | P3 | ProRes Details text still shows the fourcc: `cannot decode apch video (apch)... a device that supports apch` | card Details |
| FF-6 | P3 | Refused cards sort above the imported clip; at 1280x800 the bin shows two cards and the good clip is below the fold | img/final-fmt-mixed-import.png |
| FF-7 | P3 | Exports run one frame over (5.033 s for 5.008 s; GIF 5.07 s); WebP/APNG default to 720x406 while GIF defaults to 480x270 | ffprobe |

Exit criterion "formats outside the support matrix get a clear message": **met** for every tested row.

P0: 0, P1: 0
