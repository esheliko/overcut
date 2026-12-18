# M5 lane X: final persona journey audit (exit criterion UX)

Exit criterion: "the final phone + tablet journey audit (same journeys as the baseline) shows no P0/P1 at the CapCut bar". Same five
personas and journeys as the mid pass (`docs/m5/journeys-mid.md`), plus Michal on a 1280x800 laptop. The real built app from `m5` at
2c2fe26 (all waves through 3c and lane W), `npm run build`, served by `vite preview` on :4199 (COOP/COEP), Playwright Chromium with touch
emulation and real CDP touch gestures. Nothing was fixed. Shots: `/mnt/project-files/m5/audit-final/` (file names in the last column).
Times IST, 2026-12-13 morning.

**Honest limits.** Software rendering, no GPU: playback and export speed are pessimistic, and the H.264 encoder is Chromium's software one,
which is why sizes are checked against the promise rather than trusted. This Chromium has no AAC encoder, so every MP4 here has Opus sound
(device run decides M5A-7). "Leave the app mid-export" is emulated (hidden + `Page.setWebLifecycleState frozen`), not a real OS freeze.
Share is a stub (`navigator.share` records the file). Captions can not download a model here. CapCut counts come from
`/mnt/project-files/m4/editing-polish/capcut-research.md` and are estimates.

## Verdicts

- **P0: 0. P1: 1. P2: 7. P3: 12.** The one P1 (M5F-1) is export sizes: the WhatsApp and Discord choices promise "fits under 16 MB / 10 MB"
  and made 17.2 MB and 17.1 MB on detailed footage, with no warning on the ready screen. It needs a device check too (hardware encoders
  hold bitrate better), but the app should never break the promise silently.
- **Exit criterion UX: not met by one P1.** Everything the mid pass called P1 (M5A-1 to M5A-5) is fixed or nearly fixed. The newcomer
  journeys now work: Savta Rina shortens a clip with a "Length" button in seconds, a look goes on the whole video with "Apply to all clips",
  Export opens on "Where is it going?", the Effects door speaks plain words, the landscape header is the phone one.
- **Pixels: every effect and transition tested shows on the picture in all four states** (paused, while dragging its slider, touch
  scrubbing, playing) and in the exported file. `journey.mjs` at p390 and d1280: every transition at the first clip's start, the middle and
  the last cut; play with Space and the button, scrub, undo, export: no real issue. Its flags, checked by eye: colour wheels is faint
  (M5F-14), LUT needs a file, sharpen on a smooth still, strobe paused (benign, as its README says), and whip pan "not seen while playing"
  at d1280 (the blend lasts frames 104-106 of a 90-120 transition on flat colour and the software player stepped over it; paused it blends,
  `w-whip-paused.png`).
- **WebGPU flags**: the app starts with no `engine panic` now (M5A-27 fixed); the preview still runs on the WebGL2 fallback and effects show
  (blur 19.7 / 52 %).

## Pixel verification (p390, touch)

Method as in the mid pass: crop of `.canvas` (180x321), same frame with and without the change. Numbers: mean absolute difference 0-255
(and % of pixels changed by more than 12 where useful). Noise floor (frame f vs f+2, no change): 7.0 / 29 %. Clips: 9:16 Mandelbrot
(0-8 s, cut at frame 240) into a 9:16 test pattern.

| change (how the persona applied it) | paused | while dragging its slider | scrubbing (touch, ruler) | playing (3 frames) |
|---|---|---|---|---|
| Gaussian blur (Effects tab, Popular tile) | **yes** 17.1 / 49 %, sharpness 1098 -> 154 | **yes** 11.1 vs before the effect | **yes** 24.2 (f133) | **yes** 28.1 / 28.2 / 27.4 |
| Look "Vivid pop" | **yes** 18.7 / 83 %, saturation 180 -> 210 | **yes** 13.7 (Strength) | **yes** 16.1 | **yes** 22.8 / 21.1 / 21.6 |
| Colour > Adjust > Brightness | **yes** 34.5 / 97 % | **yes** 60.7 | **yes** 57.6 | **yes** 67.7 / 66.4 / 62.0 |
| Dissolve (Transition tab, "To the next clip") | **yes**: pick moves the playhead to f255; 115 at f240, 98 at f246, 66 at f252, 30 at f258, 0 at f232 | **yes** 33.3 (Duration), playhead to f278 on drag (M5A-13, intended) | **yes** 105.9 (f250) | **yes** 103 -> 35 over f249-282 |
| Slide | **yes** 115-129 over f240-268 | **yes** 98.8 | **yes** 119.2 | **yes** 119-140 over f248-279 |
| LUT from a .cube file (Avi, t768) | **yes** 14.6 / 87 % (warmer); Remove puts the picture back (0.7) | - | - | - |
| Ellipse mask, keyframed Scale 100 -> 150 % (Avi, t768) | **yes** (`a06` shots in the notes) | - | - | - |
| Exported file (Michal: Warm film on all, title, Dissolve on all cuts) | warm look, "GREECE 2026" title, Dissolve blending b-roll in at 12.3 s (`m14-file-strip.png`) | - | - | - |
| WebGPU flags run: blur | **yes** 19.7, no panic | - | - | - |

