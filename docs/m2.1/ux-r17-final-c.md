# UX r17 final re-audit C: first-time user, tablets, themes (main @ 5f03739 merged)

Same setup as [audit C](ux-r17-audit-c.md) and [re-audit 1](ux-r17-reaudit-c.md): built `apps/web/dist` on `vite preview` :4223, headless Chromium, DPR 1, fresh context, real media. 1280x800 mouse; 1024x768 and 768x1024 touch; dark, light, high contrast; axe in all three themes; 320 px checked. Shots: `docs/m2.1/img/r17-final/c-NN.png`. D-01..D-08 not reported.

## Timing (first-time user, 1280x800)
Load 0.3 s. Import city.mp4 78 ms. Trim 10 s to 5 s by edge drag 0.5 s (hint toast shown). Import music: toast "The sound runs 25 s past the video / Trim to the video" within 0.9 s; one click 0.1 s gives a 5 s project and the timeline zooms to fit; undo and redo work. Export opens with no gap banner; 5 s export done in 21 s (software render). 0 hesitation points, no blocker.

## Verdicts: items re-audit 1 left partly or not fixed
| ID | Verdict | Evidence |
|---|---|---|
| C-8 / CR-2 "Full quality" pill clipped | fixed | Pill is an icon-only 36x44 target (no "Fu/qualit" wrap); 9:16 chip fully visible at 1280 and 1024 (c-05). The row still swaps a spinner for the icon, no reflow of the chip. |
| C-10 second video goes to the bin only | not fixed (by decision) | Second video (city after portrait) still lands in the bin only; ledger UX-35 moved it to M3. Not a defect of this wave. |
| C-12 technical bin copy | partly | Copy is plain ("Preparing smooth playback 0%", "Smooth editing copies"), but the card toggle label is still cut to "Preparing s..." / "Smooth e..." (c-05, tablet too), so the toggle's purpose is unreadable. |
| C-15 / CR-5 axe | fixed | axe 0 violations in dark, light and high contrast on editor (with and without toast), Canvas, Export (closed and Advanced open) and library. No contrast failures. |
| CR-1 toast covers toolbar | partly | Desktop fixed: the toast now sits in the free space under the last lane (y 732, over nothing, c-01). Tablet 1024x768 and 768x1024 still draw it over the timeline toolbar for about 5 s (Delete, Speed, Link, Overlay, Tool, More, Snap hidden; c-02). By design when no free space ("may cover toolbar"), still a hit on a thumb. Also appears about 1.5 s after the import because the trim hint shows first. |
| CR-3 Advanced below fold | partly | Advanced now scrolls into view and 24..60 fps and 1080p/720p/480p show (all 44 px). But the scroll exposes CF-1 (c-03). |
| CR-4 canvas toast replaced in 2 s | fixed | With portrait then city, the "Canvas set to 9:16 / Change" toast stayed (44 px action) while the second import was queued. |
| CR-6 gap banner has no fix | fixed | Banner "1 gap (25 s) that will be black" now has "Trim to the video" next to "Show first gap" (c-04); one click gives 5 s and the banner goes. Also at 320 (c-06). Buttons 36 px tall on a mouse, 44 on touch. |
| CR-7 zoom after trim | fixed | After "Trim to the video" the pps goes 101 to 202 and the 5 s fills the lane width at 1280; tablet 10 s clip zoomed too. |
| CR-8 export tab cut at 320 | fixed | "Video" and "GIF & stills" both fit at 320 (c-06). Scroll width 320/320 empty, loaded, export, library. |

Other CR rows (none beyond CR-1..8). Also re-checked and holding: C-1..C-4, C-6, C-9, C-11, C-13, C-14, C-16 still fixed. C-5 tablet media panel: cards fully visible, landscape panel 353 px (was 285), portrait 248 px (was 166); only the storage footer line scrolls. C-7 touch trim zone: works from 22 px inside to 16 px outside the clip end (about 38 px) in both tablet sizes, same as re-audit 1. No target under 44 px on either tablet, empty or loaded, dark, light or high contrast (axe 0 there too). No horizontal scroll at 320, 768, 1024, 1280.

Totals for the 9 open items: 6 fixed, 3 partly (C-12, CR-1 on tablets, CR-3 via CF-1), 1 not fixed by decision (C-10), 0 regressed. New: 1 P2 (CF-1), 2 P3.

## New findings
| ID | P | What | Where, theme | Shot | Likely file |
|---|---|---|---|---|---|
| CF-1 | P2 | After "Advanced" expands, the dialog scrolls and the sticky header ("Export video" and its X) is painted under the format cards: the title text sits on top of the "Original" card and the close button is hidden. The header has a background but no z-index above the positioned cards. Same in dark, light, high contrast. Esc still closes. | Export dialog, 1280x800 | c-03 | `apps/web/src/styles.css:511` `.export-head` (add `z-index`) |
| CF-2 | P3 | The "Trim to the video" toast arrives about 1.5 s after the music lands (the trim hint is shown first, then the queue shows it). A first-timer sees a 30 s timeline with black first. | Editor, all sizes | none | `layout/notices.ts` queue order |
| CF-3 | P3 | Bin card toggle text is cut with an ellipsis to "Smooth e..." / "Preparing s..." beside a bare switch; the card is taller than its neighbour (storage note and "Clear smooth editing copies" sit below the grid). | Media panel, 1280 and tablets | c-05 | `preview/proxy/ProxyHint.tsx`, `proxy.css` |

No P0 or P1. Export, Canvas dialog (7 Shape chips, Frame rate and Background chips, no selects), first-clip hint, canvas toast and gap selection all work in all three themes.
