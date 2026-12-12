# M5 lane 0: phone and tablet journey baseline

Audit of every M1-M4 flow on phone and tablet sizes, from the `m5` branch (17a6a53) built with `npm run build` and served by a static
server with COOP/COEP. Driven with Playwright Chromium and the M4 harness (touch emulation, real CDP touch drags). Nothing was fixed.
Shots: `/mnt/project-files/m5/audit0/` (named in the last column). Times in IST.

**Honest limits.** Container has software rendering and no GPU, so playback and export speed are pessimistic. No real OS: a simulated
`visibilitychange` does not suspend the page like iOS/Android do, so journey 11 shows only that the UI survives, not that the export does.
Captions could not run (huggingface.co is blocked here). p360 was driven end to end; p390 and t768 were driven on the layout, sheets,
trim, export and Effects/Edit panels and compared; d1280 only as the comparison. LUT, chroma key, adjustment layer, nested clip, shapes
and subtitle import were located (Effects list, Edit panel, Add as overlay) but not exercised step by step on touch: see "Not covered".
CapCut figures come from `m4/editing-polish/capcut-research.md` and are estimates.

Views: p360 = 360x640, p390 = 390x844, t768 = 768x1024 (portrait tablet), d1280 = 1280x800 (mouse).

## Layout facts that explain most findings

| view | picture | timeline | tool UI |
|---|---|---|---|
| p360 | 120x200 px while a sheet is up | 155 px idle (2 lanes), 90 px with a sheet (1 lane) | bottom strip 56 px, tool sheet opens at half: 209 px of body (Effects body is 572 px, Colour 1535, Transition 1273, Export dialog 1371) |
| p390 | 180x321 | 243 idle, 90 with a sheet | sheet body 297 of 654 (Effects), 261 of 571 (Speed) |
| t768 portrait | 319x567 (large) | 214, 2 lanes, no sheet | desktop-style: left rail + 270 px side panel + bottom toolbar; selecting a clip does NOT open its panel (Edit rail tab needed) |

## Journeys

Taps counted from a cold state, a drag counts 1, the picker counts 2 (open + choose). CapCut = estimate from the research file.

| # | journey | p360 / p390 | t768 | CapCut (est.) | result |
|---|---|---|---|---|---|
| 1 | first open, import 3 clips + song + photo | `/` opens an empty editor with one "Import media" button (no templates, no sample on the first screen). Import via picker = 2 taps, 1.7 s; canvas auto-set to 9:16 with a notice that stays on the picture | same, plus media grid in the side panel | 6 taps | done; the song (30 s) outlasts the 8 s clip, so a "Sound runs 8.1 s past the video" nag appears and the project is 0:30 |
| 2 | cut, trim, split, reorder, delete, undo | scrub 1 drag (1:1, 0.5 s); select + Split = 2 taps (1.6 s); Delete 1 tap; Undo 1 tap; reorder by long-press drag worked only after a 600 ms hold and the result was unclear; trim: clip end is off screen at the centre playhead, so a pinch/scroll is needed first (pinch 1 gesture) | trim 1 drag after select, ripple closes the gap (works first time); toolbar has Split/Delete/Duplicate always visible | split 3, delete +2, trim 2, reorder 2 | done with pain on phone, done on tablet |
| 3 | speed + speed ramp | select, Speed (strip, scrolled), 4 taps for 2x; ramp presets (Ease in, Bullet time, Montage, Hero moment) are below the fold at p360 (ramp curve point targets 44 px) | Speed button in the bottom toolbar, panel in the side column | 4 / 5-6 | done with pain at p360 |
| 4 | text/title, shapes | Back to tools, Text, Add text = 3 taps from a selected clip (2 from nothing selected); keyboard-sized text box then fonts at the sheet's bottom edge; picture shrinks to 140 px tall. Shapes: reached via Add as overlay (picker of project clips); no shape shortcut seen | Text rail, panel beside the picture | 9-12 | done, cramped |
| 5 | captions from speech, subtitles | Captions, Make captions = 2 taps, then an AI-models dialog: Whisper tiny 152 MB (hosted on huggingface.co) must be downloaded first. Subtitle import not found in the strip (see B0-24) | same | 4-5 (cloud, no download) | blocked at the 152 MB download |
| 6 | audio: music volume, fades, ducking, voice-over | Audio sheet: Add music / Voice-over buttons (2 taps to start voice-over); with the music selected, Volume sheet: volume, Fade in, Fade out; only 3 of ~10 rows visible (body 173 of 685 px) | panel column, scroll | volume 3 / fade 3 | done with pain |
| 7 | effects, looks, transitions, colour, LUT, masks, chroma, adjustment, nested | Effects sheet: tabs Effects / Transition / Colour / Mask; at p360 no effect tile is visible without scrolling the sheet or enlarging it; Colour holds Adjust + 40 looks + colour tools in one 1535 px scroll; Mask = one Add mask button; transition button also sits on each cut in the timeline (1 tap) | Effects rail: the grid is visible (list of 10+ items in a 270 px column) | filter 6-8 / transition 4 | done with pain at p360, ok on tablet |
| 8 | keyframes | Keyframe strip item shows a hint; keyframe diamonds live in the Edit panel (Position X/Y, Scale, Rotation, Opacity), each 44 px, only 2 rows visible at p360 | all five rows + diamonds visible | 7+ | works, buried at p360 |
| 9 | export, progress, cancel, share/save | Export = 1 tap opens a 1371 px dialog (Video / GIF & stills / Sound only, 1080p/720p/480p, fps, destination presets: Original, TikTok/Reels/Shorts, ...), sticky Export button, TikTok preset preselected for a tall project; progress screen: 2 % at 3 s, 24 % at 18 s (software rendering), frames count, Hide, Export another, Cancel export (1 tap, returns to the dialog) | same layout in a dialog | 3 | done |
| 10 | projects: library, rename, reopen, open-with | Projects (1 tap): list with thumbnail, size, duration, clip count, `...` menu, Try the sample, Import file, New project; reload keeps the project and its media; menu (3 dots): Theme, Smooth scrubbing, Commands, New/Open/Save/Save as/Versions/Help/Privacy/About; "open-with" (OS file handler) could not be tested in a container | | | done |
| 11 | app hidden mid-export | simulated hide for 5 s: export kept running (33 % after return), UI intact; a real suspended page was not testable here (B0-12) | | | not conclusive |
| 12 | rotate 360x640 -> 640x360 | no horizontal overflow, but the tool strip becomes a vertical rail that shows one item ("Replace") with the rest scrolled off to the left; picture 100x170; timeline half the screen | | | done with pain |