## Personas

### 1. Savta Rina, 72, first smartphone video ever (p360)

Three birthday clips and a song; wants it shorter, with music, sent to the family.

| goal | her taps | CapCut (est.) | mid pass | result |
|---|---|---|---|---|
| open, import 3 clips | 3 (Import media + picker) | 3 | 3 | done, 1.7 s |
| make it shorter | 4 + typing (tap clip, Length, type 4, Done); or tap clip, Length, drag a white end | 2 | 8 after hunting | done |
| add the song | 5 (Tools, Audio, Add music, picker) | 4 | 5 | done: the sheet closes and the music lane shows, "Music trimmed to 0:15 · Undo" |
| send it to the family | 3 (Export, WhatsApp, Export) + Save or Share; 15 s exported in 22 s | 2-3 | 5 | done; 6.78 MB for "about 5.77 MB" |

*"I tapped the clip and there it says Length. Shorter, Longer, or type the seconds: 8. I typed 4."* (`r03-length.png`): the timeline
zooms so both white ends of the clip are on screen and the line under the box says "or drag the white ends". The first hint after import is
plain now: "Tap a clip, then drag its white ends to make it shorter", in the timeline, not on the picture. One trap: with a clip selected,
"Volume" has a music-note icon and she tapped it looking for "add music" (`r06-volume.png`); the sheet also cuts its "Volume / Clean up and
effects" switch at the bottom edge. Export opens on "Where is it going?" with Original ticked and WhatsApp right under it
(`r09-export.png`). The ready screen says "This device made Opus sound: iPhones, WhatsApp and some TVs may play it without sound"
(`r11-done.png`): she picked WhatsApp, so the warning lands on exactly her case (M5F-2, device run).

### 2. Yoni, 12, CapCut habits (p390)

| goal | taps | CapCut (est.) | result |
|---|---|---|---|
| three fast cuts | 6 (swipe + Split, x3) | 6 | done: each 48 px swipe moved exactly 2 s; notice "Split 2 clips at 00:06:00" (M5F-10) |
| a filter on everything | 3 (Effects, Vivid pop, Apply to all clips) | 3 | done: "Applied Vivid pop to 5 clips · Undo", fx badges on every clip (`y05-applyall.png`) |
| text | 4 + typing (Close, Tools, Text, Add text) | 3 + typing | done, typed straight into the selected text |
| a transition | 3 after a pinch (pinch, tap the cut button, Slide) | 2 | done; the cut buttons are not drawn at the default zoom next to 2 s pieces (M5F-5); "Apply to all cuts" scrolls out of view on pick (M5F-3) |
| speed ramp | 4 (More, Speed, Ramp, Bullet time) | 3 | done; a "ramp" badge on the clip now (`y20-bullet.png`) |
| hold and drag to reorder | 1 | 1 | done: the collapsed tiles show thumbnails now (`y23-dropped.png`) |

*"Where's Speed? Oh, More, first one."* Speed is the first item under More for clips with sound, but sits on the strip itself for text and
silent clips (M5F-9). Trying to scroll the transition sheet up, his thumb started on the Duration slider and changed it from 1 s to 1.7 s;
Undo then removed the whole transition, not just the drag (M5F-4, `y13-slide-scrolledup.png`).

### 3. Michal, 41, parent, never edited (p390, then the 1280 laptop)

Holiday clips (16:9 talking clip, 16:9 b-roll, a 9:16 clip, a photo): "make it nicer", a title, a fade between clips, export and share.

