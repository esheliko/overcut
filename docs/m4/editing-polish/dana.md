# Audit 5 (after round 9): Dana, p390 touch

## 1. Persona and setup
Dana, 27, weekly CapCut reels on her phone, impatient, thumbs only, never reads help. View p390 (390x844, touch), build at :4224, first look at `/`, then import of clip1-beach, clip2-city, clip3-food, song.mp3, photo.jpg in one pick (the hidden input stands in for the picker = 2 taps). Software rendering: playback and export speed not judged. Scripts and screenshots: /tmp/ep/audit5/dana/. Gesture timings are CDP touches at 25-60 ms per step.

## 2. Tasks
| task | actions (OverCut) | CapCut (est.) | time | result |
|---|---|---|---|---|
| Import 4 files + photo | 2 (picker) | 6 | 5 s | done; everything auto-lands on the main track in order, project turns 9:16 by itself, toast "Sound runs 6.1 s past the video" |
| Trim beach start | tap clip, 1 drag on handle | 2 | 3 tries | done with pain: a 12 px drag cut 2.6 s (playhead/scroll runaway, D1) |
| Reorder, food first | 1 pinch-out to see it + 1 long-press-drag | 2 | 1 try | done (good: single gesture) but see D9 |
| Split city, delete middle | tap clip, scrub drag, Split, scrub drag, Split, tap middle, Delete = 7 | 7 | 2 tries | done with pain: my second tap hit a neighbouring sliver; ripple closes gap silently |
| Title "Lisbon 2026", big | Text, Add text, type, drag Size = 4 + close | 9-12 | 1 try | done with pain: "big" breaks the frame (D2) |
| Photo overlay in corner for 3 s | Overlay, pick, Edit, corner, Length, type 3, Set = 7 | 6-8 | 1 try | done; best flow of the walk |
| Transition between two clips | tap square, scroll list, tap Dissolve = 3 | 4 | 1 try | done with pain (D8, D10) |
| Song ends with video | tap song, Volume, End with the video = 3 | 5+ | 1 try | done, clearly better than CapCut |
| Song volume | drag slider = +1 | 3 | 1 try | done |
| 5-7 lanes visible, thin-lane select/trim | tap lane, drag edge | n/a | 1 try | done: 7 lanes fit without scrolling, trim to 3.0 s snapped with guide |
| Undo a mistake | 1 tap (label names the action) | 1 | 1 s | done |
| Export for TikTok, cancel | Export, Export (TikTok preset preselected), Cancel = 3 | 3 | 6 s | done; cancel is instant and drops back to settings |

