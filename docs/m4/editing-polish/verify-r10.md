# Round 10 verification (new build :4226)
| id | verdict | what I saw | screenshot |
|---|---|---|---|
| D1 | fixed | p390, pps 24, clip end near right edge: 12 px drag shortened the clip about 10 px, 24 px about 21 px. scrollx never moved during the drag, no runaway. Dragging a photo end to the screen edge still auto-scrolls (scrollx 307 to 549, clip grew to 17 s), fast but works | 02-d1-12-after.png, 02-d1-24-after.png, 03-d1-edge-c.png |
| D2 | fixed | p390 and d1280: long word at small size already says "A word is wider than the picture, so it is cut at the edges." with a 44 px "Fit to the picture" button; one tap shrank Size 16 to 7 %, word fits, note gone | 05-d2-p390-warn.png, 05-d2-p390-fit.png, 05-d2-d1280-warn.png, 05-d2-d1280-fit.png |
| D3 | fixed | with V2 overlay, V1, A1, music, title: opening the Text sheet leaves T1 (edited lane) and V2 visible above the sheet; Effects sheet keeps the selected V1 clip visible. Sheet is still tall | 06-d3-text.png, 07-d4-fx.png |
| D4 | fixed | p390 and d1280: Duration is pinned under the tabs while the cards scroll (visible after picking). On phone the focus stays on the tab, no search box focus. d1280 focus is on the clicked card | 07-d4-picked-scrolled.png, 18-d4-d1280-picked.png |
| S2 | partly | Name / Role now inserts two lines "Alex Rivera / Presenter" in the text box. But nothing shows in the preview at all, and the selection box is off-frame (see N1). Cannot judge two styled lines | 09-s2-lt.png |
| S3 | partly | Dragging the overlay onto the title lane: lane is NOT lit as valid any more and no "sound track" lie. But nothing happens and no message: the clip silently stays on its lane (only the time moved) | 15-s3-mid.png, 15-s3-after150.png |
| S5 | fixed | each slider has its name above and the number at the right, nothing over the knob | 09-s2-lt.png |
| S15 | partly | "Summer trip" 3 s title at 10 pps is a 30 px blank purple block, no word, no letter. Titles do show words when wider (earlier "Your text" at 33 pps) | 16-s15-zoomout.png |
| D8/S17 | fixed | 2 splits left a 1 s piece (23 px): no transition squares on the split cuts, only the real clip cut has one; a tap at its middle selected it | 17-d8-split.png, 17-d8-tap.png |

## New problems
| N# | sev | complaint | screenshot |
|---|---|---|---|
| N1 | P1 | t768 and d1280: Name / Role lower third and Big title templates draw NO text in the preview (plain Add text does), lower third selection box sits half outside the frame. Same on old build :4224, so not a round-10 regression; could be a harness render issue, not confirmed | 11-s2-combo-d1280.png, 09-s2-lt-b.png |
| N2 | P2 | S3 drop onto an incompatible lane gives no feedback at all (no toast, no snap indicator) | 15-s3-after150.png |
| N3 | P3 | the "word wider" note overlaps the Size row on d1280 (slider squashed to tiny) and on p390 first appears over the font buttons/label | 05-d2-d1280-warn.png, 04-d2-p390-typed.png |
