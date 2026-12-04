# UX r17 re-audit C: first-time user, tablets, themes (main @ 9b077d1)

Same setup as the baseline ([audit C](ux-r17-audit-c.md)): built `apps/web/dist` via `vite preview` :4213, headless Chromium, DPR 1, fresh context, real media (city.mp4, portrait.mp4, music.mp3). 1280x800 mouse; 1024x768 and 768x1024 touch; dark, light, high contrast; axe in all three; 320 px checked. Shots: `docs/m2.1/img/r17-reaudit/c-NN.png`. D-01..D-08 not reported. Note: the lanes moved down about 30 px since the baseline (V1 now y 578), so journey scripts use new coordinates.

## Timing (first-time user, 1280x800)
| Step | Baseline | Now |
|---|---|---|
| Load, empty editor | 2.7 s | input ready 0.1 s, painted well under 1.5 s |
| Import city.mp4 to bin card | 52 ms | 45 ms; clip on V1/A1 at once |
| Trim clip 10 s to 5.2 s by edge drag | 1.1 s, no hint | 0.4 s, hint toast "Drag an edge to trim · splits at the playhead" |
| Import music.mp3 | about 2 s, silent 30 s project | 0.4 s to the toast "The sound runs 25 s past the video / Trim to the video" |
| Fix the black tail | by hand | 1 click, 0.12 s; undo restores 30 s; also in the clip menu |
| Open Export | 0.9 s, gap warning | 0.14 s, no warning after the fix |
| Export 5 s, "ready" + Save | 24 s | 16.5 s (software render; unfixed 30 s project: 44 s) |
| Whole task | 3 hesitation points | no blocker, 0 hesitation points (one toast hides toolbar labels, CR-1) |

## Verdicts on C-1..C-16
| ID | Verdict | Evidence |
|---|---|---|
| C-1 music past picture | fixed | Toast action and clip-menu item "Trim to the video" (c-01, c-09); one click gives a 5 s project. Export gap banner itself still has only "Show first gap" (CR-6). |
| C-2 volume line steals trim | fixed | Dragging the music edge at the lane middle (y 697) trimmed 30 s to 5.3 s. |
| C-3 0.1 s trailing gap warning | fixed | `TRAILING_GAP_MIN_S` filter in `export/model.ts`; button is plain "Export" when no gap. Could not make a 0.1 s gap by hand (edges snap). |
| C-4 how to cut shorter | fixed | First-clip hint shown on first clip (c-10). It stays 12 s+ until closed. |
| C-5 tablet media panel cut off | fixed | Real imports (music + video): landscape panel 285 to 331 px, portrait 166 to 248 px. Both cards fully visible (c-03, c-04). Timeline now fills to 740/768 and 997/1024 (free space under last lane 28 px, was about 130). Only the footer note line still scrolls. |
| C-6 Projects link under 44 | fixed | No target under 44 px in either tablet size, empty or loaded. |
| C-7 touch trim zone | fixed | Probe: trim works from 20 px inside to 22 px outside the clip end (about 42 px; baseline about 24). Slightly more outside than inside. |
| C-8 Full quality pill pushes 9:16 chip | partly | 9:16 chip now fully visible, but the pill wraps and clips to "Fu / qualit" at 1280 and 1024 (CR-2). |
| C-9 first clip sets canvas silently | fixed | Toast "Canvas set to 9:16 from portrait.mp4 / Change" at once; Change opens the Canvas dialog (44 px action). |
| C-10 mixed import landing | not fixed | Second video still goes to the bin only; wording unchanged "Added to Media / Add to timeline". |
| C-11 ratio shown twice | fixed | One "Shape" chip group (7 options), no selects, then Frame rate and Background chips (c-07, light; same in dark and HC). |
| C-12 technical bin copy | partly | "Preparing smooth playback 22%" is plain now. Toggle label is cut off ("Preparing s...", "Smooth editin", c-05, c-06); card height still changes when done. |
| C-13 scary MP4 note | fixed | Summary shows only "MP4"; the QuickTime note appears only after export. |
| C-14 preview shrinks on 3rd lane | fixed | Preview rect 340,60,620x349 and timeline 282 px high identical before and after music import. |
| C-15 axe moderates | partly | h1 added, but editor still has `region` (moderate: sr-only h1 and the hint toast are outside landmarks); export dialog still `landmark-banner-is-top-level` in all 3 themes. Canvas, library 0. No contrast failures (CR-5). |
| C-16 bare green dot at 768 | fixed | A check-circle icon shows in the top bar at 768 (c-04). |

