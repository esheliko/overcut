# UX round 17, re-audit A (desktop power user)

Setup: main @ 9b077d1 merged, `apps/web/dist` via `vite preview :4211`, Playwright headless Chromium (software GL, `?e2e=bare`), dark theme, 1440x900 (all journeys) and 1920x1080 (editor, axe), DPR 1. Same media, same steps as `ux-r17-audit-a.md`. Timings include my 150-400 ms settle waits (what a script waits, not a speed claim); export is software rendering.

## Timings (ms), baseline vs now
| Step | Base | Now | Step | Base | Now |
|---|---|---|---|---|---|
| Import 5, all on timeline | ~1200 | 3077 (waits for "5 clips") | Keyboard import | 1079 | 1260 |
| Portrait to PiP | 479 | 412 | Alt+T, Home, 6 x Shift+Right | 49 | 74 |
| Scale 35 / keyframe + X,Y | 277 / 354 | 250 / 318 | Escape, Enter, S split | 287 | 360 |
| Seek 28 s + X,Y | 271 | 288 | 2 x Shift+Right, `[`, Delete | 446 | 650 |
| Split / trim / ripple delete | 321 / 330 / 336 | 353 / 333 / 326 | M marker, Ctrl+K "speed" | 381 | 543 |
| Speed 2x | 512 | 552 | Ctrl+E, 12 x Tab, Esc | 462 | 619 |
| Music vol 60, fades | 521 | 466 | 20 splits / 20 x Ctrl+Z (state identical) | 1162 / 947 | 596 / 537 |
| 3 markers | 819 | 861 | Show first gap | 797 | ~600 |
| Open export dialog | 68 | 149 | Export 1080p30 MP4, 30 s, 902 frames | 74 000 | 79 000 |
No step slower in a way a user would feel (import now waits for "5 clips" in the summary, not a fixed delay). Export ETA now reads "Working out the time left..." until about 5 %, then 1 min at 21 % (real: 57 s left). All journeys finished, no P0, PiP keyframes still interpolate (X = 0 at the 25 s midpoint).

## Do-not-regress
Axe (wcag2a+aa): 0 violations on editor 1440 and 1920, export dialog 1440 and 1920, palette 1440 and 1920, 320 px editor. No horizontal scroll at 320, 1440, 1920. No layout jump: timeline 291 px, Details 508 px, picture 440 px identical at 3 lanes and 4 lanes (1920: 363/616/548 constant). No toast or tooltip over the picture, the transport row or the lanes; toasts now sit in the toolbar row (y 565-607, see AR-3). Tooltip of the rightmost button now ends 8 px inside the window.

