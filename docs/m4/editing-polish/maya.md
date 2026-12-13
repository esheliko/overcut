# Audit 7: Maya (d1280)

**Persona:** Maya, 24, weekly YouTube vlogger, 1280x800 laptop, mouse + keyboard, CapCut desktop and a bit of DaVinci. Impatient, keyboard-first. Build http://localhost:4229. Software rendering (export of the 8 s result took about 20 s; not blamed). Screenshots in /tmp/ep/audit7/maya/ (01..39). Clicks on the canvas were done by coordinates (a real user's mouse); all numbers are counted from my scripts.

## 2. Tasks
| task | actions (me) | CapCut (est.) | time | result |
|---|---|---|---|---|
| Import 3 files | 2 (picker) | 3 | ~3 s | done; but ALL three land on the timeline at once (talk, broll after it, 30 s song) and an unrequested transition is placed on the talk/broll cut |
| Cut 1 (I / O + Delete) | click ruler, I, click ruler, O, Delete = 5 | 5-6 | 6 s | done, ripple closed the gap, toast with Undo; BUT it also ripple-cut the song into two pieces |
| Cut 2 (S, S, Delete) | seek, S, seek, S (middle piece auto-selected), Delete = 5 | 6 | 6 s | done; selection of the middle piece after 2nd split is nice |
| B-roll cutaway at 4 s for 3 s | seek, Overlay btn, pick in modal, drag edge, open timing popover, type 3 Enter, Esc, delete the old V1 broll (click+Del) = ~9 | 5 | 40 s | done with pain; talk sound kept |
| Speed 1.5x on a piece | click piece, Speed, 1.5x = 3 | 4 | 4 s | done, good |
| Lower third with name | seek, Text tab, Lower third card, type name = 4 | 6-9 | 6 s | done, good; style placed mid-left, small |
| Music lower + faded out | click song piece, End with video, Volume 25 Enter, Fade out 2 Enter, then redo volume on piece 1 = ~10 | 6 | 25 s | done with pain (song was already in 2 pieces) |
| Transition + length | click cut marker, Slide chip, card (cut off at panel bottom), type 0.5 = 4 | 4 | 12 s | done with pain |
| Undo/redo + history | Ctrl+Z x3, redo x1, looked for a list | 3 | 15 s | labels in tooltips are fine, no history list |
| Export 1080p YouTube | Export, (scroll), Export = 2-3 | 3 | 25 s | done; progress screen is good |