## 3. Complaints log
| id | sev | where | complaint (Dana's words) | better design | screenshot |
|---|---|---|---|---|---|
| D1 | P1 | p390 trim beach start | I moved the left handle 12 px (half a second) and lost 2.6 s; 24 px cost me 6 s. The playhead jumps to the edge, the strip re-centres under my finger and the handle runs away. I can't trim a chosen frame with a thumb. | While a handle is dragged, keep the view still (or scroll 1:1 with the finger); show the frame at the handle without moving the content. | 08-trim12-mid.png, 08-trim12-after.png, 07-trim-after.png |
| D2 | P1 | text sheet, make it big | Size goes to 50% but anything past ~19% already touches the frame edges and by 25% "Lisbon 2026" is cut off on both sides; at 42% "Lisbon" is chopped into "Li/bo". I dragged to "big", got a broken title and no warning. | Cap the slider at what fits, wrap only between words and shrink-to-fit, or warn "Too wide". | 15-size-drag.png, 16-sizes.png |
| D3 | P1 | every tool sheet | The moment I open Text, Transition, Audio or Edit the timeline becomes a 46 px strip and the lane I am editing is not visible. I edit the title and can't see it on the timeline or where it sits. | Sheet over the preview, or a compact bar; keep the selected lane visible above the sheet. | 13-add.png, 25-trans.png |
| D4 | P1 | transition picker | After I scroll to find a transition, Duration and Ease are back at the top of the list, out of sight. I picked Dissolve and can't see how long it is without scrolling up again; the search box auto-focuses and on a real phone the keyboard would eat half the sheet. | Duration pinned under the header; no autofocus on search; first 6 transitions visible without scroll. | 25-trans.png, 27-picked.png |
| D5 | P2 | transitions list | Transitions are text cards, no thumbnail, no motion preview. 30 names; I choose blind. CapCut shows a live thumbnail. | Small animated thumbnails; tap plays it on the cut. | 26-trans-scrolled.png |
| D6 | P2 | notice "Sound runs 6.1 s past the video" | It pops over the bottom of the timeline and, when a sheet is open, over the preview itself (the picture I am editing). It came back on every sheet. Two actions ("Trim to the video") I did not ask for. | Small pill in the top bar, not over work; remember when dismissed. | 12-text-tap.png, 14-typed.png |
| D7 | P2 | Fit (top right) | Fit did not fit: the 24 s project took 250 px and the left half of the strip (before the playhead) was empty; clip 3 was cut off at the right. Pinch-out has the same dead half. | Fit puts the whole project across the full width; start the timeline at the first clip. | 03-fit.png, 04-pinchout.png |
| D8 | P2 | cuts on V1 | Three transition squares sit on the cuts, are drawn over the clip names and, when clips are short (after the split), the squares touch each other and cover the trim handle. The beach start handle sits under the square: it was the first place I touched. | Squares smaller and only on the selected clip's cuts; give handles priority. | 11-split2.png, 07-beach-sel.png |
| D9 | P2 | reorder | No shrink-to-thumbnails like CapCut, no drop marker; I drag a full-width clip across 5 s of timeline at the zoomed-out level. It worked, but I had to pinch out first to reach food at all. | Long-press collapses the main track into tiles with a drop marker. | 05-drag-mid.png |
| D10 | P2 | split/delete | To pick the middle bit after two splits I tapped a few pixels wrong and selected a 1 s sliver. Delete closes the gap silently (ripple) and I had no hint why the photo shifted left. | Select the piece under the playhead after Split; "Gap closed" toast with undo. | 11-split2.png, 11-deleted.png |
| D11 | P2 | scrubbing | A drag of 150 px moved the playhead 229 px (kinetic) and the same drag in other spots is 1:1. I overshoot and have to drag back; no frame-nudge buttons on the phone. | No inertia while scrubbing or optional; visible +-1 frame buttons. | 10-scrolled.png |
| D12 | P2 | root toolbar | Overlay, Split, Canvas, Edit hide off to the right behind a small chevron. I never scrolled the strip at first: only Media/Audio/Text/Effects/Captions showed. Overlay is the 6th item. | Put Overlay (and Split) in the first five; fade edge on the strip. | 01-first.png, 17-strip.png |
| D13 | P2 | selected-clip toolbar | 12 items, 5 visible. For a photo it still offers Speed (greyed), for the song Crop and Keyframe. Delete is item 3 and Split item 2: fine, but the rest needs swiping with no hint. | Per-type short lists; "More" for the rest. | 18-ov-added.png, 28-song-sel.png |
| D14 | P2 | lanes at 6-7 tracks | 7 lanes fit with no scroll (good) but the thin lanes are 26 px: the header chips V4/V3/T1 are tiny, the clips show only a name or "Lisbon ..." and a 3 s clip is 72 px wide. I can hit and trim them, but one fat finger selects the lane above. | Thin lanes 32 px min and tap area padded to 44; show the lane type icon. | 22-c.png, 23-sel-thin.png |
| D15 | P2 | overlay corner | The corner button sets scale 30% and places the photo flush against the frame edge, with no margin; the position fields show "-41.4" cut off ("-41.4" truncated). | Inset corner placement by a safe margin; wider number fields. | 20-corner.png |
| D16 | P2 | text default | New text appears at 8% with no hint what 8% means; the preview behind is tiny because the sheet fills the bottom half and the toast covers the preview. | Show size as a preview-relative preset (S/M/L/XL). | 13-add.png |
| D17 | P2 | Add text length | Title is 3 s fixed; "Lisbon 2026" at the start is fine, but there is no drag on the preview hint, and the title lane is hidden by the sheet so I can't extend it. | After Add text, close the sheet and show the lane. | 14-typed.png |
| D18 | P3 | track headers | Mute/Solo buttons are 24x24 px, 5 px from the edge; with 4+ audio lanes they were the only controls I misfired. | 44 px or long-press menu. | 02-imported.png |
| D19 | P3 | export first screen | A notice about the music takes the top third; Resolution defaults to 1080p though the project is 720x1280 ("made larger from your project"), so I make a bigger file with no new detail. TikTok preset is preselected but below the fold, only visible after scrolling past resolution and fps. | Preset cards first, resolution under "More". | 31-export.png, 32-presets.png |
| D20 | P3 | project canvas | I made the first import a 9:16 clip: it switched the canvas to 9:16 on its own. Good, but on an empty start it is 16:9 and the preview is a letterboxed black box; no hint about format before the first clip. | Ask format once, or default to 9:16 on a phone. | 01-first.png |
| D21 | P3 | selected overlay frame | Selecting a clip draws a full frame with 4 big circles and a teal dot over the preview; I can't see my picture while editing. | Light frame; circles on the active one. | 23-sel-thin.png |
| D22 | P3 | Edit panel handle | The panel handle row is 44 px tall full width with no visible handle for resize; I can't tell it can be dragged. | Visible grabber + snap heights. | 12-text-tap.png |
| D23 | P3 | audio sheet | After "End with the video" the button turns grey ("Ends with the video") and the layout stays still (fixed since audit 4) but a toast "Music trimmed to 0:24 Undo" covers the lane I just changed. | Toast above the sheet. | 29-endwith.png |
| D24 | P3 | minimap | A 40 px minimap appears under the lanes whenever something is selected and shifts the lanes up. I did not understand what it is. | Label or hide on phones. | 07-trim-after.png |

## 4. Top 5 that would change how editing feels
1. Trim handles that stay under the finger: no re-centring while dragging, exact frame readout (D1).
2. Keep the timeline visible while a tool is open: half-height sheet over the preview or a compact bar (D3, D4, D16).
3. Titles that cannot overflow the frame, with a size control that maps to what fits (D2).
4. Transition and effect picker with live thumbnails and a pinned duration (D4, D5).
5. A real Fit and a timeline that starts at the first clip, with no dead half-screen (D7).

## 5. Still there from audit 4 / Fixed
Still there: Y1-style crowding is gone, but Y2 (sheet squashes the timeline to 46 px, now D3), Y4 (long titles go out of the frame at big sizes, now D2), Y8 (Fit does not fit, D7), Y9 (scrub overshoot, D11), Y17 (text-only transitions, D5), Y22 (1080p upscale default, D19), Y24 (24 px mute/solo, D18), Y25 (minimap, D24), Y28 (heavy selection frame, D21), Y15 (notice over the preview, D6).
Fixed: Y1 (7 lanes now fit in one view with thin lanes and a 60 px main lane), Y3 (a transition square sits on every cut), Y7 (title lane is visible, though not while a sheet is open), Y10 (trim snaps to 3.0 s and shows "3.0 s - 2.0 s" with a guide), Y11 (End with the video no longer moves the layout), Y13 (song tap selects the song and opens Audio), Y20 (undo/redo name the action in aria and the label), Y21/Y22 partly (TikTok preselected, progress with ETA, Cancel instant).
