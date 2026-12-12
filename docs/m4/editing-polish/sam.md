# Audit 5: Sam (iPad portrait, t768 768x1024 touch)

## 1. Persona and setup
Sam, 41, teacher, iPad portrait, finger only, knows iMovie and a bit of LumaFusion, careful, not technical. Goal: a 1-minute YouTube lesson intro from vlog-talk.mp4 + broll.mp4 + song.mp3. Build http://localhost:4224 (round 9), software rendering (speed pessimistic). Scripts and screenshots in /tmp/ep/audit5/sam/ (a1..a24.mjs, NN-*.png). Action counts are scripted taps/drags with no hunting; a real person needs more.

## 2. Tasks
| task | actions (me) | CapCut (est.) | time | result |
|---|---|---|---|---|
| Import vlog + broll | 2 (picker) | 2-3 | 2 s | done, but both are auto-dropped on the main track (b-roll after the talk) |
| Cut vlog into 3 + remove a stumble | 13 taps (select, 2 ruler taps + split, then 5 s / 6 s splits, select piece, delete) | ~10 | 3 s | done with pain: pieces at 28 pps are tiny, 3 transition squares crowd one short clip |
| B-roll as overlay | 5 (select broll, delete it, ruler tap, bin ... menu, "Add as overlay") | 3 | 2 s | done; "Add as overlay" is buried in a 3-dot menu of a 8-item list |
| Make it picture-in-picture | 1 drag on a corner (scales about the centre) + 1 body drag | 2 | 4 s | done, nice and direct |
| Trim overlay end | 1 drag (edge hit area generous, 14 px either side worked) | 1 | 1 s | done |
| Overlay part 2 full screen | split (3) + Edit tab + "Reset Transform" icon | 4-5 | 3 s | done; the icon has no label |
| Lower-third title | Text tab, ruler tap, "Lower third" (3) | 3 | 2 s | done with pain: template inserted only "Alex Rivera" (no role line), selection box is wrong (see S5) |
| Edit text, font, colour | type in box, Serif chip, Yellow swatch (3 after typing) | 5 | 2 s | done; only 3 fonts, no bold |
| Add song | Audio tab, Add music, picker (3) | 4 | 3 s | done; lands at the playhead, not at 0 |
| Music quiet, ducking, fades | clip tap, Edit tab, End-with-video, Lower under voices, volume drag, 2 fade drags (7) | ~6 | 6 s | done with pain: no feedback that ducking works, fades land on 1.1 s not a round number, timeline re-zooms by itself |
| 5 lanes: select, trim, move between lanes | tap thin lane clip OK; drag to other lane: refused with wrong message | 2-3 | 5 s | done with pain / failed for cross-lane move |
| Pinch zoom | 1 two-finger pinch each way | 1 | 1 s | done (anchor roughly right, minimap appears) |
| Undo / redo | 2 undo + 1 redo, labels correct | 3 | 1 s | done |
| Export 1080p 16:9 | open, Trim to video, Export (3) | 3 | finished in ~20 s (12 s video) before I could cancel | done; progress UI is good |