## 3. Complaints
| id | sev | where | complaint | better | shot |
|---|---|---|---|---|---|
| M1 | P1 | cut 1, In/Out Delete | I cut 1.5 s out of the talk and my SONG got chopped too: two pieces, the second restarts 1.5 s later, so the music jumps and the first piece is a separate clip with its own volume. I did not target the music. CapCut only ripples the main track. | Ripple only the track(s) the range was cut on (V1 + its linked audio); leave unlinked music alone or ask | 04-afterdel.png |
| M2 | P1 | import | I imported three files and everything is already on the timeline: 30 s of song over a 12 s talk, broll glued behind the talk, a transition icon between them, and a notice "Sound runs 8.1 s past the video". I then had to delete the broll and fix the song. CapCut imports into the library only. | Import = bin only; + adds at playhead. At most auto-place the first video | 02-imported.png |
| M3 | P1 | transition panel at 1280x800 | The Transition list shows search, 6 chips and then one card row cut in half by the timeline. I clicked a half-hidden "Slide" card. After the click the panel scrolled by itself (Duration appeared on top and the list moved under my mouse). | Taller panel or drag the splitter; keep the Duration row fixed; thumbnails of the transitions | 28-slide.png, 29-trans-applied.png |
| M4 | P2 | transition marker | Clicking the square on a cut opens Effects but selects the NEXT clip (big handles on it); I cannot tell which cut the transition belongs to. Every cut gets a square, so with 3 cuts the lane is full of icons. Playhead also jumps to the cut. | Select the transition itself, highlight it, show duration handles on the timeline; squares on hover or when a transition exists | 27-trans.png |
| M5 | P2 | overlay | Overlay button ignores the selected broll and my playhead target is silently used; a modal asks me to pick the clip again (2 more clicks). I also still had the original broll on V1 to delete. Media card + adds at the playhead on V1 (not overlay), so there is no one-click cutaway. | + with a menu: At playhead / As overlay; Overlay uses the selection | 10-overlay.png |
| M6 | P2 | trim to 3 s | Dragging the edge gave 3.13 s with no snap to whole seconds; to get 3.0 I opened the Timing popover (extra 3 steps) and it stays open until Esc. The tooltip "3.13 s . -6.87 s" is nice. | Snap to 0.5 s / the playhead while trimming, or Alt for frame, plus a keyboard "set end at playhead" | 12-trimdrag.png, 14-durchip.png |
| M7 | P2 | multi-select | With 2 song pieces selected the Details panel says "Select a single clip to see its settings". I wanted one volume for both. | Show shared controls (volume, fade, speed) for multiple clips | 25-multi.png |
| M8 | P2 | fade / volume | After setting volume 25 and fade out 2 s the clip on the timeline shows no volume line or fade ramp, so I cannot see what I did. | Draw volume level and fade triangle on the waveform | 24-fade.png |
| M9 | P2 | lane heights | Adding V2 and T1 shrinks A1/A2 to thin strips (no waveform) and V2/T1 are ~24 px, label cut, trim bars tiny. | Taller min lane heights, scroll the lanes | 11-overlay-added.png |
| M10 | P2 | lower third | Template lands mid-left over the picture at small size (5.5 %) and keeps "Presenter" on the 2nd line; I wanted a real lower-left strip. | Anchor at bottom-left safe area, scale by canvas | 21-typed.png |
| M11 | P2 | history | No history list. Ctrl+Z labels exist only in the tooltip ("Undo Change volume"); the typed volume on 2 clips are the same label. "Versions..." is hidden in the menu and the palette search "history" finds nothing. | Undo dropdown with the list; palette entry | 35-palette.png |
| M12 | P2 | speed result | After 1.5x on a piece the later clips ripple but the overlay/title do not follow; no tooltip says so. Also the "3 s" chip in Details reads like the speed. | Show speed badge in the Details header | 18-speed15.png |
| M13 | P3 | media panel | Media panel at 1280 shows only 3 cards: cards are big, 'Smooth editing copy' toggle clutter, 'Preparing...' text overlaps. | Smaller cards or list view default | 02-imported.png |
| M14 | P3 | track controls | Mute/Solo icons are 24 px, M and S letters; lock/eye tiny. | 32 px min | 01-first.png |
| M15 | P3 | toasts | Toasts ("Cut at 00:07:15. The piece between your two cuts is selected: Delete removes it") wrap/cut and cover the toolbar centre; several appear in a row on the same spot. | Shorter text, place above the timeline | 08-del2.png |
| M16 | P3 | export | The "YouTube" choice is only mentioned inside the "Original" card; no YouTube preset. Estimate said 6.75 MB, result 2.29 MB. Done screen has a large empty area. | Add a YouTube card; tighter done dialog | 36-export.png, 39-done.png |
| M17 | P3 | timeline click feedback | A cyan frame around the whole timeline appears on focus and stays; it looks like an error state. | Subtle frame | 03-inout.png |
| M18 | P3 | split key | S works, but the Split button has no shortcut hint visible, and I only know it because I guessed. | Show kbd on hover | 05-split1.png |

## 4. Top 5 that would change how editing feels
1. Range delete / ripple must not touch unlinked music (M1) and import must not auto-place everything (M2).
2. One-click cutaway: + at playhead as overlay, no modal re-pick (M5).
3. Transition panel: usable height, previews, selectable transition on the timeline (M3, M4).
4. Show volume/fade on the clip and allow multi-clip edits (M7, M8).
5. Snap/trim precision and a visible history list (M6, M11).

## 5. Still there from audit 6 / Fixed
Still there: K6 (import auto-places broll; + now adds at playhead but on V1, not a cutaway), K7 and K8 (thin V2/A1 lanes), D18/S16 (24 px mute/solo), N4 (transition list is text-only, below the fold), N12/K5 (cut squares at every cut; marker click selects the neighbour clip), N14 (no fade ramp on the clip).
Fixed (seen working): K2 (I/O + Delete cuts the range, with Undo toast), K5 (second split selects the middle piece), "End with the video" and "Music trimmed" with Undo, Timing popover with typed seconds, transition Duration reachable and typed, Speed menu with 1.5x in 3 actions, lower-third template with name already selected for typing, export dialog default 1080p/30 with live progress and Cancel/Hide.