| goal | p390 taps | d1280 clicks | CapCut (est.) | mid pass | result |
|---|---|---|---|---|---|
| import 4 items | 3 | 2 | 3 | 3 | done |
| "make it nicer" on the whole video | 5 (Effects, Pick the clip on screen, Looks, Warm film, Apply to all clips) | 5 | 3 | 14 | done; "Applied Warm film to 3 clips · Undo" (`m06-all.png`) |
| a title | 3 + typing (Text, Big title, type) | 3 + typing | 2 + typing | 4 + typing | done; the words are selected, ready to type |
| a fade between all clips | 3 per cut (swipe, cut button, Dissolve); "Apply to all cuts" is above the visible part of the panel after the pick | same | 2-3 | 4 per cut | done per cut; done for all only if she scrolls up (M5F-3, `m10-dissolve.png`, `md06-dissolve.png`) |
| export and share | 3 (Export, Export, Share): 33 s in 97 s | 3 | 2-3 | 3 | done; **17.2 MB for "About 12.7 MB"**; WhatsApp "fits under 16 MB" also made 17.2 MB; on the laptop Discord "fits under 10 MB" made 17.1 MB (M5F-1) |

*"Effects, transitions and looks: tap a clip, then pick. Fine, Pick the clip on screen."* (`m02-effects.png`) The look tiles show her own
picture (they fill in a few seconds after the Looks chip is opened). The exported file has the look, the title and the Dissolve
(`m14-file-strip.png`). On the laptop the Details panel offers "Effects, transitions and looks" when nothing is selected, and the export
dialog shows all destinations at once (`md10-export.png`).

### 4. Avi, 35, prosumer (t768 touch tablet)

| goal | taps | CapCut (est.) | result |
|---|---|---|---|
| keyframe Scale 100 -> 150 % | 3 + seek (diamond, move playhead, type 150) | 4 | done; "Scale: keyframe added" is announced |
| ellipse mask | 4 (Effects, Mask, Add mask, Ellipse) | 4 | done |
| LUT from a .cube file | 5 (search "LUT", LUT, Import LUT file..., picker) | 5 | done (14.6 diff); Remove restores the picture at once (the lane L row is fixed) |
| captions | 2 then the model card | 3 | the card is plain now: "Recommended: small and quick, fine on phones too. Download (152 MB, once)" (`a11-captions-model.png`) |
| export settings | 2 (Export, Advanced) | 2 | MP4 / WebM, quality, loudness targets, transparent background |
| letter keys | T, U | - | "Speed: 2× (selected clip) · key T · Undo", "Slide tool · key U" (M5A-25 fixed) |

Selecting a clip opens its Edit panel. While smooth-editing copies are being made, a bare "16%" sits beside Play and pushes the Canvas
button past the right edge (x 773 on a 768 px screen) until it finishes (M5F-13, `a01-imported.png`). With no effects the Effects tab is a
normal row now (M5A-15 fixed). Copy / Paste effects say "Copied 1 effect" and "Pasted onto 1 clip".

### 5. Dana, 55, non-technical (p360 portrait and landscape)

| goal | taps | result |
|---|---|---|
| rotate while a look is selected | 0 | look, selection and sheet kept; landscape uses the phone header now; the Effects tabs scroll with cut labels, the timeline "More" is under the panel, the clip rail's last items are below the edge (M5F-6, `d02-landscape.png`, `d08-landscape-idle.png`) |
| rotate back | 0 | fine (`d04` in the notes) |
| leave mid-export, come back | 0 | emulated hide + 15 s freeze at 4 %: back at 49 %, "Export paused while OverCut was in the background, continuing", finished; the status line is half under the footer (M5F-16, `d06-back.png`) |
| "Tell me when it's done" | 1 | in the footer now, fully visible (M5A-8 fixed) |

## Edge paths

| path | result |
|---|---|
| Android back gesture with a sheet open | closes the sheet, stays in the editor; more Backs stay in the editor, undo kept |
| 320x568 | no horizontal page scroll in the editor, Effects or Export; the clip strip scrolls with "Tools" cut and an arrow, the Effects tabs cut at "Colour", A1 label overprints "mp48s" (M5F-18, `e07-320-sel.png`) |
| Try the sample, first open | 2.7 s to a playable 8 s clip, hint shown once |
| cancel export, export again | back to the dialog, nothing lost |
| pinch on the picture | scales the clip (2.3x), as CapCut |
| music clip at p360 with three lanes | the music lane is about 22 px tall with its label crossed by the volume line (M5F-7, `r2-03-music-tap.png`) |
| tablet landscape 1024x768 | full desktop-style layout, no overflow |
| Overlay with a clip selected (d1280) | opens "Choose an overlay" (device, or a project clip) instead of using the selected clip (FU-24, M5F-20) |
| Go to time (d1280), S to split, Tab focus | "5s" + Enter goes to 0:05; S splits with a notice; focus ring visible on Play |