Totals: 12 fixed, 3 partly, 1 not fixed, 0 regressed.

## New findings
| ID | P | What | Where, theme | Shot | Likely file |
|---|---|---|---|---|---|
| CR-1 | P2 | The "sound runs 25 s past / Trim to the video" toast is drawn inside the timeline toolbar for about 5 s. Desktop: it covers the "More" label and the "1 clip + linked audio" pill. Tablet: it overlaps Speed, Link, Overlay, Tool, More and Snap. The "Added to Media" toast does the same on tablet. Baseline rule "toasts do not cover the toolbar" no longer holds. | Timeline toolbar, 1280x800 and 1024x768, dark (all themes) | c-01, c-06 | `Timeline.tsx` (`tl-fit-toast`), `timeline/r17.css`, toast placement |
| CR-2 | P2 | Preview bar "Full quality" pill (after the lighter copy finishes) is too narrow: text wraps to "Fu / qualit". Same at tablet. Row still reflows between "26%" and the pill. | Preview transport, 1280x800 and 1024x768, dark | c-05, c-06 | `preview/QualityControls.tsx`, `preview/proxy/proxy.css` |
| CR-3 | P3 | Export "Advanced" opens below the fold. Dialog does not scroll to it, only a half-cut "Resolution / Frame rate" label shows. 60 fps and the 1080p/720p/480p chips (all 44 px) exist but are hidden until the person scrolls. | Export dialog, 1280x800, dark | c-02 | `export/ExportDialog.tsx` (scrollIntoView on expand) |
| CR-4 | P3 | The 9:16 "Canvas set to ... Change" toast is replaced by "Added to Media" within about 2 s when a second video lands, so the Change action is easy to miss. | Editor, 1280x800 and 1024x768 | c-05 | toast queue (`App.tsx` / toast store) |
| CR-5 | P3 | axe `region` (moderate) on the editor in dark, light and high contrast: `.sr-only` h1 (`editor-h1`) and `.toast-hint > span` sit outside any landmark. Export dialog banner violation remains. | Editor and Export, all themes | none | `App.tsx` (editor-h1), hint toast; export `<header>` in `ExportDialog.tsx` |
| CR-6 | P3 | The export gap banner ("1 gap (25 s) that will be black") has no fix button. Only "Show first gap". The person must close Export, find the toast (gone after 5 s) or the clip menu. Offer "Trim music to the video" there. "Show first gap" is 36 px tall on desktop (44 on touch). | Export dialog, 1280x800 | c-02 | `export/ExportDialog.tsx`, `export/model.ts` |
| CR-7 | P3 | After "Trim to the video" the timeline keeps the 30 s zoom, so the 5 s project fills only a sixth of the width. | Timeline, 1280x800 | c-09 | `timeline/` fit action (zoom-to-fit after trim) |
| CR-8 | P3 | At 320 px the Export dialog tab "GIF & pictu..." is cut off. No horizontal scroll (320/320 empty, loaded, export). | Export dialog, 320x640, dark | c-08 | `export/ExportDialog.tsx`, `export` css |

No P0 or P1 found. Gap selection works (Show first gap selects it, Details shows "Gap · 24.8 s" with Close gap, Delete closes it). Canvas dialog, Export chips (1080p/720p/480p, 24 to 60 fps, MP4/WebM, no native selects), first-clip hint and the canvas toast all work. Hover and press differ in all 3 themes; focus rings 2 px teal, 2 px dark teal, 3 px white; no text under 12 px; no contrast failures.
