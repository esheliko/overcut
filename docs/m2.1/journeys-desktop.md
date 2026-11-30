# M2.1 baseline journey audit: desktop power user

**Setup.** Built app (vite preview, COOP/COEP) at 1440x900, deviceScaleFactor 1, Chromium via Playwright, mouse and keyboard. Media: `long-4k30-3min.mp4` (511 MB), `clip-a/b-1080p30.mp4` (12 s), `music-30s.mp3`, `photo-2400x1600.jpg`. **Every number below is a container number: 4 CPU cores, no GPU (WebGL2 on SwiftShader, no WebGPU), software H.264 decode, no HEVC.** Treat them as a floor for relative checks, not as laptop figures. App-reported values come from `window.__overcutPreview.stats()` and `/diagnostics`; frame pacing is requestAnimationFrame sampling plus a `longtask` observer. Audio was not audible to the auditor: A/V sync is not judged. Scripts: scratchpad `audit-desktop/`. Single runs (not averaged) unless said.

## Timings (container)
| Journey | Step | Measured |
|---|---|---|
| D1 | Picker handed 3 files, rows appear ("Reading…") | 0.1 s |
| D1 | First poster (a 1080p clip), 4K poster | 0.3 s, 0.37 s |
| D1 | All 3 posters, clips auto-placed, timeline length 3:24 | 1.8 s |
| D1 | "Saving a copy…" of the 511 MB file to private storage (progress %) | about 10 s, 1080p copies about 6 s |
| D1 | Proxy offer or proxy progress | none anywhere (bin, preview, inspector, diagnostics) |
| D2 | 4K play 10 s: page rAF | 59.4 fps, p95 22.5 ms, max 80 ms |
| D2 | 4K play 10 s: app-reported frames | 64 shown, 223 dropped, 56 stalls, worst 211 ms late (78% dropped, about 6 fps shown) |
| D2 | Scrub, 5 clicks on the ruler (app `scrubMs`) | 11, 688, 896, 968, 568, 653, 888 ms; typical 0.6-0.9 s |
| D2 | `/diagnostics`: HD decode / jump / 3-layer play | 328 fps / 77 ms (editor-friendly), 282 ms (phone-style) / 8.6 fps (45 shown, 105 dropped), rated "Slow" |
| D2 | Add the 4K clip 9 more times (30:00 timeline) | 80-180 ms per add |
| D2 | 30 min timeline: zoom +/-x5, ctrl+wheel x20, wheel pan x30 | 58-60 fps, p95 20-24 ms, 0-3 long tasks (max 72 ms) |
| D2 | 30 min timeline: seek by ruler click | 13 ms handler, preview update 160-495 ms |
| D2 | 30 min timeline: play 10 s | 87 shown, 204 dropped, 84 stalls, page 59.6 fps |
| D3 | Split / trim drag / move drag during play | page 60 fps, p95 19 ms, 0 long tasks; dropped rate unchanged (171 of 245) |
| D3 | Trim then preview refresh (app `firstUpdateMs`) | about 214 ms (one sample) |
| D4 | Export 24 s 1080p MP4, default preset | about 230 s (extrapolated from 68% at 156 s, 491 of 720 frames), about 0.1x realtime |
| D4 | Dialog ETA vs actual | 21%: "about 3 minutes left" (fine); 68%: "about 38 seconds left", about 75 s real |
| D4 | Second export while one runs | not possible (no Export button, a chip instead) |
| D4 | Reload at 37% of a 12 s export | page back in 5.5 s, export gone, nothing said |

