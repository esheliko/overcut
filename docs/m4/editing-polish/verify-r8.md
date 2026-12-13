# Audit 5 verification (build :4221), views d1280 (mouse) and p360 (touch)

| id | verdict | evidence |
|---|---|---|
| M2 (overlay/title start earlier) | Partly | Timing card: Start "0" now accepted on a picture overlay (starts 5 s -> 0, End kept) and on a title (5 s -> 2 s): m12-start0-set.png, m22-title-start2.png. Dragging the left edge: with Ripple ON (default) the start does NOT move, the clip just grows at the right end (overlay 5 s -> 8.1 s after a 3 s leftward drag): m14-dragleft.png. With Ripple OFF the edge moves as expected (starts 1.9 s): m16-noripple.png. |
| M4 (text slider names) | Fixed | "Size / Letter spacing / Line spacing / Width" labels with value to the right: m19-text-sliders.png, m20-text-box.png |
| M5 (Box) | Fixed | Box = black at 75 % box behind the words, Outline un-highlighted, Box colour + opacity rows: m20-text-box.png |
| M6 (hover on cut square, "crossfade") | Fixed | Hovering the square gives native tooltip "Add a transition here (click). Drag to trim." (title attr on the canvas, m05-hover-575.png, headless screenshot cannot draw native tooltips); searching "crossfade" in Transition finds Dissolve (m04-crossfade.png). Tooltip does not name the current transition. |
| M7 (card stays under pointer) | Fixed | Clock wipe and Zoom out near the bottom of the list: card box identical before/hover/after click, the clicked one is the one applied (m07-Zoomout.png) |
| M8 (Lower under voices) | Fixed | Row shows "Off" / "On" pill with teal outline, plain words, no "A2": m25-lower-off.png, m26-lower-on.png (waveform does not draw the dip, minor) |
| Y3 (square vs clip body) | Partly | With nothing selected, a square shows on EVERY cut (y03-scrolled.png) and a tap on it opens Transition (y04-tap-square.png); a tap 9 px away on the clip body selects the clip (y06-x100.png, y06-x140.png): no accidental opens. But hit zone is only ~18-20 px wide (taps at 109..127 open it), and once a clip is selected the squares at its two cuts disappear (trim handles replace them) so the cut next to the selected clip has no button (y06-x100.png). |
| Y4 (title "summer dump" at 17 and 22) | Fixed (with a caveat) | No mid-word break: wraps "summer / dump" at both sizes (y09-size17.png, y09-size22.png). Caveat: at 22 % on the 9:16 canvas "summer" is wider than the frame, the "s" is cut off at the edge ("ummer"), no warning. |
| Y11 (End with the video, next control) | Fixed | Control positions identical before/after the tap (fade 545, mute 593, all unchanged); button stays as greyed "Ends with the video": y11-vol-sheet.png, y12-after-end.png |

## New serious problems (P0/P1)
None met in the short journeys (4 clips + song, transition, title, music end with video, export first screen) on d1280 and p360; no page errors. Export first screens fine (m28-export.png, y14-export.png).

Notes, not P0/P1:
| id | sev | where | complaint | better | screenshot |
|---|---|---|---|---|---|
| N1 | P2 | d1280/p360 left-edge drag | I drag the left edge of an overlay or title to the left and the start stays put; the end grows instead (Ripple default on, nothing to ripple on an overlay lane). | On overlay/title lanes always move the start. | m14-dragleft.png |
| N2 | P2 | p360 title size 22 | Big title cuts "s" off at the frame edge, no warning. | Clamp/auto-shrink or warn when a word does not fit. | y09-size22.png |
| N3 | P2 | p360 Fit | Fit still leaves the project at 11.6 px/s with half the strip empty (Y8 not in scope, still there). | - | y02-fit.png |