## Re-check

| row | verdict | evidence |
|---|---|---|
| M5A-1 make it shorter | fixed | Length on the strip, seconds, timeline fits the clip with both ends (`r03-length.png`) |
| M5A-2 look on all clips | fixed | Apply to all clips + "Applied ... to N clips · Undo" (`m06-all.png`) |
| M5A-3 landscape Effects | partly: tabs no longer overlap, but scroll with cut labels; timeline More and rail end still cut | M5F-6 |
| M5A-4 export destination first | fixed | `r09-export.png`, `m11-export.png` |
| M5A-5 Effects door with nothing selected | fixed | "Pick the clip on screen", "Effect over several clips" (`m02-effects.png`) |
| M5A-6 size estimate | still open, now worse: capped presets break their cap | M5F-1 |
| M5A-7 AAC for iPhones | not testable here (no AAC encoder in this Chromium); ready screen warns | M5F-2, device run |
| M5A-8 Tell me when it's done | fixed | `d06-back.png` |
| M5A-9 reorder tiles | fixed | `y23-dropped.png` |
| M5A-10 split notice | partly: no surprise selection, but "Split 2 clips at 00:06:00" | M5F-10 |
| M5A-11 trim hint | fixed on phones; laptop and tablet keep "Drag an edge to trim · ✂ splits at the playhead" | M5F-19 |
| M5A-12 transitions on all cuts | the button exists but is out of view after the pick | M5F-3 |
| M5A-13 playhead jumps on Duration drag | intended (kept) | |
| M5A-14 music hidden behind the sheet | fixed | `r08-music.png` |
| M5A-15 stretched Add effect (t768) | fixed | `t01-fx-empty.png` |
| M5A-16 transition tiles at p360 | fixed: 6 popular tiles in view | `y11-transition.png` |
| M5A-17 captions model card | fixed | `a11-captions-model.png` |
| M5A-18 fling | partly: slow swipes 1:1, a fast swipe still flies about 40 % further and does not settle on a cut | M5F-11 |
| M5A-19 Saved sign on phones | fixed (tick beside the name) | |
| M5A-20 tiles from her own frame | fixed (Looks fill in after a few seconds) | `y03` in the notes |
| M5A-21 resolution words | fixed ("About 5.77 MB, fits under 16 MB") | |
| M5A-22 desktop header in landscape | fixed | `d02-landscape.png` |
| M5A-23 undo says Exposure | fixed ("Undo Brightness") | |
| M5A-24 ramp badge | fixed | `y20-bullet.png` |
| M5A-25 letter keys silent | fixed | notices for T and U |
| M5A-26 "Tap +" with no + | fixed ("+ Add media", "Tap here to add media") | |
| M5A-27 WebGPU panic | fixed: no panic; still WebGL2 underneath | |
| M5A-28 export thumbnail | fixed (first frame) | `m11-export.png` |
| M5A-29 strip cut at p360 | fixed at 360; at 320 the strip scrolls | M5F-18 |
| UX-0a newcomer doors | fixed, except M5A-10 and M5A-18 (partly) | above |
| UX-0b Apply to all | looks fixed; transitions hidden after the pick | M5F-3 |
| FU-17 Speed under More, photo Crop under More | keep: Yoni found Speed on his second tap (first item under More); a photo shows Edit on the strip (Crop & flip inside) and Crop first under More. Only Speed's moving place is a problem | M5F-9 |
| FU-24 Overlay ignores the selected clip | still open (a clear picker; low value) | M5F-20 |
| FU-24 title outline suggestion, bold-only fonts | not re-tested in depth; Style still offers Sans / Serif / Display | open |
| FU-24 A8 empty half before the centre playhead | intended: the phone timeline centres the playhead like CapCut | |
| FU-24 phone strip arrow, small labels, Go to time box, focus frame, Split shortcut | fixed at 360 px and up (arrow only at 320); Go to time takes "5s"; focus ring visible; S splits with a notice | |
| lane V FT5-11 chords for copy/paste effects, nested | open (needs owner keys) | |
| lane V FT5-6 three tab stops per parameter | open | |
| lane V FP4-10 built-in presets | open: Presets has only "Save these effects as a preset" | |
| lane V backlog 9 per-track meters, multi-clip volume | open | |
| lane L row: LUT removal stays graded | fixed: Remove gives 0.7 vs the source | |

