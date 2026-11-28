# M2 UX round 16: evidence from simulated user journeys

Owner ask (2026-11-28, second pass of the day): make M2's UI/UX impeccable with the ui-ux-pro-max skill. It should be pretty, performant, and comfortable to use, review and operate. CapCut is the bar, and no earlier choice is sacred. Every change has to come from evidence: real user journeys, simulated, measured and screenshotted.

## How the evidence was gathered
Three Sonnet auditors drove the built `m2` app (7b116e4, after round 15) with Playwright. They used realistic media: two 1080p30 clips with sound, a 1080x1920 portrait clip, a 30 s MP3 and a 2400x1600 photo. Each step was timed and screenshotted, and every finding was checked against the skill's rules (`references/pro-rules.md`, `quick-reference.md`).
- **Desktop power user** (1440x900 and 1920x1080, mouse and keyboard): a 50 s edit with PiP, keyframes, speed, music and a 1080p export; a keyboard-only pass; review and operate (markers, selection, 20 undos); and a 100-clip project.
- **Phone, thumbs only** (iPhone 13, Pixel 5, 360x640 and 844x390 landscape, real touch input, one pass at 4x CPU throttle): a vertical social edit, precise trims and pinch, sheets and Back, the projects home, and responsiveness.
- **First-time user and per-surface review** (1280x800 with no stored data, tablets at 1024x768 and 768x1024, dark, light and high contrast): "cut my clip shorter, add music, save the video", plus a review of the design tokens.

## What it found (49 items: 0 blockers, 18 major)
**Performance already met the bar, and was kept.** On 100 clips, pan, zoom, scrub, play and drag all ran at 60 fps (p95 frame 16.7 ms) with 0 long tasks. Split took 48 ms, undo 67 ms and select-all 36 ms. On a phone at 4x CPU, a tap selected in 45 ms, undo took 88 ms, and pan and playback ran at 61 fps. Lane E re-measured the 1000-clip bench: 60 fps, with an average draw of 0.6-0.8 ms both before and after.

**The friction, by theme:**
- **Black holes on the main video track.** Music longer than the pictures pushed added clips past the end (DESK-1, FIRST-2, FIRST-3, PHONE-4). Speed changes and lifting a clip to PiP left holes even with Magnetic on (DESK-5). Export never warned about any of it (DESK-2).
- **"Add music" silently failed** for a first-time user: the music went to the bin only (FIRST-1). There was no volume or fade anywhere, and an audio clip showed a "Video" or a stale "Speed" tab (DESK-3, FIRST-4).
- **On a phone you could not touch the picture.** An overlay moved only with the Edit sheet open, and pinch did nothing (PHONE-1). Sheets hid both the preview and the timeline (PHONE-3), and the picture filled only 24% of the screen (PHONE-13). System Back left the app from an open menu (PHONE-2). Every clip was blank after a reload, and every file had to be picked again (PHONE-7, FIRST-9).
- **Desktop operating:** the timeline was too short for a PiP edit at 1440x900 (DESK-4), toasts covered the player transport (FIRST-8), tooltips overflowed (FIRST-7), the More menu was 790 px tall (FIRST-11), a full-width "New project" bar appeared on the home page by mistake (FIRST-5), there were no keys for next or previous cut (DESK-7), Shift+click did not select a range (DESK-10), the selection counts disagreed (DESK-6), Save was missing (DESK-14), and Enter did not commit a rename (PHONE-6).

