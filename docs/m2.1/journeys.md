# M2.1 journeys: baseline audit (lane 0)

Run 2026-11-30 (IST) against `main` at `aec2bd1` (built locally, served with `vite preview`). Three Sonnet auditors, r16 method (`docs/m2/ux-r16-brief.md`), real media made with ffmpeg: 1080p30 clips with sound, a 3 min 4K30 H.264 clip (511 MB), a 1080x1920 clip, a VFR 720p clip, HEVC, VP9/Opus MKV, ProRes, an animated GIF, an MP3 and a photo. **All numbers are container numbers** (4 vCPU, no GPU, software decode and encode, emulated phones), not device proofs.

| Persona | File | P0 | P1 | P2 | P3 |
|---|---|---|---|---|---|
| Desktop power user (1440x900, 1920x1080) | [journeys-desktop.md](journeys-desktop.md) | 0 | 5 | 5 | 4 |
| Phone thumbs (iPhone 13, Pixel 5, 360x640, landscape) and tablet (1024x768, 768x1024) | [journeys-phone.md](journeys-phone.md) | 1 | 5 | 8 | 4 |
| Formats, VFR, reliability, first-time user (1280x800) | [journeys-formats.md](journeys-formats.md) | 0 | 5 | 5 | 2 |

## The baseline in one paragraph
Import is fast (a 511 MB 4K clip reaches the timeline in 0.6-1.8 s), and the timeline UI holds 58-60 fps even on a 30 min 4K project, with no stutter when editing during playback. The weak step is **heavy media**: 4K plays at about 6 fps on desktop (78% dropped) and scrubs in 0.6-0.9 s, with no proxy offer and no visible warning. **Exports are fragile**: a reload loses the job silently, there is no queue, and only MP4 and WebM are offered. **Formats outside the support matrix** get a misleading message that blames the container and suggests the file is damaged. One **P0**: a ripple trim with Magnetic on leaves the linked sound behind. Two **reliability P1s**: a file still being copied, or a small MP3, can come back as "missing" after a reload.

## The journeys the final audit repeats
D1 heavy import, D2 4K playback and a 30 min project, D3 edit during play, D4 export plus a second export plus a reload mid-export, D5 export formats, D6 the M2.1 editing ops, D7 the round-16 leftovers; P1 heavy media on a phone at 4x CPU, P2 vertical social edit and export, P3 the phone playhead (#250), P4 the M2.1 ops on a phone, P5 tablets; F1 the format matrix, F2 VFR sync and export, F3 reloads, relink and export failure, F4 every export format checked with ffprobe.

## Findings -> ledger
Every P0/P1 and every real P2 is a row in [LEDGER.md](LEDGER.md). "Missing (planned M2.1)" findings map to the existing T-rows and are not repeated.