## Findings

Severity as in `/mnt/project-files/m4/editing-polish/harness/BRIEF.md`.

| id | sev | persona/view | finding | better design | shot |
|---|---|---|---|---|---|
| M5F-1 | P1 | Michal p390, d1280; Rina p360 | Export size promises break: Original "About 12.7 MB" made 17.2 MB (+35 %); WhatsApp "fits under 16 MB" made 17.2 MB; Discord "fits under 10 MB" made 17.1 MB (4.0 Mbit/s against a 2.2 Mbit/s budget); Rina 5.77 -> 6.78 MB. The app asks the encoder for the right budget (`videoBitrate` caps it); the software H.264 encoder overshoots it by up to 45 % on detailed footage, and nothing compares the finished file with the cap | After encoding, compare the size with the cap; if over, re-encode once at bitrate x (cap / size) x 0.95 before showing "ready", or say "17 MB is over WhatsApp's 16 MB: Make it smaller"; estimate from the encoder's measured first seconds; check the hardware encoders in device run 2 | m11-export.png, md11-discord-done.png, m12-done.png |
| M5F-2 | P2 | Rina p360 | WhatsApp picked, file made with Opus sound, and only the ready screen says WhatsApp and iPhones may play it silent (container has no AAC; device run 1 decides) | When the device has no AAC, say it on the WhatsApp choice before export and suggest the route that works on that phone; never offer "WhatsApp" as a fit when the sound will not play there | r11-done.png |
| M5F-3 | P2 | Yoni, Michal p390; Michal d1280 | After picking a transition the panel scrolls so Duration and the tiles show; "Slide, 1.7 s", "Apply to all cuts", Remove, Pace and Direction are above the visible part. M5A-12's button exists but nobody sees it | Keep the picked transition card with "Apply to all cuts" pinned at the top of the panel (CapCut: "Apply to all" sits at the panel's top left), or put "Apply to all cuts" in the Undo notice after a pick | m10-dissolve.png, md06-dissolve.png, y15-top.png |
| M5F-4 | P2 | Yoni p390 | A vertical swipe that starts on a slider changes the value (transition Duration 1 -> 1.7 s while scrolling the sheet); Undo then removes the transition itself, because the pick and the drag are one undo step | On touch, sliders start only on a horizontal drag (vertical = scroll the sheet); the pick and each slider drag are separate undo steps | y13-slide-scrolledup.png |
| M5F-5 | P2 | Yoni p390 | At the default phone zoom (24 px/s) no transition button is drawn on cuts next to short pieces (after three 2 s splits there were none on screen); they appear only after a pinch to 60 px/s | Draw the cut button on every cut, centred, shrinking to a 24 px mark with a 44 px hit area; CapCut shows the white cut button at any zoom | y09-desel.png, y10-pinch.png |
| M5F-6 | P2 | Dana p360 landscape (640x360) | Effects tabs scroll sideways with cut labels ("ffects", "Transit", Colour and Mask off the panel); the timeline header's More is under the panel; the clip rail's More and Back to tools are below the bottom edge; the "Music trimmed" notice covers the rail | Panel tabs as icons + short labels that fit 230 px, or a two-row tab grid; rail scrolls with a visible cue or packs 5 items + More; notices over the picture column only | d02-landscape.png, d03-landscape-trans.png, d08-landscape-idle.png |
| M5F-7 | P2 | Rina p360 | With video, its sound and music (three lanes) and a clip selected, the music lane is about 22 px tall and its name is crossed by the volume line: hard to tap to lower the music | Minimum 44 px lanes on touch, the timeline scrolls vertically or the sound lane folds into its clip | r2-03-music-tap.png |
| M5F-8 | P2 | Rina p360 | The clip's Volume has a music-note icon, so "add music" taps it; its sheet cuts the "Volume / Clean up and effects" switch at the bottom edge | Speaker icon for Volume; the part switch at the top of the sheet like Video / Audio / Speed | r06-volume.png |
| M5F-9 | P3 | Yoni p390 | Speed's place moves: on the strip for text and silent clips, first item under More for clips with sound, and a tab in the Volume sheet. FU-17: found in 2 taps, so keep it under More, but keep its place stable | Same strip order for every clip (CapCut: Split, Speed, Volume, ...); if sound pushes Speed off, put Volume under More instead | y20-bullet.png |
| M5F-10 | P3 | Yoni p390 | "Split 2 clips at 00:06:00": a linked picture and sound count as 2 clips, and the time is in frames format | "Split at 0:06" | y02-split3.png |
| M5F-11 | P3 | Michal p390 | A fast swipe aimed at the 12 s cut landed at 16.2 s (about 40 % further than the finger) and did not settle on the cut; slow swipes are 1:1 now | Settle on the nearest cut when a fling ends within ~0.5 s of one, with a tick | m09-atcut.png |
| M5F-12 | P3 | Yoni p390 | At Fit zoom (13 px/s), 2 s pieces are blank grey boxes: no thumbnail, no fx badge | Draw a cropped thumbnail and a dot for effects in any clip wider than 8 px | y21b-fit-later.png |
| M5F-13 | P3 | Avi t768, Michal d1280 | A bare "16%" spinner beside Play while smooth-editing copies are made; on t768 it pushes the Canvas button off the right edge | Words ("Preparing smooth playback 16 %") in the Media panel or under the picture; fixed-width player bar | a01-imported.png, md01-imported.png |
| M5F-14 | P3 | journey.mjs p390, d1280 | Colour wheels starter barely changes the picture (3.1 diff: whites go cream, blacks go blue, midtones stay) | A starter that moves midtones too, so the first pick shows | jr-wheels.png |
| M5F-15 | P3 | edge, p360 | For a 360p project, Original says "Same file as YouTube 1080p, Facebook" | Name the preset without "1080p" when it does not upscale, or drop the line | e10-cancelled.png |
| M5F-16 | P3 | Dana p360 | Export progress lines ("The video is made from your project as it was...", "Export paused while OverCut was in the background, continuing") are half under the sticky footer | Fit the progress text above the footer at 640 px (shorter text, or smaller picture) | d06-back.png |
| M5F-17 | P3 | Yoni p390 | Transition tiles are words only, while effect and look tiles show her own frame | Small still or looping preview per transition from the two clips around the cut (CapCut: animated thumbnails) | y11-transition.png |
| M5F-18 | P3 | edge, 320x568 | The clip strip scrolls with "Tools" cut, the Effects tabs cut at "Colour", the A1 label overprints "mp48s" | At 320, 5 strip items + More; tabs fit; clip name drops before the length badge | e07-320-sel.png |
| M5F-19 | P3 | Michal d1280, Avi t768 | The laptop and tablet first hint still says "Drag an edge to trim · ✂ splits at the playhead"; phones got the plain sentence | The same plain sentence everywhere ("Click a clip, then drag its white ends to make it shorter") | md01-imported.png |
| M5F-20 | P3 | Michal d1280 | Overlay with a clip selected opens a picker instead of putting the selected clip on a new track (FU-24) | Use the selected clip when it is not already an overlay; picker otherwise | v01-overlay.png |
| M5F-21 | P3 | Dana p360 landscape | The landscape Export dialog shows only the size; "Where is it going?" is below the fold | Two columns in landscape: picture + size left, destinations right | d09-landscape-export.png |

## What worked (keep it)

Length in seconds with the clip fitted on screen; plain first hint in the timeline; Apply to all clips with a counted Undo notice; Export
destination first with Original ticked and the first frame as thumbnail; music trimmed to the video with a 2 s fade out and the sheet
closing to show it; captions model card with one recommended download; ramp badge; reorder tiles with thumbnails; letter-key notices;
Copied / Pasted notices; pinch on the picture to scale; Android back closes sheets; rotation keeps state; no page overflow at 320 px;
WebGPU flags start clean; every effect and transition visible in all four states and in the file.

## Proposed ledger rows

- EX-cap (P1): M5F-1 size check after encode + one re-encode or a plain "too big" choice; recheck on S24 / iPhone 14 in device run 2.
- UX-x1 (P2): M5F-3 pinned "Apply to all cuts", M5F-4 slider vs scroll and undo steps, M5F-5 cut buttons at any zoom.
- UX-x2 (P2): M5F-6 landscape panel tabs and rail, M5F-7 touch lane height, M5F-8 Volume icon and part switch.
- EX-aac (P2): M5F-2 AAC check per device before export (device run 1).
- Polish batch (P3): M5F-9 to M5F-21.
