# Feature: voice-over recording (M3 T2-05, PM-10 mic only)

## Behaviour
- **Where**: the **Voice-over** button in the **Audio** tool (since the full UX pass, 2026-12-11, like CapCut's Audio bar; it was its own rail and strip entry, after Captions), and the shortcut **Shift+R** (registry id `record.voiceOver`, remappable; also in the command palette). The shortcut opens the panel and presses Record; pressed again it stops the take.
- **Permission is explained first**: when the browser has not granted the microphone yet (Permissions API says anything but `granted`), Record shows a short card ("OverCut needs your microphone … the recording stays on this device") with **Continue** (focused) and **Cancel**. Only Continue calls `getUserMedia({ audio })`; nothing asks for the camera.
- **Count-in**: 3-2-1 (one second each, large digit, `aria-live`), the level meter already live. Record/Cancel or Esc cancels it.
- **Recording**: starts at the playhead and plays the project from there. The project's sound is **Muted** (default, no feedback into the mic) or **Quieter** (-12 dB, then echo cancellation is on); the choice is remembered on this device (`localStorage`, per-viewer convenience). Hint: with headphones, Quieter is safe. The panel shows a blinking dot, elapsed m:ss and a level bar (`role=meter`, -60..0 dBFS). **Stop**, **Space** or **Esc** stops (captured before the transport, so Space does not toggle play). Closing the panel or sheet does not stop a take: a small pill (time + Stop) stays on screen.
- **The take lands** as `Voice-over N.wav` on the first audio track free over its range, or a new one, starting where recording began (the playhead at the end of the count-in). Playback stops; the playhead stays where it is. A note says "Voice-over 1 (0:03) is on the timeline. Undo removes it." and is announced.
- **Life happens (M5 lane AM)**: leaving OverCut while recording (another app, a phone call, the lock screen, another tab: `visibilitychange` to hidden) ends the take and lands it like Stop; a count-in is cancelled. The video does not play on in the background (playback pauses when the page hides), so the voice would no longer match it. A take cut short by a crash, a killed tab or a flat battery is not lost: the WAV Worker appends the samples (raw float32, mono) to `voiceover-pending/<id>.pcm` in OPFS as they arrive (flushed every half second), and the page writes `<id>.json` (project id, start ticks, sample rate) when recording starts. A normal end deletes both. The next open of that project lands the leftover take (one undo step, `Voice-over N.wav`, at its start) and says "Voice-over cut short when OverCut closed. The 0:03 recorded is back on the timeline." (`record/pending.ts`). Takes of other projects, and a file another window is still writing, are left alone. No OPFS: no safety net, recording works as before.
- **Undo** removes the clip and the media in one step (the import is one `store.apply`: `add_media` + `insert_clip` [+ `add_track`], ADR 0006); redo restores both.
- **Fails soft**: blocked permission -> a note on how to allow it (site settings next to the address, and the phone's system permission); no microphone, microphone busy, no Web Audio/getUserMedia (insecure page, old browser), a take shorter than 0.1 s, or a failed import each get one plain sentence. Nothing is added and Record stays available.

## Data model
No new project data and no schema/ABI change (schema 15): a take is **ordinary media plus an ordinary clip**. The file goes through the normal import (`useMediaBin.importSources`, new option `at` = ticks where sound-only files start), so it is probed by the engine, fingerprinted and stored like any imported file (`media-io.md`, `persistence.md`): on the web there is no file handle, so it is **kept** in OPFS (`kept:<id>`, ADR 0015) and survives a reload without a relink.

## Audio path (no UI-thread audio work)
`getUserMedia` -> `MediaStreamSource` -> AudioWorklet `record/recorder-worklet.js` (audio thread; mono mix, blocks of 4096 frames) -> `MessagePort` -> Worker `record/wav-worker.ts` (collects, writes 16-bit PCM WAV at the device rate). The UI thread only gets a peak 20 times a second and the finished file. The worklet is plain JS imported with `?url&no-inline` so it is a same-origin file (the CSP allows scripts from `'self'` only; a `data:` URL would be refused). The capture `AudioContext` is created inside the press (Safari only starts audio from a user gesture). Muting/ducking is one `GainNode` on the preview output (`preview/audio.ts setMonitorGain`).

**Format**: WAV/PCM everywhere (no `MediaRecorder`, so never WebM/Opus): captions and export read it like any WAV.

## Desktop (Tauri)
Uses the webview's `getUserMedia`; no native command. Android app (M5P-2): the manifest declares `RECORD_AUDIO` and `MODIFY_AUDIO_SETTINGS`; wry's WebChromeClient asks the OS at the first take (after our explanation) and answers the WebView's request; `scripts/android-app-smoke.mjs` records 2 s in the emulator with the permission granted via `pm grant`. iOS: no `gen/ios` project is committed yet, so `NSMicrophoneUsageDescription` must be added to its Info.plist when `tauri ios init` is committed (the iPhone ships as the PWA, where Safari asks itself). What we know (not run here, CI has no webview): Windows (WebView2) works with the system microphone permission; macOS (WKWebView) needs `NSMicrophoneUsageDescription` in the app's Info.plist or the request is refused -> the "blocked" note; Linux (WebKitGTK) may have media streams disabled in wry -> the "not supported/blocked" note. The kept copy needs OPFS in the webview; where it is missing the media uri is `file:` and a reload asks to locate the file (follow-up: write takes into the project folder natively).

## Edge cases
- Playhead at the very end: recording still runs; the take lands at the playhead (after the pictures).
- Project shorter than the take: playback ends, recording continues.
- Locked audio tracks are skipped (`destTracks` / `planSound`).
- Export frozen project: the import is refused like any edit (the "save" note).
- Double press / key repeat: the Timeline shortcut handler ignores repeats; Record is inert while opening or saving.

## Test plan
- Unit (`tests/unit/voice-over.test.ts`): WAV header and samples (clipping, empty take), take naming, elapsed/level formatting, error mapping, the registry entry. `tool-strip.test.ts`: the strip lists Record.
- Smoke (`tests/smoke/voice-over.spec.ts`, desktop 1280x800 and phone 390x844, Chromium `--use-fake-device-for-media-stream --use-fake-ui-for-media-stream`): playhead at 1 s, Record, the explanation, Continue, count-in, the meter moves, 3 s, Space: the clip starts at 1 s on an audio track, its length matches the time recorded within 0.1 s, the WAV holds sound, undo removes clip and media, redo, kept copy, reload keeps it, it plays. Denied permission (getUserMedia rejected with `NotAllowedError`): the note, nothing added.
- Keyboard only (`tests/smoke/keyboard-audio.spec.ts`): Shift+R, Enter on Continue, Esc stops, the take at the playhead, focus back on Record, Ctrl+Z removes it.
- `edit-during-play.spec.ts` unchanged and passing (the extra output GainNode is the only change on the playback path).

## Cost
Playback path: one `GainNode` between every preview chunk and the destination (no per-frame allocation). Recording: worklet copies one 16 KiB block per 85 ms at 48 kHz; the WAV is 96 KB per second (mono 16-bit 48 kHz), so a 5-minute take is ~29 MB, kept in OPFS within the copies budget.