## 3. Complaints log
| id | sev | where | complaint (Sam) | better design | screenshot |
|---|---|---|---|---|---|
| S1 | P1 | title, preview | After I add the lower third the selection frame is a huge box (centre of the screen, edges outside the picture) while the actual text is a tiny label bottom-left. I can't tell what to drag, and at the playhead on the clip start the title isn't visible at all. | Frame must hug the text; text visible on the first frame. | 21-lt-at2s.png, 17-lt-added.png |
| S2 | P1 | text panel | The "Name · Role" lower third puts only "Alex Rivera" in the box. I had to type my role on a second line myself, and the preview gives no sign of which line is name and which role (no two-style layout). | Template with two styled lines (bold name, lighter role) and placeholder text for both. | 19-lt-typed.png |
| S3 | P1 | lane move | I dragged the overlay up to the title lane (highlighted as a valid drop, teal) and got "Not possible: A picture cannot go on a sound track, or sound on a picture track". That's a title lane, not a sound track, and the highlight lied. Moving a clip between lanes silently does nothing for the title (to V2). | Don't highlight invalid lanes; say "Titles and pictures use separate lanes" or just allow it. | 34-broll-to-T1.png, 42-dropped.png |
| S4 | P1 | lane order | With a 2nd overlay the lanes read V4, T1, V2, V1, A1, A2. A V4 above T1 above V2 makes no sense, and I can't reorder lanes (what's in front?). With 6 lanes the song lane is cut in half at the bottom with no scroll hint. | Order by stacking (higher = front) with titles in the same stack; vertical scroll cue or auto-fit. | 40-second-overlay.png |
| S5 | P2 | text panel | The three sliders (size, spacing, line) show "5.5 %" / "1 0 %" overlapping the knob and no name. I can't tell which is size. Still there from audit 4. | Label above each slider, value at right. | 17-lt-added.png |
| S6 | P2 | text panel | Only three fonts (Sans, Serif, DISPLAY) and five colour dots. Teachers want bold at least; CapCut has dozens of fonts and styles, iMovie has title styles. No Bold/Italic. | Bold/italic toggle, 8-10 fonts with previews. | 20-lt-styled.png |
| S7 | P2 | overlay default | A new overlay covers the whole screen at 100 % and lasts 10 s (13 s: runs past my 12 s video). I only found the corner drag by luck. | Default to small corner PiP (or ask "Picture in picture / Full screen"), clip to project length. | 10-overlay-added.png |
| S8 | P2 | import | Importing two clips puts both on the main track on its own, b-roll after the talk. I wanted only the vlog there, and had to select and delete the b-roll first (extra 2 taps). | Import to the bin only, or ask. | 02-imported.png |
| S9 | P2 | overlay menu | "Add as overlay" is the 5th item of a context menu behind a "..." button over the thumbnail (and the + button next to it adds to main). A teacher will drag the thumbnail onto the timeline and not know where it lands. | Drag to a lane, or an "Overlay" button on the card. | 09-bin-menu.png |
| S10 | P2 | song placement | The song lands at the playhead (3 s) not at 0:00, so music starts late and after "End with the video" it's 9 s instead of the whole video. I had to drag it back. | Music drops at 0 unless I say otherwise. | 24-song-added.png |
| S11 | P2 | music | "Lower under voices" only turns teal. Waveform does not dip, no toast, I can't know it works. Also a second "Duck under voice" switch lives in the Audio tab mixer; two places, two names. | Draw the dip on the music clip; one name, one place. | 28-duck.png |
| S12 | P2 | music fades | Fade in/out come out as 1.1 s from a slider drag; I wanted 2 s. The white dots on the clip are tiny (about 10 px). | Presets (0.5 / 1 / 2 / 3 s) or numeric tap, bigger dots. | 30-fades.png |
| S13 | P2 | timeline zoom | After "End with the video" the whole timeline re-zoomed by itself (19 pps -> from 28 pps), and the picture jumped. Disorienting. | Don't move the view unless asked. | 24-song-added.png vs 28-duck.png |
| S14 | P2 | timeline height | The timeline is 214 px tall of 1024: the preview and the left panel dominate. Five lanes fit exactly; the sixth is clipped. On an iPad portrait I'd happily give the timeline half the screen. | Draggable splitter (the grabber exists at y 706 but looks like nothing). | 31-full.png |
| S15 | P2 | thin lanes | The title lane shows a blank purple bar with no words until selected; at 26 px height the clips are hard to hit with a finger and no label tells T1 vs V2 apart besides a letter chip. | Show a text snippet; 32 px min lane height. | 31-full.png |
| S16 | P2 | track headers | Mute/Solo for A1 are 24x24 px, 5 px from the edge. Still there from audit 4. | 44 px targets. | 01-first.png |
| S17 | P2 | transitions | The squares between cuts are about 20 px and sit inside one clip after two splits (three in a row on a 1 s piece). They look like buttons, I tap the cut and hit them. | 44 px hit target, show only when the cut is selected. | 06-split5.png |
| S18 | P2 | inspector | The "Reset Transform", keyframe diamond and "Put in a corner" icons carry no words. To go from PiP back to full I guessed the circular arrow. Scale "40.92" is cut off in its box. | Labels or "Full screen" chip. | 14-edit-panel.png |
| S19 | P2 | preview | A selected clip shows six handles and a rotation dot over the whole frame, hiding what I'm editing (still from audit 4, M21). Handles are ~12 px circles, a finger cannot reliably land on them. | Bigger touch handles, fade the frame while editing a panel. | 11-pip-drag.png |
| S20 | P2 | hint toast | "Drag an edge to trim · scissors splits" toast sits over the bottom lane and covered the song lane when I needed it; "Sound runs 21 s past" toast sits there as well. | Dock toasts above the toolbar, shorter timeout. | 10-overlay-added.png, 24-song-added.png |
| S21 | P2 | inspector | The Edit panel is a long scroll (video: Transform, X, Y, Scale, Rotation, Opacity, Blend, Crop, Effects...). Opacity is below the fold; the picture preview is only 370x210 while I scroll. | Group into tabs: Position, Size, Look. | 14-edit-panel.png |
| S22 | P2 | split tools | Splitting needs 3 steps (select clip, ruler tap, scissor). Ruler tap puts the playhead on 120 for 4 s (ok) but there is no snap to the cut, and no way to drag the playhead from the clip itself. | Tap clip + scissor at the playhead; scrubbing from the clip. | 05-split3.png |
| S23 | P3 | toolbar | Magnet and Ripple toggles are unlabelled icons. After deleting the stumble, the gap closed and I wasn't sure why. | Short labels / toast "Gap closed". | 08-deleted.png |
| S24 | P3 | first look | Export is bright teal on an empty project (while text says it turns on with a clip). | Grey it out. | 01-first.png |
| S25 | P3 | undo | Typing the title text adds a separate undo step ("Edit text"), so my first undo removed the text not the title. | Merge typing into the creating step. | 23-undo.png |
| S26 | P3 | export | Dialog is a long scroll (kind tabs, music notice, estimate, resolution, frame rate, preset cards, format, quality). The default is right but Export button sits under 8 sections; "Sound only" and "GIF" tabs invite wrong taps. | One-line summary row at the top; "Advanced" folded. | 44-export-dialog.png |
| S27 | P3 | pinch | Pinch zoom works but the playhead pill "< Playhead" and a minimap strip appear at the bottom and eat the lanes (song lane partly under the minimap). | Hide the minimap when lanes already need scroll. | 35-pinch-in.png |

