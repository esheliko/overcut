# M2.1 baseline journeys: formats, VFR, reliability, export

Setup: built app (vite preview, localhost:4300, COOP/COEP) driven by Playwright's bundled Chromium (4 vCPU container, software encode), 1280x800, fresh profile per file, 2026-11-30. Media facts from ffprobe. **Container Chromium: H.264, VP9, AV1, Opus, AAC decode OK; HEVC decode NO (`VideoDecoder.isConfigSupported` false); AAC encode NO.** Audible output and hardware paths were not testable headless; "sound" below means the A1 clip and waveform exist and the playhead runs.

## F1 Format matrix (import one by one into an empty project)
| File (ffprobe) | Accepted | Poster | Plays (tc advances, picture changes) | Sound | Duration shown vs ffprobe | Import time |
|---|---|---|---|---|---|---|
| clip-a-1080p30.mp4 (H.264/AAC, 12 s) | yes | yes | yes | A1 + waveform | 12 s = 12 s | 0.5 s |
| vfr-720p.mp4 (H.264/AAC, 10 s, avg 18.9 fps) | yes | yes | yes | A1 + waveform | 10 s = 10 s | 1.4 s |
| hevc-1080p.mp4 (HEVC, 5 s) | **no** (container lacks HEVC) | red card, no picture | n/a | n/a | n/a | 0.4 s to reject |
| clip.mkv (VP9/Opus, 5.008 s) | yes | yes | yes | A1 + waveform | 5:01 = 5.008 s | 0.9 s |
| prores.mov (ProRes, 3 s) | **no** (no ProRes decoder in browsers) | red card | n/a | n/a | n/a | 0.4 s to reject |
| anim.gif (2 s, 10 fps) | yes, as a still | yes | picture never changes (canvas bytes identical over 1.7 s) | none | **5 s vs 2 s** | 0.3 s |
| music-30s.mp3 (30.04 s) | yes | none (audio card) | yes (tc runs) | A1 + waveform | 30:02 = 30.04 s | 0.3 s |
| photo-2400x1600.jpg | yes | yes | n/a | none | 5 s default still | 0.4 s |
| portrait-1080x1920.mp4 (8 s) | yes | yes | yes | n/a (no audio) | 8 s = 8 s | 0.3 s |
| long-4k30-3min.mp4 (511 MB, extra) | yes | yes | not played | A1 | 3:00 = 180 s | 1.8 s, then "Saving a copy... 55%" in background |

Rejection text, exact. Card headline (always visible, truncated in the card): `Can't read hevc-1080p.mp4. It may be damaged, or MP4 isn't supported yet.` and `Can't read prores.mov. It may be damaged, or MOV isn't supported yet.` Behind a collapsed "Details" link: `This device cannot decode H.265 (HEVC) video (hvc1.1.6.L120.90). Convert the file to H.264/AAC, or open it on a device that supports H.265 (HEVC). Works everywhere: MP4 or MOV with H.264, WebM with VP9, M4A audio, JPG, PNG and WebP images.` and `This device cannot decode apch video (apch). Convert the file to H.264/AAC, ...`. The headline names the container (which works fine) and says "damaged"; the true reason is only in Details.

## F2 VFR (vfr-720p.mp4: frames 30 fps to 4.967 s, a 3.03 s gap with no frames, then ~15 to 30 fps to 9.967 s; burned-in pts and frame number)
- Duration right: 10:00 on the timeline, matches the container; project set to 1280x720 30 fps.
- Gap handled as a hold: frame 149 (4.967) stays on screen at timeline 5:00 to 7:29, frame 150 appears exactly at 8:00, 151 at 8:01. Matches the file's own timestamps.
- Frame stepping at 4:16-4:27 (30 fps grid, source has a frame on every 1/30 s): 4:17, 4:20, 4:23, 4:26 show the previous frame (every third step repeats a picture, so the picture can trail the timecode by one frame). Evidence: `img/fmt-vfr-step-frames.png`.
- Export (MP4 H.264+Opus, 70 s to make): length 10.000 s (ffprobe), 30 fps CFR, A and V both 10.000 s. Frames in the file: t=4.9 s shows frame 147, 5.0 and 6.0 and 7.9 show 149 (hold), 8.0 shows 150, 9.0 shows 169, 9.9 shows 186: same as the source. Evidence: `img/fmt-vfr-export-frames.png`. Audio offset was checked by duration only (no tone fixture), so audio sync is NOT proven.

