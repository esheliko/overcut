# M5 lane AB: full user simulation with demanding pro personas, browser parity

Eshel (2026-12-13): "run another full real human user simulation suite and include more professional personas that would have more posh
nitpicking complaints about best practices, aesthetics and fine grained functionality and experience", and "Make sure everything possible
is always available also through browser". The real built app from `m5` at 8419afe (#498: device run 1 fixes, About dialog), `npm run
build`, served by `vite preview` on :4199 (COOP/COEP), Playwright Chromium (touch emulation and real CDP touch on phones and the tablet).
Nothing was fixed. Shots: `/mnt/project-files/m5/audit-pro/` (file names in the last column); scripts and raw notes in `notes/` there.
Times IST, 2026-12-13 evening.

**Honest limits.** Software rendering, no GPU: playback, scrub latency and export speed are pessimistic. This Chromium has no AAC encoder
(every MP4 has Opus sound). **There is no WebKit in this container** (only Chromium is installed and installing browsers is not allowed),
so the Safari iOS column of the parity table comes from the code and the platform's documented behaviour, not from a run. "Mac" was
emulated (user agent + `navigator.platform`). Android-app rows come from the code and the manifest, not from the S24. CapCut comparisons
come from `/mnt/project-files/m4/editing-polish/capcut-research.md`.

## Verdicts

- **P0: 0. P1: 3. P2: 8. P3: 21.** Newcomer journeys hold: every lane X fix still works for Savta Rina, Yoni, Michal, Avi and Dana, with
  one P2 left from the final audit (M5F-4, slider vs scroll). The pros find the depth gaps: one real bug (M5P-1, In/Out points land at
  the wrong time in 25 and 23.976 fps projects) one app-only gap (M5P-2, Voice-over cannot get the microphone in the Android app), and the size promise for capped destinations still breaks on very detailed footage, where "Make it smaller" made a bigger file (M5P-10).
- **Pixels: no regression.** `journey.mjs` at p390: all 60 transition checks clean (20 transitions x first / middle / last, Space and Play
  button, scrub, undo), every effect tile changes the picture except the three known benign flags (LUT needs a file, sharpen on a smooth
  still, strobe paused), export decoded fine. At d1280 the run repeats the known whip-pan-from-black playing flag (FU-29: flat colour, the
  software player steps over the 3 blend frames; the paused check right after the pick did see the blend), plus the same three benign effect flags: 4 flags, 0 real issues, in 914 s.
- **Accessibility basics are strong**: axe-core finds 0 violations in dark and light, home and editor, at 390 and 1440; visible 2 px focus
  rings in a logical Tab order; reduced motion stops every CSS animation; the timeline announces clips ("clip1-beach.mp4, V1, 0:00.00 to
  0:08.00"); the damaged-file message is plain ("Can't open broken.mp4: it looks damaged. Download or export it again.").
- **Browser parity: the web build does everything the phone app does except two OS doors** (open-with from the gallery on iPhone, and
  share-into-OverCut on iPhone), which Safari does not allow at all. In two places the **browser does more than the app**: haptics and
  the microphone (M5P-2, M5P-12). One web door is broken: "Tell me when it's done" never notifies on Chrome for Android (M5P-3).

## Browser parity (phone app vs web build)

Android app = the APK (Tauri WebView, `gen/android`). Web = the same build in the browser, also installable as a PWA.

| Door | Android app | Chrome Android (web / PWA) | Safari iOS (web / home-screen app) | Desktop Chrome |
|---|---|---|---|---|
| Import videos, photos, sound | available (system picker, multi-select) | available | available (Photos / Files picker) | available + drag and drop |
| Open-with (gallery or Files hands a video or `.overcut` to OverCut) | available (intent filters) | **fallback**: Chrome on Android has no File Handling for web apps; the installed app is offered in the **Share** sheet instead (share target) | **impossible**: Safari has neither file handlers nor share targets; fallback: Import inside OverCut | available when installed (`file_handlers`, `launchQueue`) |
| Share into OverCut | available | available when installed (`share_target` + `sw.js`); not from a plain tab | **impossible** (no Web Share Target in Safari); fallback: Import | not offered by the platform |
| Share the finished video (WhatsApp...) | available (own share sheet) | available (`navigator.share` with files) | available (`navigator.share` with files) | Windows / ChromeOS: available; Mac / Linux: fallback Save |
| Save to the gallery | available (MediaStore, `Movies/OverCut`) | **fallback**: Save downloads to Downloads (most galleries list it); Share > Save also works | **fallback**: Save goes to Files; Share > "Save Video" puts it in Photos (the done screen should say so) | available (save picker, any folder) |
| Keep the screen awake during export | available (window flag + Wake Lock) | available (Screen Wake Lock) | available on Safari 16.4+ (Wake Lock; was unreliable in home-screen apps before iOS 18.4) | available |
| Export while in the background | pauses and resumes on return (no foreground service) | pauses and resumes (MB-06) | pauses; the page may be killed, the export resumes from its saved job | keeps running (background tab) |
| Notify when the export is done | not offered (the WebView has no Notification API) | **broken**: offered, asks permission, never shows (M5P-3) | likely the same as Chrome Android (only service-worker notifications in home-screen apps): check on the iPhone | available |
| Haptic tick on snap, pick-up, split | **likely silent**: the manifest has no `VIBRATE` permission (M5P-12) | available (`navigator.vibrate`) | impossible (no Vibration API) | n/a |
| Voice-over (microphone) | **likely broken**: no `RECORD_AUDIO` in the manifest (M5P-2) | available | available | available |
| Works offline, projects kept | available | available (service worker, OPFS, `storage.persist`) | available; install to the home screen so Safari does not evict the storage | available |
| Home-screen icon / install | available (adaptive icon, D1-2) | available (install prompt) | manual Add to Home Screen (OverCut shows how) | available |
| Full-screen preview | available (app overlay) | available (overlay on phones) | available (overlay; iPhone has no element full screen) | available (real full screen) |
| Updates | reinstall the APK (uninstall first while there is no signing key) | automatic (service worker) | automatic | automatic |

**Verdict:** parity holds wherever the platform allows. The two "impossible" rows are Safari limits (no file handlers, no share target);
both have the Import fallback. Fix M5P-3 on the web and M5P-2 / M5P-12 in the app, and say on the iPhone done screen that Share > Save
Video is the way into Photos.

## Pro personas

### 1. Gideon, 47, broadcast and YouTube editor (1440x900 mouse and keyboard; checks on p390)

Twenty years in Avid and Premiere; cuts a weekly 25 fps magazine show. Judges by frame accuracy, keyboard flow and loudness.

| goal | keys / clicks | result |
|---|---|---|
| frame-step | Left / Right | done: one frame per press, picture changes each time; timecode HH:MM:SS:FF in the project's 25 fps |
| shuttle J K L | L, L, K, J | done: L plays forward, LL doubles, K stops, J plays back; K held + L creeps forward |
| go to time | timecode, type `412`, Enter | done: "like Premiere: 1012 is 00:00:10:12", lands on 00:00:04:12 |
| mark In 02:00 and Out 04:12 | I, O | **wrong**: "In point set at 00:01:12", "Out point set at 00:03:03"; the range starts at 1.68 s and ends at 3.72 s (M5P-1). In a 30 fps project both are right |
| ripple, roll, slip, slide | B N Y U, V | done: each key says "Roll tool · key N" etc.; Alt-drag rolls / ripples without a mode |
| J-cut (sound in before picture) | Alt-drag the sound's start edge | **failed**: the linked pair rolls together, "No extra footage to roll"; works only after Unlink (M5P-5) |
| loudness for YouTube | Export, Advanced, -14 LUFS | done: the file measures -14.0 LUFS integrated (ffmpeg ebur128) |
| frame-exact export | Export | done: 250 frames at 25 fps for 10 s; but tagged sRGB transfer and full range (M5P-6) |

*"The keyboard map is better than I expected: Help lists 115 shortcuts, there is a Premiere preset, B N Y U are the trim tools. Then I set
In at two seconds and the notice says one-twelve. In a PAL project. That is the one thing an editor never forgives."* The Premiere preset
also takes Ctrl+K for Split, so the palette stops opening while the tooltip still says "Commands (Ctrl+K)" (M5P-7). The audio meter row
is drawn over the bottom of the picture with 9 px text (M5P-21, `g04-meters-on-picture.png`). Seven different time formats on one screen
(M5P-20). Export offers 24 / 25 / 30 / 50 / 60 only, and no "In to Out" export (M5P-19).

### 2. Ilana, 34, motion and colour designer (1280x800, checks on p390)

Grades in Resolve, animates in After Effects; reads type scales, grids and scopes before content.

| goal | clicks | result |
|---|---|---|
| scopes on SMPTE bars | palette "scope" | open: Waveform, Parade, Vector, Levels, but 305x125 px inside the Colour tab, no scale numbers; legal bars read as "Highlights clipped 6 %, shadows crushed 11 %" (M5P-8, `i02-scopes-1280.png`) |
| curves | Colour, + Curves | "Curves added", but the editor is in the Effects tab, out of view (M5P-9, `i04`, `i07`) |
| LUT | search "LUT", import `warm.cube` | done: "LUT warm.cube imported", picture warms (8.2 mean change) |
| dissolve feel | pick Dissolve | done: ease in-out by default, Pace offers four curves; blend is in linear light (mid-point R = B = 185, no dark dip) |
| title | Text, Add text, type | done, but 3 families (Sans / Serif / Display), no weight, italic or own font; size in % (M5P-11, `i05-text-1280.png`) |
| exported colour | ffprobe | H.264 tagged BT.709 primaries with sRGB transfer, **full range** (`yuvj420p`, `pc`) (M5P-6) |

*"Someone cared: linear-light dissolves, eased by default, a real Pace control, scopes at all. Then the scopes are a postage stamp with no
scale, and I add Curves and get a toast instead of a curve."* Nitpicks: the transition glyph on the timeline is centred on the cut but the
blend plays after it (M5P-13); the transform handles sit on the picture whenever a clip is selected, also while grading (M5P-27); effect
tiles mix gradient swatches and own-frame thumbnails with two label styles, and the Flip and Dip tiles are black boxes (M5P-25); the
text track's header badge says "V" (M5P-24).

### 3. Priya, 39, accessibility and platform-conventions reviewer (1440x900 keyboard, p390 touch, light and dark)

| check | result |
|---|---|
| axe-core, 8 screens | 0 violations |
| touch targets < 44 px (p390) | only Mute A1 / Solo A1 in the track header (24x24); "Apply to all cuts" is a 40 px row |
| focus order and rings | logical (top bar, Media, player, Details, timeline), 2 px rings, search box ring on its wrapper |
| screen reader | timeline is a slider "Timeline, playhead position" ("3.33 seconds"), clips announced with track and times, polite + assertive live regions |
| reduced motion | 0 elements animate |
| Mac conventions | cheat sheet shows ⌘K, header tooltips say "Ctrl+K", "Ctrl+E" (M5P-15) |
| light theme | first run is dark even when the system is light (intended, r14); hint says "drag its white ends" while light-theme handles are dark (M5P-16) |
| copy tone | plain and friendly; laptop says "Tap a clip on the timeline" (M5P-14); "Preparing smooth playback 0 %" floats on the picture (M5P-17) |

*"Better than most pro tools I audit. What is left is consistency: say Click on a mouse, ⌘ on a Mac, and one time format."*

### 4. Kai, 22, mobile-first creator who lives in CapCut (p390 touch)

| goal | taps | CapCut (est.) | result |
|---|---|---|---|
| first open to a playable clip | 2 (Import + picker) | 3 | done |
| scrub feel | finger drag | instant | picture follows in about 100-140 ms here (190-200 ms measured including the screenshot); device check (M5P-26) |
| captions | Captions tab | 2 | speech captions after a one-time 152 MB download, or import .srt / .vtt; text templates live under Text |
| export for TikTok | Export, TikTok / Reels / Shorts | 2 | done; the dialog headline wraps "About 4.25–6.17 MB" over two lines, TikTok row says "Same file as YouTube 1080p, Facebook" for a tall video, generic icons (M5P-22, `k03-export-p390.png`) |
| one-thumb reach | - | - | tools, Play, Undo in the lower half; Export top right (as CapCut) |

*"It's fast and nothing is locked. No watermark. I'd miss templates and caption styles, but the cut, transition, look loop is as quick as
CapCut now."* Haptics tick in Chrome but probably not in the app (M5P-12).

## Newcomers (re-run of the lane X journeys)

| persona | view | journey | taps (lane X) | result |
|---|---|---|---|---|
| Savta Rina, 72 | p360 | import 3, shorten to 4 s, add the song, export | import 2, Length 4 (4), music 4 (5), export 4 | done: "Music trimmed to 0:15", music lane ~50 px now (`r01-music-p360.png`); lower half of Play starts playback (D1-3) |
| Yoni, 12 | p390 | 3 fast cuts, look on all, transition, speed | splits 6 (6), look 3-4 (3), transition 2 (3) | done: 48 px swipe = 2 s, "Split at 0:06"; "Applied Vivid pop to 5 clips"; cut button tappable at default zoom; transition card with "Apply to all cuts" pinned on top (`y02-transition-p390.png`); Speed first under More. **A vertical swipe on Duration still changes it** (M5P-4) |
| Michal, 41 | d1280 | look on all, title, Dissolve on all cuts, export | 5, 3, 4 | done: "Applied Warm film to 4 clips", "Applied to 3 cuts"; Original "about 12.7–18.4 MB" made 18.5 MB (M5P-28); Discord "About 9 MB, fits under 10 MB" made 14.5 MB, the ready screen said so, and Make it smaller made 15.3 MB at 540p (M5P-10) |
| Avi, 35 | t768 | LUT, layout | LUT 5 (5) | done; the Canvas button still sits past the right edge while smooth copies are prepared (M5P-18, `a01-t768.png`) |
| Dana, 55 | p360 portrait + 640x360 | rotate in Effects, export landscape, leave mid-export | 0 | done: tabs in a 2x2 grid in landscape, export in two columns, "Export paused while OverCut was in the background, continuing", no text under the footer (`d01-landscape-fx-640.png`) |

## Re-check

| row | verdict | evidence |
|---|---|---|
| D1-2 app icon | not testable in a browser (APK 2) | |
| D1-3 Play vs grab bar | fixed | tap at 85 % of Play's height starts playback (p360, p384) |
| D1-4 Android scrub / play freeze | fixed in the browser with the Android user agent: 4 rounds of touch scrub + Play, the picture changes every time; confirm on the S24 | |
| D1-5 palette under the status bar | fixed in code (`margin-block-start: calc(8px + env(safe-area-inset-top))` under 480 px); confirm on the S24 | |
| D1-6 About goes to diagnostics | fixed: "About OverCut" opens a real About dialog with Help, Privacy, Run a device check, Source code (`d1-about-p384.png`) | "Run a device check" wraps to two lines (M5P-32) |
| M5F-1 size promises | partly: never silent now (size check, re-encode, "14.5 MB is over the 10 MB limit · Make it smaller"), but the promise misses by 45 % on very detailed footage and Make it smaller made 15.3 MB | M5P-10 |
| M5F-2 WhatsApp without AAC | fixed: the WhatsApp choice itself says "May play without sound on iPhones" | `k03-export-p390.png` |
| M5F-3 Apply to all cuts hidden | fixed (pinned card) | `y02-transition-p390.png`, `m01-dissolve-1280.png` |
| M5F-4 slider vs vertical swipe | **still open**: 1 -> 1.9 s on a near-vertical swipe, 1 -> 0.9 s on a straight one (the value jumps to the finger) | M5P-4 |
| M5F-5 cut buttons at default zoom | fixed: tapped at 24 px/s, the Transition tab opened | |
| M5F-6 landscape panel | fixed (tabs 2x2, rail fits) | `d01-landscape-fx-640.png` |
| M5F-7 music lane height | fixed (~50 px) | `r01-music-p360.png` |
| M5F-8 Volume icon | fixed (speaker) | |
| M5F-9 Speed place | fixed (first under More, same for every clip with sound) | |
| M5F-10 split notice | fixed ("Split at 0:06") | |
| M5F-11 fling, M5F-12 Fit thumbnails, M5F-20 Overlay with a selection | not re-checked | |
| M5F-13 bare "16%" | partly: words now ("Preparing smooth playback 23 %") but on the picture, and on t768 the Canvas button still goes past the edge | M5P-17, M5P-18 |
| M5F-14 colour wheels faint | fixed: 8.5 mean change (was 3.1) | journey p390 |
| M5F-15 "Same file as YouTube 1080p" | moved: Original no longer says it; the TikTok row of a tall 540p project does | M5P-22 |
| M5F-16 export text under the footer | fixed | |
| M5F-17 transition tiles words only | fixed (stills from the clips); Flip and Dip to colour tiles are black | M5P-25 |
| M5F-18 320 px | fixed: 7 strip items of 44 px fit, no page overflow | `e320-strip.png` |
| M5F-19 laptop hint | fixed ("Click a clip, then drag its white ends") | M5P-16 for light theme |
| M5F-21 landscape export | fixed (two columns) | |
| FT5-11 chords, FT5-6 tab stops, FP4-10 presets, mixer meters, FU-24 title outline | not re-checked (owner key choice / design items still on the ledger) | |

## Findings

Severity as in `/mnt/project-files/m4/editing-polish/harness/BRIEF.md`.

| id | sev | persona/view | finding | better design | shot |
|---|---|---|---|---|---|
| M5P-1 | P1 | Gideon d1440 | In a 25 fps project, I at 00:00:02:00 says "In point set at 00:01:12" and the range starts at 1.68 s; O at 00:00:04:12 says "00:03:03" and ends at 3.72 s. The range is drawn there too. A 30 fps project is right, so the range is converted with a fixed 30 fps somewhere; a 23.976 project is off too (02:00 -> "00:01:08", 1.58 s) | Store In/Out in ticks from the playhead in the sequence's own rate; the notice uses the player's timecode; unit test at 23.976, 25, 29.97, 30, 60 | g02-inout-25fps.png, g07-range-25fps.png |
| M5P-2 | P1 | parity, Android app | Voice-over is offered in the app, but the manifest declares only `INTERNET`: without `RECORD_AUDIO` the WebView cannot get the microphone, so recording should fail with a permission error (code evidence; confirm on the S24) | Add `RECORD_AUDIO` (and `MODIFY_AUDIO_SETTINGS`), ask at the first Voice-over tap, grant the WebView's permission request; add a mic step to android-smoke | - |
| M5P-3 | P2 | parity, Chrome Android | "Tell me when it's done" uses `new Notification()`, which Chrome for Android rejects ("Illegal constructor, use ServiceWorkerRegistration.showNotification"); the error is swallowed, so the person grants permission and never gets the notice | Show it through the registered service worker (`registration.showNotification`), fall back to `new Notification` on desktop; check on the iPhone home-screen app too | - |
| M5P-4 | P2 | Yoni p390 | M5F-4 still open: a near-vertical swipe that starts on the transition Duration slider changes it (1 -> 1.9 s); a straight vertical one jumps it to the finger (1 -> 0.9 s), and one Undo did not bring 1 s back | Sliders on touch start only after a horizontal move of ~8 px (vertical = scroll the sheet), no jump-to-touch; every slider drag is its own undo step | y02-transition-p390.png |
| M5P-5 | P2 | Gideon d1440 | J and L cuts need Unlink first: Alt-drag on the sound's edge of a linked pair rolls both ("No extra footage to roll") | Alt / Option-drag on a linked edge trims that side only (Premiere, FCP); on touch a "Sound only" toggle on the trim handle | - |
| M5P-6 | P2 | Ilana, Gideon | Exported H.264 is tagged BT.709 primaries and matrix with **sRGB transfer** (`iec61966-2-1`) and **full range** (`yuvj420p`, `pc`); YouTube, QuickTime and TVs expect BT.709 transfer and limited range, so blacks and gamma can shift | Encode limited range, tag `bt709 / bt709 / bt709, tv`; check with ffprobe in the export smoke | - |
| M5P-7 | P2 | Gideon d1440 | The "Like Premiere Pro" preset gives Ctrl+K to Split: Ctrl+K splits instead of opening the palette, and the tooltip still says "Commands (Ctrl+K)". Breaks the owner rule "Ctrl+K stays the command palette" | Premiere preset maps Split to Ctrl+K only if the owner agrees, otherwise keep the palette on Ctrl+K and offer Split on S / Ctrl+B; tooltips from the live keymap | - |
| M5P-8 | P2 | Ilana d1280 | Scopes are 305x125 px inside the Colour tab with no scale numbers, push the colour controls down, and call SMPTE bars "Highlights clipped 6 %, shadows crushed 11 %" | Scopes in their own resizable pane beside the picture (or the Details column), 0-100 scale with legal-range lines, "outside the safe range" wording | i02-scopes-1280.png |
| M5P-9 | P2 | Ilana d1280 | Adding Curves (or any colour tool) from the Colour tab shows only "Curves added"; the curve editor opens in the Effects tab, out of view | Open the editor where it was added (Colour tab), scrolled into view, focus on it | i04-curves-added-1280.png, i07-curves-in-effects-1280.png |
| M5P-10 | P1 | Michal d1280 | Discord promised "About 9 MB, fits under 10 MB" and made 14.4-14.5 MB even after the automatic re-encode (33 s of very detailed 720p with a look; two runs). The ready screen says so and offers **Make it smaller**: that made a 960x540 file of **15.3 MB**, bigger than before and still over 10 MB. Following the app's own advice does not help | Size the re-encode from the measured bits per pixel of the first file (bitrate x cap / size x 0.9, applied to the new resolution too); loop until under the cap (at most 2 more passes) before "ready"; on the choice, say "may need a smaller size" when the estimate is close | - |
| M5P-11 | P2 | Ilana d1280 | Typography: three families (Sans, Serif, Display), no weight, italic or own font; size, spacing in %; animations have no easing choice | Regular / Bold / Black + italic, a dozen bundled open-licence fonts, import a .ttf / .otf on this device, size in px of the canvas, ease for In / Out | i05-text-1280.png |
| M5P-12 | P3 | parity, Android app | The haptic tick (snap, pick-up, split) uses `navigator.vibrate`; the app has no `VIBRATE` permission, so it is probably silent in the app while Chrome Android ticks | Add `VIBRATE` to the manifest or a bridge call to the system haptic (`performHapticFeedback`) | - |
| M5P-13 | P3 | Ilana d1280 | The transition glyph is drawn centred on the cut, but the blend plays from the cut onwards (holding the outgoing clip's last frame) | Draw the glyph where the blend plays; offer Start at cut / Centred / End at cut when the clips have spare footage | i07-curves-in-effects-1280.png |
| M5P-14 | P3 | Michal d1280 | Laptop Effects panel with nothing selected says "Tap a clip on the timeline" | "Click" on a mouse, "Tap" on touch | - |
| M5P-15 | P3 | Priya, Mac | On a Mac the header tooltips say "Commands (Ctrl+K)" and "Export (Ctrl+E)" while the cheat sheet says ⌘K / ⌘E | Tooltips from the same key-label function as the cheat sheet | p03-keys-mac.png |
| M5P-16 | P3 | Priya, light theme | Hint "Click a clip, then drag its white ends" while light-theme trim handles are dark | "drag its ends" or keep the handles white in both themes | p04-light-1280.png |
| M5P-17 | P3 | Priya, Dana | "Preparing smooth playback N %" floats on the picture (the rotate handle overprints it at d1280 and in light theme; two lines over a third of the picture at 640x360); the p390 "Canvas set to 9:16 from clip1-␤beach.mp4" notice breaks the file name and covers the picture | Progress in the player bar or the media card; notices never over the picture on phones, file names never broken | p04-light-1280.png, d01-landscape-fx-640.png, p05-canvas-notice-p390.png |
| M5P-18 | P3 | Avi t768 | While smooth copies are prepared, a spinner beside Play pushes the Canvas button past the right edge (M5F-13 partly) | Fixed-width player bar, spinner inside the Canvas button's space or gone | a01-t768.png |
| M5P-19 | P3 | Gideon d1440 | Export: "WebM · smallest file, slower to make" overflows its pill; two WebM chips without codec names; chips wrap raggedly (480p and 50 / 60 alone); "-14 LUFS · Web" next to "-16 · Podcast"; no -24 (US TV); only 24 / 25 / 30 / 50 / 60; no "In to Out" export | Segmented controls in a grid, "WebM (VP9)" / "WebM (AV1)", LUFS on every option, -24 LUFS, 23.976 / 29.97 / 59.94, "Only In to Out" switch when a range exists | g09-export-adv-1440.png |
| M5P-20 | P3 | Gideon, Priya | Seven time formats: player 00:00:05:00, split notice 0:04.2, In/Out notice 00:03:14, ruler 0:02 and 0:00.5, drag bubble 00:00:00, media badge 0:12 (monospace), clip badge 8s, screen reader "3.33 seconds" | Player, notices and drag bubble in the player's timecode; ruler in the same style when zoomed to frames; one duration style for badges | g02-inout-25fps.png |
| M5P-21 | P3 | Gideon d1440 | While playing, the meter row covers the bottom ~12 px of the picture with ~9 px text ("S -18.1 · I -18.1 LUFS") | Meters below the picture in the player bar, or a vertical meter beside the viewer; text >= 11 px | g04-meters-on-picture.png |
| M5P-22 | P3 | Kai p390 | Export dialog headline "About 4.25–6.17 MB" wraps over two lines with false precision; the TikTok row of a tall project says "Same file as YouTube 1080p, Facebook"; generic icons (a share glyph for WhatsApp, a camera for X) | "About 4–6 MB" on one line; drop the YouTube line on tall projects; one icon family per destination kind | k03-export-p390.png |
| M5P-23 | P3 | Priya d1440 | Media card: the + and ••• buttons cover ~40 % of the thumbnail and touch the duration badge; the switch label is cut to "Preparing s…" | 28 px buttons in a row under the thumbnail on a mouse, a full label or an icon with a tooltip for the switch | p06-media-card-1440.png |
| M5P-24 | P3 | Ilana d1280 | The text track's header badge reads "V" (T1) | "T" badge in the text colour | i05-text-1280.png |
| M5P-25 | P3 | Ilana, Priya | Effect tiles mix gradient swatches (Noir, Warm film, VHS) with own-frame thumbnails (Faded vintage, Gaussian blur) and two label styles; Flip and Dip to colour tiles are black boxes | One tile style: the person's frame with the effect; transition tiles from a frame where the blend shows | p04-light-1280.png, y02-transition-p390.png, m01-dissolve-1280.png |
| M5P-26 | P3 | Kai p390 | Scrub to picture about 100-140 ms in this software container (CapCut feels instant) | Measure on the S24 in device run 2; budget in PERFORMANCE.md | - |
| M5P-27 | P3 | Ilana d1280 | Transform handles stay on the picture whenever a clip is selected, also while grading or choosing a transition | Handles only with Position / Transform open or after a tap on the picture | i02-scopes-1280.png |
| M5P-28 | P3 | Michal d1280 | Original "about 12.7–18.4 MB" made 18.5 MB (just over the range) | Upper bound from the measured encode | - |
| M5P-29 | P3 | Michal d1280 | Transition card at 280 px: "Dissolve, 1.0 s", "Apply to all cuts" and a lone trash icon on a second row | One row: name, Apply to all, trash as icon buttons | m01-dissolve-1280.png |
| M5P-30 | P3 | Avi t768 | Tablet portrait: the 16:9 picture is 320x180 beside a half-width Media panel, lots of black | Picture full width on top in tablet portrait (as CapCut), panels below | a01-t768.png |
| M5P-31 | P3 | Rina p360 | Transition buttons (36 px) cover most of short clips' thumbnails at 360 px | Smaller mark with a 44 px hit area, thumbnail first | r01-music-p360.png |
| M5P-32 | P3 | D1-6 re-check | About dialog: "Run a device check" wraps to two lines, the other three buttons are one line | "Device check" (the page's own name) | d1-about-p384.png |

## What worked (keep it)

Frame-accurate stepping, JKL shuttle, Premiere-style Go to time, B N Y U trim tools with spoken notices, a 115-key cheat sheet with presets;
loudness normalization that lands exactly on -14.0 LUFS; linear-light, eased transitions with a Pace control; a real curves editor,
scopes and LUTs at all on a free web editor; axe-clean screens, visible focus, reduced motion respected; plain, kind copy and good
error messages; newcomer fixes from lane X all holding (Length, Apply to all, pinned transition card, 2x2 landscape tabs, export in two
columns, honest "over the limit" screen); no watermark, no account, works offline.

## Proposed ledger rows

- EX-range (P1): M5P-1 In/Out points in the sequence's own frame rate; unit tests at 23.976 / 25 / 29.97 / 60.
- MB-mic (P1): M5P-2 `RECORD_AUDIO` + WebView permission grant in the Android app, mic step in android-smoke; M5P-12 `VIBRATE` in the same PR.
- WEB-notify (P2): M5P-3 notifications through the service worker (Chrome Android, iPhone home-screen app).
- UX-pro1 (P2): M5P-4 slider vs scroll (M5F-4 again), M5P-9 colour tools open where added, M5P-8 scopes pane.
- EX-cap2 (P1): M5P-10 re-encode sized from the measured bits per pixel, loop under the cap, Make it smaller must shrink.
- EX-colour (P2): M5P-6 limited range + BT.709 tags.
- KEY-preset (P2): M5P-7 Premiere preset vs Ctrl+K (owner choice), M5P-15 tooltips from the live keymap.
- PRO-trim (P2): M5P-5 trim one side of a linked pair (J / L cuts).
- TYPE (P2, plan change): M5P-11 weights, italic, bundled and imported fonts.
- Polish batch (P3): M5P-13 to M5P-32.
- Device run 2: M5P-2, M5P-3 (iPhone), M5P-12, M5P-26 on the real phones.

## Deep pass (lane AB2)

Lane AB ran out of context before the fine-grained pass Eshel asked for ("posh nitpicking complaints about best practices, aesthetics and
fine grained functionality and experience"). Same four pros, same build (`m5` at 9929175, `npm run build`, `vite preview` :4199, Playwright
Chromium, software rendering), 2026-12-13 evening IST. Measured, not eyeballed: computed styles of every visible element (type, weight,
radius, spacing, transitions, icon sizes), a hover sweep of 70 buttons, a 70-stop Tab walk, an end-to-end keyboard-only edit, slider and
drag probes (pixels per unit, snap radius, wheel, keys, undo), touch flings through CDP, Event Timing latency per interaction, light theme
through the real setting, a Mac user agent. Rows already owned by wave 5 lanes AC, AD, AE (M5P-1 to M5P-32) are not repeated. Scripts:
`/mnt/project-files/m5/audit-pro/notes/ab2/`; shots `ab2-*.png` in `audit-pro/`.

**Verdict: P0 0, P1 0, P2 3, P3 22.** The craft holds up to a pro's eye in the places that matter most: one outline icon family, a real token
system (spacing, radius, type, motion, three themes, seven accents), focus returns to the control that opened a dialog or menu, menus work
with the arrow keys, snapping pulls reliably within 8 px, a fling coasts and settles in about 0.7 s like a native list, a slider resets on
double-click and never changes under the mouse wheel, the field labels scrub, ⌘ works for every shortcut on a Mac, the light theme covers
the timeline too, and every measured interaction except opening Export paints within 100 ms even in software rendering. What the pros
nitpick is drift: the tokens exist but a third of the controls step outside them, three looks for "selected", PC key names on a Mac, copy
that says tap to a mouse, and a few places where the hand and the screen disagree (the trim cursor at a cut, 58 px sliders, a palette that
cannot find Dissolve).

**Browser parity:** every row below is in the shared web UI, so one fix lands in the browser and the phone apps alike; the Mac rows apply
to Chrome or Safari on a Mac today and to a Mac app later.

### Measured

| probe | result |
|---|---|
| type sizes on screen (d1280, 3 clips, one selected) | 14 px x24, 13 px x23, 12 px x18, **11 px x7**, 16, 28; weights 400 / 500 / 600 and **700 x6** |
| radii | 8 px x49, 12 x9, 999 x7, **10 x4, 3 x3, 2 x3, 6, 4** |
| transitions | 150 ms on almost everything (good); easing **`ease` (browser default) on 14 control classes**, token `--ease-out` on the rest |
| icons | one 24-grid outline set, stroke 1.7, round caps; rendered at 10, 12, 14, 16, 18, 20, 22, 24 px (code uses 12 to 40) |
| hover sweep, 70 buttons | 44 change on hover; the 26 that do not are the Text panel tiles, shape tiles, Save style, Reset, keyframe graph (M5P-43) |
| Tab walk, 70 stops | logical order, visible rings, focus returns to Export / Menu after Escape; the search fields ring their wrapper |
| slider resolution (Details, Position X) | 58 px for -100..100: 1 px = 5 %, 20 px = 95 %; label scrub 0.25 % per px; Shift+Arrow = 1; double-click resets; wheel does nothing |
| snapping (laptop, 50 px/s) | a clip dropped 2, 5 or 7 px from a cut snaps to it; 8 px and more does not (`SNAP_PX = 8`) |
| fling (p390, CDP touch) | 150 px in 80 ms coasts 127 px more, decaying over ~700 ms; 250 px in 100 ms coasts 182 px; stops dead at the timeline's end (no rubber band) |
| latency, input to next paint (Event Timing; software rendering) | laptop: select clip 40 ms, Play 48, Split 56, Undo 32, S 32, Ctrl+Z 32, frame step < 16, rail tabs 24-40, zoom 56, palette 88, **Export 128**; phone: select 40, Play 32, Split 56, Undo 64, Effects 80, **Export 176** |
| first run | `/` to a usable editor 1.2-1.4 s (cached); Try the sample to a playable clip 175-200 ms |

### Findings

| id | sev | persona/view | finding | better design | shot |
|---|---|---|---|---|---|
| M5P-33 | P2 | Gideon d1280 | At a cut, with nothing selected, the pointer 1-8 px inside the **left** clip shows the trim cursor, but the drag grabs the **right** clip's head (bubble "8.0 s · +0.0 s"); that clip has no footage before it, so nothing happens and nothing says why. With the left clip selected first, the same drag trims it fine | Pick the edge on the side the pointer is on (Premiere, Resolve); when an edge cannot extend, show a stop mark and "No more footage before clip1-beach.mp4" | ab2-cut-hit-1280.png |
| M5P-34 | P2 | Gideon d1280, keyboard | The command palette knows actions, not content: "dissolve" finds only "Add a transition…". Enter opens the transition list with an **empty** search and leaves focus in that search box, where Escape does not get out: the next `?` typed into it ("No transition matches") and Ctrl+E did nothing | Index every transition, effect and look by name ("Dissolve: add at the cut nearest the playhead"); carry the query into the picker; Escape in a panel search clears it, a second Escape returns to the timeline | ab2-palette-dissolve-1280.png |
| M5P-35 | P2 | Ilana d1280 | Transform sliders (Position, Scale, Rotation, Opacity) are 58 px wide: 1 px of drag is 5 % of Position and about 7 % of Scale, so nothing can be placed by slider; only typing and the (undiscovered) label scrub are precise | Sliders the width of the column with the value on the label row (Resolve, CapCut); Shift-drag for fine steps; a hint the first time ("drag the name for fine changes") | ab2-details-1280.png |
| M5P-36 | P3 | Ilana, Gideon | Step sizes disagree: Shift+Arrow on a slider moves 1 (same as Arrow) while Shift+Up in its number field moves 10; label scrub gives 35.5 while the slider and typed values are whole numbers | Shift = x10 on sliders and fields; one precision per value | - |
| M5P-37 | P3 | Priya, Mac | Beyond the tooltips (M5P-15, lane AC): every menu shows PC keys on a Mac: clip menu "Ctrl+D", "Del", "Shift+Del", "Ctrl+Alt+←", "Ctrl+Shift+S", "Ctrl+G"; More menu "Ctrl+C / X / V", "Ctrl+L", "Alt+P"; the main menu shows "Commands Ctrl+K" right above "Save ⌘S". ⌘ itself works (⌘D, ⌘Z, ⌘⇧Z, ⌘E checked) | One key-label function for menus, tooltips, cheat sheet and `aria-keyshortcuts`: ⌘ ⌥ ⇧ ⌫ on a Mac | ab2-mac-menu-1440.png |
| M5P-38 | P3 | Priya, copy | Beyond M5P-14 (lane AC): the laptop's first screen says "Drop files here, or **tap** to choose"; also "Tap a step" (history), "tap clips" (select several), "in one tap" (presets), "tap Run" (device check). The other way round on phones: "Click the colour to key out", "Double-click the line… to add one" (keyframe graph), "click Download" (AI models), "(click)" on transition marks. 16 tap and 9 click strings in all | One pointer word chosen by input type for every such string, or neutral verbs (choose, select) | ab2-first-run-1280.png |
| M5P-39 | P3 | Ilana d1280 | Panel headers are not on one line: "Media" and its chevron sit at y 62, "Details" at y 66. On Projects, "Try the sample" is a 52 px button under 36 px header buttons, its centre 10 px below the "Projects" title | One panel-header height with titles on one baseline; secondary buttons at the header's height, aligned to the title | ab2-details-1280.png, ab2-projects-1280.png |
| M5P-40 | P3 | Ilana | Type scale drift: 11 px text under the 12 px floor the tokens promise (BETA badge; the meter row "S – · I – LUFS"); 13 px and 14 px body text side by side in the same panels, a one-pixel step that reads as noise; weight 700 outside primary buttons (toast "Change", the "Nothing selected" heading) where the tokens allow 400 / 500 / 600 | Body 14, secondary 12, labels 12 / 600; 700 only on primary buttons; a lint that rejects raw sizes | - |
| M5P-41 | P3 | Ilana | One icon family, but at ten sizes, and the 1.7 stroke scales with size: menu icons at 16 px draw a 1.1 px line, toolbar icons at 24 px a 1.7 px line, so they look like two weights; three 12 px icons use a 3 px stroke; the timeline uses text glyphs (◐ fx, ♪, ◆, ▭ ◯ → for shapes) beside the drawn icons | Three sizes (16 / 20 / 24) with a constant visual stroke (`vector-effect: non-scaling-stroke` at 1.5 px); draw the canvas marks from the same paths | - |
| M5P-42 | P3 | Ilana | Tokens bypassed: 14 control classes (icon buttons, primary, tools, media cards, canvas, inspector fields, timeline picks) ease with the browser default `ease`, not `--ease-out`; radii 10 / 6 / 3 / 2 px off the 8 / 12 / 16 scale; paddings of 1, 3 and 5 px on media-card badges and tool buttons off the 4 px grid | Token easing, radii and spacing everywhere; a stylelint rule for raw values | - |
| M5P-43 | P3 | Priya, Ilana d1280 | No hover or pressed look on the Text tool's style tiles (Plain, Outline, Box), its 8 templates and the 6 shape tiles; the style tiles also lack their own focus rule. `interaction-states.css` says every control has all three | Shared tile states: surface-hover on hover, scale 0.97 on press, the focus ring | ab2-text-p390.png |
| M5P-44 | P3 | Ilana, Kai | Three looks for "selected" in segmented controls: Details tabs (filled grey, no ring), Fit / Fill / Stretch (accent ring on surface), Export Video / GIF / Sound (accent ring on black). The "⏱ 8 s" length button sits in the Fit / Fill / Stretch row with a white outline, so it reads as a fourth fit mode | One segmented-control style; the length on its own row | ab2-details-1280.png, ab2-export-1280.png |
| M5P-45 | P3 | Ilana | Numbers break from their units: Discord "fits under 10" with "MB" alone on the next line; the same can happen in every size line | Non-breaking space between a number and its unit in the shared formatter | ab2-export-1280.png |
| M5P-46 | P3 | Kai p390 | Text panel: "Add text" is 300 px wide in a 356 px column while the tiles below fill it, so the main button looks off-centre; template previews are mismatched chips (black box, grey box, small chip, quote marks) at two tile heights (69 / 64 px), not pictures of the look | Full-width primary; templates rendered from the real style over a frame of the clip (CapCut) | ab2-text-p390.png |
| M5P-47 | P3 | Kai, Rina p390 first run | Empty timeline: "Import media to start. Export turns on once there is a clip." is centred on the screen, so the playhead line runs through it and it spills left of its dashed box | Text inside the box, right of the playhead | ab2-first-run-p390.png |
| M5P-48 | P3 | Gideon, Kai d1280 first run | Empty editor: two "Import media" buttons (Media panel, preview) and "Try the sample" compete; the player reads "00:00:00:00 / 00:01:00:00" while Length says 00:00:00:00 | One primary import in the preview, the panel box as a drop target; total = the project's length | ab2-first-run-1280.png |
| M5P-49 | P3 | Kai | First impression vs CapCut: Try the sample is one 8 s gradient with a white square; CapCut opens on a home with templates, drafts and New project; ours opens straight into an empty editor and every project is "Untitled project" | A sample of 3 real-looking shots with music, a title and a transition; name new projects by date or first clip ("13 Dec · beach") | ab2-sample-p390.png, ab2-projects-1280.png |
| M5P-50 | P3 | Gideon | Ctrl / ⌘+→ "selects the next clip" (the timeline's own help) does nothing until a clip is selected (`when: "selection"`); Enter has to come first | With nothing selected, ⌘→ selects the next clip after the playhead | - |
| M5P-51 | P3 | Gideon | Notices count the linked sound as a clip: one clicked clip gives "Duplicated 2 clips", "Undid split 2 clips", "Redid duplicate of 2 clips" | "Duplicated clip1-beach.mp4 (with its sound)", "Undid: Split" | - |
| M5P-52 | P3 | Ilana d1280 | A clip being dragged is an empty outlined box (no thumbnails, no shadow) | Lift the real clip (thumbnails, slight shadow, 90 % opacity) and leave a faint slot where it was | ab2-drag-ghost-1280.png |
| M5P-53 | P3 | Gideon d1440 | The clip context menu at 1440x900 is capped at 608 px and opens from the top of the window: 1.5x and 2x under SPEED need a scroll with no fade or hint, while 280 px are free below | Open at the pointer, use the window's height, fade the scrolling edge | ab2-mac-menu-1440.png |
| M5P-54 | P3 | Gideon d1440 zoomed | The "‹ Playhead" chip covers the video clip's sticky name when zoomed in (the sound clip below keeps its name) | Put the chip in the ruler | ab2-zoomed-1440.png |
| M5P-55 | P3 | Kai, Gideon | Opening Export is the one interaction over 100 ms to first paint (128 ms laptop, 176 ms phone, software rendering), then a 180 ms open animation; everything else paints in 16-88 ms | Paint the dialog shell first, fill estimates after; an interaction budget (100 ms) in PERFORMANCE.md, checked on the S24 | - |
| M5P-56 | P3 | Priya keyboard | Track Lock and Hide (V1, A1) and "+ Video" / "+ Audio" are drawn in the canvas and are not Tab stops (only via More > Track settings / Add track); Mute A1 / Solo A1 come after the timeline in Tab order though they sit left of it | Header controls as real buttons in visual order, or one Tab stop per track header with arrow keys inside | - |
| M5P-57 | P3 | Kai, Gideon | Media sorts newest first (imported beach, talk, city; shown city, talk, beach) while the timeline is in import order | Import order by default (CapCut, Premiere bins), newest first as a sort choice | ab2-details-1280.png |

### Proposed ledger rows

- KEY-flow (P2): M5P-34 palette indexes content, Escape leaves panel searches; with M5P-50, M5P-56.
- TRIM-cut (P2): M5P-33 edge on the pointer's side, say why an edge cannot move.
- SLIDER-pro (P2): M5P-35 full-width sliders, Shift for fine; M5P-36 one step rule. Lane AC owns slider feel (M5P-4): hand these to it or the next lane.
- PLATFORM-labels (P3): M5P-37 Mac key names in every menu, M5P-38 pointer words (extends AC's M5P-14 and M5P-15).
- DESIGN-tokens (P3): M5P-39 to M5P-45 one polish batch with a stylelint rule for raw sizes, radii, easings.
- FIRST-run (P3): M5P-46 to M5P-49 (sample, empty states, Text panel, project names).
- Polish batch 2 (P3): M5P-51 to M5P-57.