## Lanes (one PR each against `m2`, all merged on green `verify`)
| Lane | PR | Delivered | Notes |
|---|---|---|---|
| A: editing logic | #259 | One landing rule: pictures go after the last picture on V1, and sound goes on a free audio track at the playhead (music imported into a project goes straight to the timeline; double-click adds). Magnetic closes gaps on speed changes and lifts. Up/Down jump to the previous/next cut, Shift+Up/Down to markers. Shift+click selects a range. Alt+Up/Down make a new track. Markers have bigger flags with names. The media bin is a single roving tab stop. | `ux-r16-a.md` |
| B: Details, export, saving | #261 | Gap warning with "Show first gap". A missing file blocks Export with a visible reason and a one-click reconnect. Details tabs follow the clip kind (Photo has Duration, a sound has Audio). One selection sentence everywhere. Save and Ctrl/Cmd+S. Rename commits on Enter. The export dialog no longer jumps, its ETA only counts down, a poster is chosen, and the format names are plain words. | `ux-r16-b.md` |
| C: shell, phone, tokens | #262 | On a phone, the picture shows its handles whenever a clip is selected, with pinch to scale and rotate. Sheets leave the preview and the timeline visible, and the 9:16 picture grew from 82x146 to 112x199. Back closes menus. Timeline height and a splitter grip. Toasts and tooltips no longer cover controls. The More menu hides rows that do not apply. A New project tile on the home page. Tablet and landscape bars fit. Tokens: 12 px minimum text, disabled, hover and press states, a z-index scale, and colours per clip kind. A single "Missing" banner. | `ux-r16-c.md` |
| D: clip volume and fades | #260 | Volume 0-200%, fade in and fade out, and Mute clip. This is AU-01's volume part, pulled from M3 into M2 with the owner's OK. Project schema 6. Preview and export share one gain curve, and 50% measures 0.50 of the level in the exported file. A volume line and fade handles on the timeline. | `ux-r16-d.md`, `docs/features/clip-audio.md` |
| F: media survives a reload | #263 | Files without a file handle (Safari, Firefox, phones) are copied into OPFS by a Worker, within a 2 GB budget (at most half the quota). Posters are cached by content, and the bin shows "N of 2 GB kept on this device" with a way to free the space. ADR 0021, with the owner's OK. | `ux-r16-f.md` |
| E: timeline feel | #264 | Clip colours by kind, with an amber music lane. Placeholder filmstrips. The preview shows the edge frame while trimming. A back-to-playhead chip. Press and pick-up feedback. Frame step repeats when held. Zoom is remembered per project. | `ux-r16-e.md` |

## Integration (done while merging)
- Lanes B and D both built an Audio tab. Details now uses lane B's tabs by kind, and the volume controls fill B's slot. A picture with its own sound gets Video | Audio | Speed.
- Lane D raised the project schema to 6. The `?sample` fixture had 5 hard-coded, so it no longer opened, and 19 smoke tests that use it failed. It now uses `PROJECT_SCHEMA_VERSION`.
- Lane E opened new projects zoomed to fit, which moved clips away from where taps and drags expected them (8 smoke failures). New projects open at the default zoom again. Fit-on-first-import and the zoom saved per project still apply.
- Stale tests were updated with the reason in each commit, and none were loosened. Shift+click is now a range select (A). The photo now starts at 0 (A changed where sound lands). The 44 px phone checks wait for the sheet to stop sliding, which caused a 43.99998 px flake. The roving-focus test waits for both media cards to be ready.

| | Before (m2 @ 7b116e4) | After (round 16) |
|---|---|---|
| Desktop 1440x900: 3 videos and music imported, first clip selected | ![](img/r16-before-desktop.png) | ![](img/r16-after-desktop.png) |
| Phone 390x844: the same | ![](img/r16-before-phone.png) | ![](img/r16-after-phone.png) |

## Still open (next round)
- Waveforms use one ink colour for every lane (E). Ripple and roll trims do not drive the preview frame (E).
- "Show first gap" moves the playhead but does not select the gap, because there is no gap selection (B). The export dialog shows no picture while exporting (B).
- Kept copies are stored per media item, not per content hash, so a duplicated project shares its copies, and freeing them on the original can strand the duplicate (F).
- The Canvas dialog still uses native selects, restyled rather than replaced (C). Hover and press tokens are not applied everywhere yet (C).
- There is no marker list, only the previous/next keys (A).
- Field validation (issue #88) for what cannot be checked headless: real touch feel, OPFS limits on iOS Safari, and the audio level on real speakers.