## F3 Reliability
- **Reload during import:** a 511 MB 4K clip returns in 1.8 s and is placed on the timeline while a background copy runs ("Saving a copy... 55%"). Reloading then leaves the 3:00 clip on the timeline with media offline: card "File not found on this device", broken poster icon, preview "Media missing / Choose file", toasts "1 file is missing / Choose files..." and "Recovered unsaved changes / Undo recovery". No project data lost; the file must be picked again (511 MB). Evidence: `img/fmt-reload-mid-import.png`. A reload 150 ms into a small import left an empty bin and no project (nothing to lose).
- **Relink:** "Choose file" works (card, preview and toast entry points). A wrong file (clip-b) is refused: `That file does not match. Choose the original file again.`; the right file restores `3:00 ... On the timeline`. Evidence: `img/fmt-wrong-relink.png`. Moving a file on disk could not be simulated (media is copied into OPFS); the offline state above is the only reachable one.
- **Export cannot start (no VideoEncoder, simulated):** the dialog opens with no Export button, text `This browser can't create video files. Open OverCut in a recent Chrome, Edge or Safari to export.`
- **Export fails mid-way (encoder construction throws, simulated):** `Export didn't finish. The video encoder stopped unexpectedly. Try again, or pick a smaller size or another format.` with Try again, Change settings, and a "Technical details" block (code, stage, encoder config, stack, 4 attempts). No Copy button in the dialog (text is selectable only). The app-wide error screen has "Copy diagnostics report" (docs/features/error-screen.md), not triggered here. Evidence: `img/fmt-export-fail-crash.png`.

## F4 Export formats (5 s clip.mkv, 1280x720; "Save" is a second click after "Your video is ready")
Offered: MP4, WebM (VP9), WebM (AV1); resolution: same or 480p; fps: same, 25, 24; quality: High, Medium, Low; presets Original, YouTube, TikTok, X, WhatsApp, Discord, Small file. Evidence: `img/fmt-export-dialog.png`, `img/fmt-export-advanced.png`.
| Format | Make time | Size | ffprobe |
|---|---|---|---|
| MP4 | 35 s | 1.84 MB | H.264 High 1280x720 30 fps + **Opus** 48 kHz stereo, 5.033 s |
| WebM VP9 | 24 s | 1.09 MB | VP9 30 fps + Opus, 5.033 s |
| WebM AV1 | 30 s | 1.05 MB | AV1 30 fps + Opus, 5.033 s |
Length 5.033 s is 151 frames for a 5.008 s source (one frame over). MP4 carries Opus because this Chromium cannot encode AAC; the app says so before export (`MP4 · the sound may not play in some apps`). Export speed here is 4.7x to 7x slower than real time in software on 4 vCPU; not a device measurement.

## Findings
| ID | Journey | Finding | Sev | Evidence |
|---|---|---|---|---|
| FMT-1 | F1 | Unsupported codec headline is misleading: names the container ("MP4/MOV isn't supported yet", both work) and suggests damage; the real cause (H.265, ProRes) is behind a collapsed Details link and the card clips the text. App handling, not container. | P1 | img/fmt-hevc-rejected.png |
| FMT-2 | F1 | ProRes message says "decode apch video (apch)": a fourcc, not "ProRes 422 HQ"; advice is only "convert to H.264/AAC", no way to do that in the app | P2 | f1 text above |
| FMT-3 | F1 | Animated GIF imports as a 5 s still (source 2 s animated); no message | P2 | img/fmt-gif-still.png |
| FMT-4 | F3 | Reload while the background copy of a big file runs turns the clip into missing media (full re-pick of 511 MB, broken poster icon); no warning before reload or during the copy that leaving loses it | P1 | img/fmt-reload-mid-import.png |
| FMT-5 | F2 | Frame step on a VFR clip repeats a picture every third step (1 frame trailing) in the 30 fps part; gap hold and post-gap frames are exact | P2 | img/fmt-vfr-step-frames.png |
| FMT-6 | F3 | Export failure details have no Copy button; report path is only the app-wide crash screen | P2 | img/fmt-export-fail-crash.png |
| FMT-7 | F4 | Export of 5 s 720p takes 24-35 s (10 s VFR: 70 s) in software; not measured on hardware, no progress timing captured | P2 | n/a |
| FMT-8 | F4 | Default MP4 option carries "sound may not play in some apps" (container Chromium has no AAC encoder; honest, but the warning sits in the format label of the default) | P3 | img/fmt-export-advanced.png |
| FMT-9 | F4 | Resolution list is only project size or 480p; no 1080p/4K upscale or 60 fps choice | P3 | img/fmt-export-advanced.png |
| FMT-10 | F1/F2 | Missing (planned M2.1): format support matrix and clear per-format messages (T1-08); VFR-to-CFR policy and pts table (T1-03) | P1 | n/a |
| FMT-11 | F4 | Missing (planned M2.1): GIF, animated WebP, APNG, still, image sequence export (T1-07) | P1 | n/a |
| FMT-12 | F3 | Missing (planned M2.1): export queue and resume (T1-05, T1-06); proxies for heavy media (T1-01) | P1 | n/a |
| FMT-13 | F3 | Works (keep): relink refuses a wrong file with a clear sentence; export failure shows plain cause plus Try again / Change settings; no-encoder case blocks export up front with a clear message | info | img/fmt-wrong-relink.png |