## Findings
| ID | Journey | Finding | Sev | Evidence |
|---|---|---|---|---|
| DESK-1 | D1, D2 | 4K clip plays at about 6 fps shown (78% dropped) and scrubs in 0.6-0.9 s per seek, with no proxy offer, no "optimising" progress, and no visible hint to the user (only a small spinner by the transport; the drop counters exist but are not shown). CapCut makes a proxy and plays smooth. Missing (planned M2.1: T1-01, T1-02) | P1 | desk-d1-import-4k.png |
| DESK-2 | D2 | On a 30 min 4K timeline, pan, zoom and edit stay at 58-60 fps and 0 long tasks over 50 ms except 1-3 at 50-72 ms; the playback decode is the weak step, not the timeline UI. Edits while playing (split, trim, move) add no stutter and do not stop play. Good: keep. | info | desk-d2-30min.png, desk-d3-edit-while-play.png |
| DESK-3 | D4 | Export queue missing: while an export runs the Export button becomes a chip ("Exporting 34%"); a second export cannot be started, nothing is queued. Missing (planned M2.1: T1-05, T1-06) | P1 | desk-d4-chip-no-queue.png |
| DESK-4 | D4 | Reload mid-export loses the job silently: project is back, export is gone, no message, no "resume", no unload warning. Real work (here 37%) vanishes. Resume is an M2.1 exit criterion (T1-05) | P1 | desk-d4-reload-lost.png |
| DESK-5 | D5 | Formats: MP4 (note "sound may not play in some apps"), WebM, WebM smallest. Resolution 100% / 720p / 480p, 30/25/24 fps (a 60 fps project cannot export 60 fps), quality 3 steps. No GIF, animated WebP, APNG, still frame, image sequence, audio-only. Missing (planned M2.1: T1-07) | P1 | desk-d4-advanced.png |
| DESK-6 | D6 | Missing editing ops, searched in palette (Ctrl+K), timeline More menu, clip right-click, inspector tabs (Video/Audio/Speed), top menu: **group/ungroup**, **replace clip**, **overwrite/insert edit** (only "Add media at playhead"), **freeze frame**, **reverse** (speed has 0.5/1/1.5/2 and a free field), **clip loop** (only playback loop and range loop), **keyframe graph editor**, **copy keyframes** (only "Opacity keyframe at the playhead" Shift+D and a diamond per Transform property), **image as background** (Background offers Black, Colour, Blur), **collect/consolidate media**, **crash report**. Right-click has "Unlink picture and sound", not a detach-audio command. Missing (planned M2.1: T2 items) | P1 | desk-d6-palette.png, desk-d6-context-menu.png |
| DESK-7 | D4 | Export estimate is optimistic late in the job ("38 seconds left" at 68% when about 75 s remained), 3.5 min of a 24 s clip here (software, container) | P2 | desk-d4-exporting.png |
| DESK-8 | D4 | Dialog says "Editing is paused until it finishes", and the long wait has no background queue. CapCut keeps editing open. After Hide, selecting a clip worked; whether edits are blocked was not verified | P2 | desk-d4-exporting.png |
| DESK-9 | D1 | The first clip sets the project canvas: a 4K file makes the whole project 3840x2160 (Details panel), so every later 1080p clip and the export default to 4K without a word. Export "Original" would be 4K | P2 | desk-d1-import-4k.png |
| DESK-10 | D7 | Canvas dialog still uses native `<select>` for Shape, Frame rate and Background (round 16 leftover not fixed) | P2 | desk-d7-canvas-selects.png |
| DESK-11 | D7 | No marker list: only add (M), edit at playhead, previous/next (Shift+Up/Down). Cannot see or jump to all markers | P2 | desk-d6-palette.png |
| DESK-12 | D7 | Waveform is drawn in one ink for every lane (`media-layer.ts`: clip label ink); lanes differ only by clip body colour (green sound, amber music). Round 16 leftover not fixed | P3 | desk-d6-context-menu.png |
| DESK-13 | D7 | The "Can't move further" toast sits over the bottom of the preview, next to the transport; shows after a roll key with no slack | P3 | desk-d7-toast-over-preview.png |
| DESK-14 | D7 | Tooltip "Fit timeline to the wi…" is cut off at the right window edge | P3 | desk-d7-tooltip-clipped.png |
| DESK-15 | D2 | Export and import copy use a different mental model from the preview: a "Saving a copy… 39%" row stays per clip for about 10 s while 4K play already starts; no indication that playback is on the original, not a proxy | P3 | desk-d1-import-4k.png |

## Not verified (say so, do not assume fixed)
- **Ripple or roll trim updating the preview frame:** the test clips had no source slack, so a roll by key or drag did not change the cut ("Can't move further"). Needs trimmed test media. A drag attempt of the roll tool hit the clip, not the cut.
- **"Show first gap" selecting the gap:** no gap warning appeared in the export dialog in three tries; with Ripple edits off, Delete of a half clip still closed the gap (unconfirmed, one run). Needs a deliberate gap fixture.
- **Picture shown while exporting:** yes, a live thumbnail shows in the dialog (dimmer than the preview, large empty area below the buttons); it is not the full preview.
- **Hover and press states:** CSS grep only: `.icon-btn` and the primary export button have hover and active rules, `.tl-op` and `.bin-item` have none by that selector. Not checked visually.
- A/V sync, audio drops during edits (the app counted 3-10 "audioTrimmed" events per run), and a 2 h drift: need ears or the E4 fixture. HEVC is unsupported by this Chromium (diagnostics), so a real HEVC import was not tried.
- Portrait, VFR and photo media were only used for presence checks in D6, not timed.

## Notes for the lead
- Undo twice right after import emptied the bin and timeline in one run ("Nothing to edit yet"); not investigated.
- Strong already: import-to-timeline in under 2 s, 30 min timeline scrolls and zooms at 60 fps, edits during play do not hitch the UI.