## Verdicts on the 20 baseline findings
| ID | Verdict | Evidence |
|---|---|---|
| A-1 | fixed | Portrait first: toast "Canvas set to 9:16 from portrait.mp4 [Change]" at y 565, off the picture (a-03). |
| A-2 | fixed | Audio tab: Volume, Fade in, Fade out all inside the panel (fade-out row 466-490 in a 52-560 panel, no scroll; a-01). |
| A-3 | fixed | 291/508/440 px at 3 and at 4 lanes (measured). |
| A-4 | partly | Music clip menu has "Trim to the video" (music 30 s to 22 s, one Undo restores). Export gap warning still only "Show first gap" / "Export anyway", no edit-time offer, and Trim gives no toast (AR-5). |
| A-5 | partly | "Show first gap" selects it (Details: "Gap - 8 s, Close gap"), Delete closes it, click selects it (a-07). Right-click on a gap still shows no menu. |
| A-6 | fixed | 0 native selects in export, Advanced is chip rows (a-05). |
| A-7 | fixed | Resolution 1080p-project/720p/480p, frame rate 24/25/30/50/60. 1440p/4K absent for a 1080p project (fine). |
| A-8 | fixed | "No extra footage..." and "No gap before the selection" at y 565-607, picture bottom 500, transport 525 (a-02). |
| A-9 | fixed | Fit tooltip x 1241-1432 (8 px inside); Snap/Ripple/Split tips now rise above the toolbar, none over ruler or lanes. |
| A-10 | fixed | With a clip selected: Shift+Down 3 s, 9 s; Down 14 s, 17 s, 30:01 (overlay end included). |
| A-11 | fixed | Palette "Marker list  Alt+M"; list shows 00:00:03:00, same format as transport. |
| A-12 | fixed | Marker names in their own strip, ruler numbers readable (a-01). |
| A-13 | partly | Of 59 controls: Crop & flip header and tabs now react; still no hover on bin card tag/more/add, lighter-copy switch, "Clear ... copies", Keyframe graph, Speed headers, "Go to clip"; no press on those 8. Bin buttons still 35x35, Canvas pill 72x28. |
| A-14 | fixed | One row of shape tiles + "Match first clip" + Custom size; no duplicate chip row (a-06). |
| A-15 | fixed | ETA hidden until about 5 %; QuickTime caveat only on the done screen, not under the default option (a-04). |
| A-16 | not fixed | History still lists two entries named "Edit" before the "Clip transform" ones (a-08). |
| A-17 | fixed (code only) | `waveInk` alternates ink per sound lane; I rendered one non-music lane (green) and music (gold), not two non-music lanes. |
| A-18 | partly | Bin cards are one fixed 140x171 and read "Smooth editing copy" (no jump). The transport status slot now clips its chip (AR-1). |
| A-19 | fixed | Tab order stays inside the dialog: ... Export anyway > Close > Video (no body stop). |
| A-20 | not fixed | Position X 90 on the PiP: no cue in Details or on the picture (UX-25 still in progress). |
Counts: fixed 14, partly 4, not fixed 2, regressed 0.

## New findings
| ID | P | What | Where / shot | Likely file |
|---|---|---|---|---|
| AR-1 | P2 | The "Full quality" chip in the transport row wraps to two lines and is cut off ("Fu / quali") next to the spinner and "0%" at 1440. At 1920 the status text is wide and fine. | Transport right cluster, 1440; a-01, a-02 | `preview/PreviewPanel.tsx`, transport status slot css (fixed width too small) |
| AR-2 | P2 | "Playhead is off this clip / Go to clip" floats at the bottom of the Details column and, at 1440, covers the Keyframe graph / Speed headers; with a tooltip it also stacks over the Loop button. | Details, 1440, clip selected with playhead elsewhere; a-02, a-09 | Inspector off-clip hint (`inspector/*`), `inspector.css` |
| AR-3 | P3 | Toasts now land in the toolbar row between "More" and the selection chip. Clear of picture, transport and lanes, but they sit on toolbar space; not tried below 1440 wide. | Editor 1440; a-02, a-03 | `App.tsx` `--toast-bottom`, `styles.css` |
| AR-4 | P3 | Bin card status "Smooth editin" is cut at the card edge with no ellipsis while a copy is being made. | Media bin 1440; a-02 | `media/MediaBin.tsx`, `ProxyHint.tsx` |
| AR-5 | P3 | "Trim to the video" gives no confirmation (no toast, no length), only Undo restores it. | Music clip menu | timeline clip-menu action |
| AR-6 | P3 | First-run lane hint "Drag an edge to trim - splits at the playhead" sits over the empty lane drop zone and its "Drop media here" label (dismissible). | Fresh editor, 1 clip; a-03 | First-run hint component (UX-24, in progress) |
Counts: P0 0, P1 0, P2 2, P3 4.

Screenshots `docs/m2.1/img/r17-reaudit/a-01.png` to `a-10.png`: 01 markers/fades/chip, 02 toast + off-clip hint, 03 portrait-first toast, 04 export, 05 export Advanced, 06 Canvas, 07 gap selected, 08 history, 09 tooltip + hint, 10 editor 1920.
Not tested: two non-music sound lanes side by side, roll on trimmed cuts, native Ctrl+I picker, toasts below 1440 wide.