## 4. Top 5 that would change how editing feels
1. Lane model: stacking order, a clear rule for what goes where, and honest drop targets (S3, S4, S15). Right now moving between lanes is a guessing game.
2. Taller (resizable) timeline so five lanes are comfortable on an iPad (S14).
3. A lower third that looks like one: two lines, fitted frame, better fonts and bold (S1, S2, S6).
4. Sensible defaults: overlay as small PiP, music at 0 and ending with the video, import doesn't dump b-roll on the main track (S7, S8, S10).
5. Visible feedback for music behaviour: ducking dip drawn on the clip, round-number fades, no auto re-zoom (S11, S12, S13).

## 5. Audit 4 comparison (only what my journey touched)
Still there: M4 (slider labels overlap, S5), M1 (no Bold, S6), M16 (overlay covers whole video, S7), M9 (import puts everything on timeline, S8), M10 (toasts over the timeline, S20), M21 / Y28 (six handles over the frame, S19), M24 / Y24 (24 px mute/solo, S16), M25 (unlabelled toggles, S23), M26 (transition squares inside one clip, S17), M8 (ducking shows no change, S11), M3 partly (5 lanes fit, 6th is clipped, S4), M14 (long inspector, S21), Y23 (teal Export when empty, S24).
Fixed: M2 (trimming earlier is allowed; I trimmed an overlay end freely and edges have a generous hit area), M17 (fade sliders are right under Volume now), M18/Y11 (End with the video turns into a disabled "Ends with the video" with a toast and Undo; no layout jump), Y4 (title wraps nicely, "Sam Cohen" didn't break), Y3-style transition buttons show on every cut, Y20 (undo/redo labels are accurate), Y25 minimap is smaller but still steals a bit, Y7 (title lane is visible as T1 at all times), Y2 (no big sheet on iPad).
