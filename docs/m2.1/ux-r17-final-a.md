# UX round 17, final re-audit A (desktop power user)

Setup: main @ 5f03739 merged in (HEAD a15e4f0), `apps/web/dist` via `vite preview :4221`, Playwright headless Chromium (software GL, `?e2e=bare`), dark theme, 1440x900 (all journeys) and 1920x1080 (editor, axe, imports, off-clip, history), DPR 1. Same media and same scripts as re-audit 1. Timings include 150-400 ms settle waits.

## Timings (ms), re-audit 1 vs final
Import 5 3077 / 3009; portrait to PiP 412 / 858 (waits for "4 tracks"); scale 250 / 337; keyframe + X,Y 318 / 734; seek + X,Y 288 / 560; split / trim / ripple delete 353 / 333 / 326 vs 361 / 363 / 357; speed 552 / 594; music volume + fades 466 / 567; 3 markers 861 / 894; open export 149 / 87; 20 splits / 20 undo 596 / 537 vs 457 / 426 (state identical); export 1080p30 MP4, 902 frames 79 s / 79 s. Nothing a user would feel; the slower rows are script waits on the 4-lane state (PiP row waits for the summary text). All journeys finished, no P0. PiP keyframe midpoint X = 0.

## Do-not-regress
Axe wcag2a+aa: 0 violations on editor, export dialog, palette at 1440 and 1920, and the 320 px editor. No horizontal scroll at 320, 1440, 1920. No layout jump: timeline 291, Details 508, picture 440 px identical at 3 and 4 lanes (1920: 363/616/548). Toasts measured every 120 ms during a portrait-first 5-file import: the canvas notice (529,563, 382 px) and later the "Trim to the video" notice sit in the toolbar row between More and the selection chip, never over picture, transport, lanes or a toolbar button. One exception, AF-1 (a flash). Tooltips: Fit tip ends 8 px inside the window, Snap/Ripple/Split rise above the toolbar.

## Verdicts: items re-audit 1 left partly / not fixed
| ID | Verdict | Evidence |
|---|---|---|
| A-4 | fixed | Export gap banner now "1 gap (13 s) that will be black / Trim to the video / Show first gap"; clip menu has "Trim to the video"; the trim ends with a confirmation (see AR-5). |
| A-5 | fixed | Show first gap selects it (Details "Gap 8 s, Close gap"), Delete closes it, click selects it, right-click shows a menu with "Close gap" (a-05). |
| A-13 | partly | Details headers and tabs react. Still no hover change (measured computed style, real mouse) on the bin card More / Add / Tags buttons, "Clear smooth editing copies" and the "Keyframe graph" header; no press change on the same 7. Bin buttons 35x35, Canvas pill 72x28 (UX-33 listed it as done). |
| A-16 | fixed | History reads Import of ..., Adding a track, Adding a clip, Clip transform, Split 2 clips, Trim of start of beach.mp4, Delete of 2 clips; no bare "Edit". |
| A-18 | fixed | Bin cards fixed 140x171, status "Smooth editing copy" / "Preparing s..." with ellipsis; transport status slot is one line (spinner and %, 53 px at 1440, 209 px at 1920), nothing clipped. |
| A-20 | fixed | Position X 90 on the PiP: fields get a red border and an "Off the picture" tag in Details (a-03). The tag is drawn over the Scale value, see AF-2. |

## Verdicts: AR-1 .. AR-6
| ID | Verdict | Evidence |
|---|---|---|
| AR-1 | fixed | Transport status shows a spinner and "11%" at 1440, no wrap or cut; nothing overflowing in the transport row at 1440 or 1920 (a-01, a-06). |
| AR-2 | fixed | "Playhead is off this clip / Go to clip" now sits at the top of Details (y 164-180), in flow; Crop & flip, Keyframe graph, Speed headers start at 512+ (a-02). |
| AR-3 | partly | Notices still use the toolbar row, but only the free middle (x 529-911 vs More ends 448 and the chip starts 940) and never a control; at 2 lanes a "3 files added" notice was measured at y 823-869, where the empty drop zone is. Not tried below 1440. |
| AR-4 | fixed | "Preparing s..." ends with an ellipsis; no label clipped without one (only the hidden "Tags" label reports overflow). |
| AR-5 | fixed | "Music trimmed to 0:12  Undo" appears in the toolbar row (a-02). |
| AR-6 | fixed | The trim hint now sits above the drop zone and does not touch "Drop media here" (a-01). |
Counts: re-audit 1 partly/not fixed items 6 (A-4, A-5, A-13, A-16, A-18, A-20): fixed 5, partly 1 (A-13). AR-1..6: fixed 5, partly 1 (AR-3). Regressed 0.

## New findings
| ID | P | What | Where / shot | Likely file |
|---|---|---|---|---|
| AF-1 | P3 | During a multi-file import the "Saving a copy of X on this device... Keep this page open" note (`persist-note`) fades in on the same fixed slot as the toast: at 1440 it was x 401-1038, y 567-611, over the canvas notice, the More button and the top of the lanes; opacity reached 0.63 in my 30 ms sampling and it lasts about 0.2 s per file on these small clips. Larger files would keep it longer. | Import 5 files, portrait first; 1440 and 1920 | `styles.css` `.persist-notes` slot (shares `--toast-bottom` with `.toast`); queue it behind the toast |
| AF-2 | P3 | The "Off the picture" tag in Details is drawn over the Scale value ("35") and the interpolation popover ("Linear") over the Position X slider row at the same time. | Details with Position X 90; a-03 | `inspector/*` off-canvas cue |
| AF-3 | P3 | Notice slot is not constant: with 2 lanes a "3 files added to Media / Add to timeline" notice was measured at y 823-869 (x 553-888), where the "Drop media here" box and label are; with 3+ lanes it moves to the toolbar row. I did not capture the frame, so treat as measured, not seen. | Second import with 2 lanes, 1440 | `App.tsx` `--toast-bottom` placement |
Counts: P0 0, P1 0, P2 0, P3 3.

Screenshots `docs/m2.1/img/r17-final/a-01.png` to `a-06.png`: 01 first clip with hint and transport, 1920; 02 off-clip hint plus trim notice, 1920; 03 off-picture cue, 1440; 04 portrait-first canvas notice, 1440; 05 gap selected after Show first gap, 1440; 06 5 clips imported, 1920.
Not tested: two non-music sound lanes side by side, roll on trimmed cuts, native Ctrl+I picker, notices below 1440 wide, large-file copy duration for AF-1.
