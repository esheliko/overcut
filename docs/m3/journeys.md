# M3 journeys: baseline audit (lane 0)

Run 2026-12-04 (IST) against `main`/`m3` at `9a2291b` (built locally, served with `vite preview`). Two Sonnet auditors, r16 method (`docs/m2/ux-r16-brief.md`). **Container numbers** (no GPU, software decode and encode, emulated phones); the voice track is synthetic (no TTS installed).

| Persona | File | P0 | P1 | P2 | P3 | Missing (planned M3) |
|---|---|---|---|---|---|---|
| Desktop power user (1440x900, 1920x1080), keyboard-only, first-time user (1280x800) | [journeys-desktop.md](journeys-desktop.md) | 0 | 0 | 5 | 5 | 9 |
| Phone thumbs (iPhone 13, Pixel 5, 360x640, 320x568, 4x CPU) and tablet (1024x768, 768x1024) | [journeys-phone.md](journeys-phone.md) | 0 | 2 | 7 | 2 | 10 |

## The baseline in one paragraph
Clip volume (0-200%) and fades work and measure correctly in the export (25% gives -11.3 dB), and track mute/solo exist. Everything else M3 is about is **missing**: text, captions, subtitles (an `.srt` is refused as "not a video, audio or image file"), a mixer with gain and meters, loudness targets, ducking, noise reduction, voice-over, onboarding. The first-time task "add a caption saying Hello" cannot be finished. On phones, volume and fades sit below the fold of the Edit sheet (P1), and the export's **Opus-in-MP4** sound may play silent in QuickTime/iOS apps; the warning is cut off at 360 px (P1). Keyboard: axe reports 0 violations, but Mute/Solo are painted on the canvas and cannot be reached by Tab (blocks the A11Y exit criterion). The test export landed at -13.9 LUFS by accident; nothing aims for a target.

## The journeys the final audit repeats
D1 talking head + music balance + loudness, D2 title + captions + subtitles, D3 keyboard-only import/trim/music/export, F1 first-time "shorter, music, caption Hello, save" (stopwatch + clicks); P1 vertical social edit with music under voice, P2 title + captions on a phone, P3 voice-over on a phone, T1 tablet music-under-voice.

## Findings -> ledger
Every P1 and real P2 is a row in [LEDGER.md](LEDGER.md); "missing" items map to the existing T-rows.