## Findings

Severity as in the M4 audit BRIEF: P0 loses work or blocks the task; P1 a normal user gets stuck or CapCut is clearly better; P2 real friction;
P3 polish. No P0 found. 9 P1, 13 P2, 5 P3.

| id | sev | view | finding | better design | shot |
|---|---|---|---|---|---|
| B0-1 | P1 | p360, p390 | The tool sheet opens at half height and hides everything it is for: on Effects at p360 only the tab bar, "Hide the list", the search field and the first chip row show; no effect tile is visible without a scroll (body 209 of 572 px). At p390 the first tile row is still cut off. The user sees controls but nothing to pick. | Open Effects/Transition/Looks at a height that shows the first row of tiles (or lead with the tiles and fold search/category chips); CapCut shows a visible strip of tiles at once. | p360-j7-Effects, p390-m-effects |
| B0-2 | P1 | p360 | The sheet shrinks the timeline to one lane (90 px) and the picture to about 120x200 px; you can no longer see the clip you are editing in context, e.g. the other lanes or neighbouring cuts. Audio, Speed and Colour edits happen on a thumbnail picture. | Let the sheet share height with a tall timeline only on demand; keep the picture at least 40 % of the screen; add a one-tap "full sheet" and "hide sheet" toggle. | p360-t-strip-speed |
| B0-3 | P1 | p360 | Colour is one 1535 px scroll (Adjust sliders, 40 looks, colour tools, My looks) seen through a 209 px window: about 1/7 per screen, and sliders at the bottom edge are hard to hit. Same shape for Transition (1273 px) and the Volume and fades sheet (body 173 of 685 px: 3 rows of ~10). | Break long sheets into tabs or sections that fit one screen (Adjust / Looks / Tools) with the sheet at its natural height. | p360-j6-strip-volume |
| B0-4 | P1 | p360, p390 | The "Canvas set to 9:16 from clip1-beach.mp4 / Change" notice sits on the picture foot after import and stays there across Media, Effects, Speed, Audio and even the Projects screen; on the timeline-lane region it covers the third lane, so a tap on a lane meant for a music clip hit "Change" and opened the Canvas dialog. | Auto-dismiss after ~4 s, never overlay the timeline hit area, never persist across screens; keep "Change" in the Canvas tool. | p360-01-imported, p360-j2-split, p360-j10-projects |
| B0-5 | P1 | p360 | Trimming a clip's end on the phone: with the fixed centre playhead the clip's right edge is usually off screen (an 8 s clip at 24 px/s is 192 px wide starting at the centre). A user has to pinch or scroll first; there is no cue for that. | Auto-scroll or auto-zoom so a selected clip's edges are in view when a trim handle is touched; keep a "trim to playhead" strip button. | p360-j2-split |
| B0-6 | P1 | p360, p390, t768 | Songs longer than the video are kept whole. Import of one 8 s clip + one 30 s song gave a 0:30 project with a black tail, a "Sound runs 8.1 s past the video / Trim to the video" nag, and export defaulting to 0:30. | Trim music to the video length on import (with a visible handle to extend), as CapCut does; no nag for a default. | p360-j6-strip-volume |
| B0-7 | P1 | p360 | Captions need a 152 MB Whisper tiny download (hosted on huggingface.co) before first use, with no storage or Wi-Fi hint beyond the size; CapCut starts in about 4 taps with no download. On a phone on mobile data this is a wall. | Ask once, show "on Wi-Fi only" and remaining storage, offer a smaller model, resume the download, then continue to captions automatically. | p360-j5-captions |
| B0-8 | P1 | t768 | Selecting a clip does not show its settings: the side panel stays on Media until the Edit rail item is tapped (1 extra tap on every clip), and the panel is only 270 px wide with 8 sliders in a column (position, scale, rotation, opacity) while the 320x567 picture next to it is large. | On tablets, selecting a clip opens its panel; widen the panel to 360 px or let the user drag it, and shrink the picture. | t768-t1-sel, t768-t2-trim |
| B0-9 | P1 | p360 landscape (640x360) | Rotating shows a vertical tool rail with only one item visible ("Replace", the rest scrolled off to the left, x = -512), picture about 100x170 px, the timeline in the right half with a "Drop media here" placeholder. | Landscape phone: picture left, timeline lanes full width at the bottom, tools as a left rail of 44 px icons with a scroll hint; rotation must keep the selection and the scroll position. | p360-j12-landscape-sel |
| B0-10 | P2 | p360 | The Media sheet shows a single row of tiles with the "+" buttons overlapping the thumbnails, the names cut ("photo.jpg" half hidden behind the strip) and the picture dimmed behind it. Tile actions are three 44 px buttons stacked on top of the picture. | One tile per row, or a 3-column grid with the Add button as the whole tile and the menu in a corner. | p360-r-strip-media |
| B0-11 | P2 | t768 | Media cards: "On the timeline" badge truncated, "Smooth editing copy" toggles with "Preparing..." stacked on the card, the "..." and "+" buttons placed on top of the thumbnail. | Simplify the card; move "smooth copy" into the clip's details. | t768-t1-sel |
| B0-12 | P2 | p360 | Export says "Keep this page open". A real phone suspends a background page, which kills the export; the app has no wake lock or resume text. (Container could not prove it.) | Background-capable export (M5 lane B), plus keep-awake while exporting and "resume where it stopped". | p360-j9-progress |
| B0-13 | P2 | p360 | Selecting a clip replaces the strip with a 12-item strip (Split, Delete, Effects, Speed, Edit, Crop, Duplicate, Replace, Extend, Detach, Keyframe) where only 5 show at once and "Back to tools" is the first item; adding text with a clip selected takes Back to tools, Text, Add text (3 taps vs 2). Same cut-off pattern as CapCut, which the research calls a known complaint. | Keep Split/Delete/Effects/Speed as a fixed row and put the rest in one "More" sheet; add an edge fade to hint at the scroll. | p360-j2-split |
| B0-14 | P2 | p360 | After one tap on Delete the strip's Delete looked greyed in the split screenshot yet reported enabled (isDisabled false). The visual and the state disagree, so a user does not know whether Delete will work. | One clear enabled/disabled style. | p360-j2-split |
| B0-15 | P2 | p360 | Reorder: long-press 600 ms then drag moved the clip, but there is no collapsed-thumbnail mode like CapCut's; the destination is hard to judge on a 24 px/s timeline. | Long-press collapses the main track to equal thumbnails (CapCut) with an insertion line. | p360-j2-reordered |
| B0-16 | P2 | p360 | Text: after Add text the sheet shows the text field first (the soft keyboard will take another ~300 px), then Length, then Sans/Serif/Display at the bottom edge (639 px of 640). Colour, size and position are below the fold. | Two-step: type, then tick; then style tabs (Font, Colour, Style) in a short sheet over the picture; drag on canvas to place. | p360-j4-text |
| B0-17 | P2 | p360 | Speed ramp: the ramp presets (Ease in, Ease out, Bullet time, Montage, Hero moment) and the curve are below the preset speeds, 280 px down; the ramp points are 44 px but sit at the edges of a tiny graph. | Put the ramp curve in its own tab with the curve at a usable size. | p360-t-strip-speed |
| B0-18 | P2 | p360, p390 | Keyframe diamonds are in the Edit panel, next to each of 5 properties, 2 visible at a time at p360; the "Keyframe" strip item only shows a hint. CapCut estimate: 7+ taps, here: select, Edit, scroll, diamond, scrub, change = 6+. | A keyframe bar under the picture (diamond + prev/next) while the Edit panel is open. | p360-t-strip-speed |
| B0-19 | P2 | p360 | After reload the history survives in an odd state: Undo disabled, Redo enabled (and "Undo import of photo.jpg" stays in the label before reload). A user may press Redo and change the project. | Reset the history on reload or restore it in full. | p360-j10-reload |
| B0-20 | P2 | p360 | Track header buttons Mute / Solo are 24x24 px (under 44) and sit at the lane edge; the "V1" header toggles are small too. | 44 px targets, or a long-press menu on the header. | p360-01-imported |
| B0-21 | P2 | p360 | A first-time user sees a black empty picture and one button; no "Try the sample" on that screen (it exists only in Projects, 2 taps away). | Put sample/new-from-template on the empty state. | p360-00-first |
| B0-22 | P2 | p360 | "Drop media here" is shown on touch phones and tablets where nothing can be dropped. | Show "Tap + to add media" on touch. | t768-t1-sel |
| B0-23 | P2 | p360 | Opening the AI models / captions flow tried to connect to huggingface.co twice before the Download button was tapped (the proxy logged two refused connections). That conflicts with "no network calls on by default" if the call is not a pure user action. Needs a check by the owner of that code. | Make no request until Download is pressed; show size from a bundled table. | p360-j5-captions |
| B0-24 | P3 | p360 | Subtitles (SRT import) were not found in the strip or in the Captions sheet at the first level. | Add "Import subtitles" to the Captions sheet. | |
| B0-25 | P3 | p360 | The export dialog's preview is a landscape letter box for a 9:16 project. | Show the real aspect. | p360-j9-bottom |
| B0-26 | P3 | p360 | "Speed", "Edit", "Crop" give the same Edit panel (Crop opened the Edit panel, not a crop tool), so the strip promises a tool it does not open. | Open the Crop tool directly (the on-picture crop handles). | |
| B0-27 | P3 | t768 | Portrait tablet uses a desktop layout with a mouse-sized timeline toolbar (44 px, many icons: ripple, snap, link). Fine to use, but no tablet-specific shortcut (bottom strip, large picture), so the tool UX differs from phone. | Decide in M5 whether tablet is "big phone" or "small desktop". | t768-t1-sel |
| B0-28 | P3 | all | Hints ("Drag an edge to trim · scissors splits at the playhead") are good but stay on a tiny phone for a long time and cover the lanes. | Show once, 3 s. | p360-j12-landscape-sel |

## Not covered (said plainly)

Shapes, subtitles import, LUT import, chroma key, adjustment layers and nested clips were not driven on touch; they exist (Effects list: Chroma key,
Key; Edit panel; Add as overlay picker) and inherit B0-1 to B0-3. p390 and t768 were measured, not run through all 12 journeys. Open-with, a real
backgrounded export, a real soft keyboard, haptics and thermal behaviour need the device runs (S24, iPhone 14) planned for M5.

## Proposed ledger rows

1. Sheets: height rule for the tool sheet (B0-1..3, 8, 10, 16, 17): show the first row of tiles, split long sheets into tabs.
2. Notices: short-lived, never over the timeline or across screens (B0-4, B0-28).
3. Trim/zoom assist for phone (B0-5, B0-15).
4. Music trims to the video on import (B0-6).
5. Model download UX and no-network-until-pressed check (B0-7, B0-23).
6. Tablet: selection opens the panel, wider panel, cleaner media cards (B0-8, B0-11, B0-27).
7. Landscape phone layout (B0-9).
8. History after reload; 44 px track-header targets (B0-19, B0-20).
