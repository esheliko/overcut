# Editing polish: better than CapCut (living plan)

Owner's ask (Eshel, 2026-12-12 00:00 IST): "I think the current controls and overall experience of editing is bad. Make the uiux pass run actual
realistic journeys while keeping a user state of mind and generating realistic human complaints about everything from functionality to
experience to ease of control to visual look. End goal is to have better uiux and function than capcut or any other mobile editing app."
Bar: CapCut mobile and desktop (research: [editing-polish/capcut-research.md](editing-polish/capcut-research.md); its tap counts are estimates).
Rules kept: `docs/features/ux-decisions.md` D-01..D-08. Shader and golden files are out of scope (another thread). Each round is a PR into `m4`.

## Personas and journeys (baseline run 2026-12-12, `m4` at 84f9c80, built locally, Playwright with real CDP touch)
| Persona | View | Journey | Full audit |
|---|---|---|---|
| Maya, 17, first TikTok, thumbs only, impatient | 360x640 touch (+390x844) | 3 phone clips: trim, split, reorder, music fitted and faded, styled title, transition, warm look, undo, export 1080p | [maya.md](editing-polish/maya.md) (M1-M40) |
| Dan, 29, weekly vlogger, fast CapCut user | 390x844 touch, then 768x1024 touch | 16:9 talking head to 9:16 fill, cut three "ums", exact-frame trim, PiP b-roll, 2x section, ducked music, captions, tablet layout, export | [dan.md](editing-polish/dan.md) (V1-V42) |
| Noa, 35, freelance editor, Premiere and CapCut desktop | 1280x800 mouse + keys | assemble, keyboard edit (split, trim to playhead, frame steps), exact trim, overlays and snapping, multi-select, zoom, keyframed zoom, colour grade, context menus, export | [noa.md](editing-polish/noa.md) (N1-N39) |

121 complaints in total (1 P0 each from Dan and Noa, about 40 P1). The themes below merge them; every theme keeps its source ids.

## Metrics (actions per task; CapCut is an estimate)
| Task | Baseline | CapCut | Target | After |
|---|---|---|---|---|
| Trim 2.0 s off a clip's start, exactly (phone) | 2, but lands at 1.93 s | 2 | 2, exact (snap) | R1: playhead at 2 s, drag the edge near it: exactly 6.000 s left (before: 5.967 s); the bubble reads "6.0 s · −2.0 s" |
| Split a clip and delete the second half (phone) | 8-9 (split failed once) | 5 | 4 | R1: 4 (select, scrub, Split, Delete). Before, the same 4 taps refused the split and then deleted the wrong clip |
| Cut out a 0.5 s "um" (phone) | about 17 | about 6 | 6 | |
| Trim to an exact frame (phone / desktop) | 2 tries / 4 tries, failed by drag | zoom + drag | first try | |
| Music that ends with the video, quieter, faded (phone) | 13, overshot 0.9 s | 8-10 | 7 | |
| Title, styled, at the top, 3 s (phone) | 14 | 9-12 | 8 | |
| Transition between two clips (phone) | 9-10 | 4 | 3 | |
| Warm look on a clip (phone) | 14 | 6-8 | 4 | |
| Export at 1080p (phone) | about 11 | 3 | 3 | |
| Split with Ctrl+B / step a frame with an arrow, clip selected (desktop) | fails / selects the next clip | works | works | R1: works (2 frames for 2 presses; Ctrl+B and C split) |

## Themes (severity is the highest of its sources)
| ID | Sev | Theme | Sources | Round |
|---|---|---|---|---|
| EP-1 | P0 | A one-finger scroll that starts on a clip edge trims it; fade dots and the volume line under the trim handles steal drags. Touch must only edit the selected clip's handles. | V13, M11, M20 | 1 |
| EP-2 | P0 | Desktop: with a clip selected, plain Left/Right select the next clip instead of stepping a frame. | N2 | 1 |
| EP-3 | P1 | Trims do not snap to the playhead or edges; no snap line; music cannot be made to end with the video. | M9, M21, V4, V24, N21 | 1 |
| EP-4 | P1 | Trimming is blind: the picture does not show the frame at the edge being dragged; the bubble reads "00:01:28" (frames), not seconds. | M8, M10, V4, N5 | 1 |
| EP-5 | P1 | Split acts only on the selected clip and blames the playhead ("Nothing to split here") when the playhead is in another clip; after a split the wrong half is selected. | M14, M15, V9, V10 | 1 |
| EP-6 | P1 | The phone tool strip keeps its old scroll after the selection changes, so the next task starts on the wrong tools. | M23, V1, V12 | 1 |
| EP-7 | P1 | Hints and notices sit on the timeline and swallow taps and clicks ("Drag an edge to trim", "Canvas set to 9:16"). | M3, V20, N6, V22 | 1 |
| EP-8 | P1 | No way to go to an exact time: the timecode is not tappable or clickable; held frame-step accelerates out of control. | V2, V3, N7 | 1 |
| EP-9 | P1 | Desktop keys: Ctrl+B and C do not split, Q/W do not trim (W inserts a whole clip), `?` opens How to, not Keyboard. | N1, N3, N8 | 1 |
| EP-10 | P1 | Typing into number fields appends to the old value ("20" gives 200 %). | V23 | 1 |
| EP-11 | P1 | Right-click on a media card opens a menu that is clipped to a 1 px sliver. | N12 | 1 |
| EP-12 | P1 | Phone panels cover the timeline and half the picture; the usable part of a sheet is about 120 px, partly behind the tool strip. | M5, M6, M39, V17, V21 | 2 |
| EP-13 | P1 | Tablet portrait stacks the panel over a squeezed preview that changes size with every panel; Fit is clipped off the right edge. | V29, V30, V31 | 2 |
| EP-14 | P1 | The phone timeline wastes room: 60 px track-name column, a separate lane for each clip's own sound, an empty "Drop media here" lane; desktop timeline about 250 px. | M4, M19, N18, N19, V42 | 2 |
| EP-15 | P1 | Transitions: nothing on the cut to tap; the list is text with no preview; selecting the first clip says "select the next clip". | M29, M30 | 3 |
| EP-16 | P1 | Looks: an alphabetical list in a small window; no Warm/Cool shortcut; Temperature hidden; no before/after. | M31, N26, N27, N28 | 3 |
| EP-17 | P1 | No duration / in / out to type for a clip or a title; "Start and length" is 8th in More. | M28, V5, N4, V36 | 3 |
| EP-18 | P1 | No Fill / Fit for a clip after changing the shape; Overlay lists project media instead of opening the picker. | V6, V15, N23 | 3 |
| EP-19 | P2 | Export: 1080p is hidden (phone offers 720p only for a 720p project), settings under "Advanced". | M33, M34, V41, N37 | 3 |
| EP-20 | P1 | Keyframes are an 8 px diamond on the clip; the graph is below the fold. | N24, N25 | 4 |
| EP-21 | P2 | Media cards carry switches, progress and three buttons; import drops music and b-roll onto the main track; drop appends at the end. | V16, N10, N11 | 4 |
| EP-22 | P2 | Text: three fonts, small default, long single scroll of settings; no stickers. | M25, M26, M27, V37, V38 | 4 |
| EP-23 | P2 | Pinch zoom jumps 5x per spread and zooms at the playhead, not under the fingers; Ctrl+wheel slow; thumbnails blank while zooming. | M18, N32, N33 | 2 |

Everything else in the three audits (P2/P3) is tracked by its source id and folded into the round that touches that view.

## Rounds
- **Round 1, the edit itself** (EP-1..EP-11): touch never edits by accident, snapping trims you can see, split where the playhead is,
  a strip that starts at the start, notices off the timeline, typed time, keys editors already know.
- **Round 2, room to work** (EP-12..EP-14, EP-23): phone panels that keep the clip and playhead in view, tablet side by side, a timeline
  with room, zoom under the fingers.
- **Round 3, one tap to the common result** (EP-15..EP-19): a "+" on every cut with previews, looks with Warm/Cool and before/after,
  a duration chip, Fill/Fit, Overlay opens the picker, export resolution in view.
- **Audit 2** by new personas (Lior, Ruth) on rounds 1-3, then **round 4** on what they hit first (below); EP-20..EP-22 move to round 5.

## Round 1: the edit itself (EP-1..EP-11)
| ID | Before | Now |
|---|---|---|
| EP-1 | Touch: a selected clip's trim zone reached 23 px inside it; the volume line and the fade dots took drags under a finger. | The zone reaches 16 px inside (28 out, still 44 px); under a finger the volume line is no drag target (the Volume tool sets it) and a trim handle beats a fade dot. A mouse keeps both. |
| EP-2 | Left/Right selected the next clip once a clip was selected. | Left/Right always step a frame (Shift: a second); next / previous clip is Ctrl/Cmd+Left/Right. |
| EP-3 | A trim snapped to frames only. | A trim also snaps to the playhead, other clips' edges (the end of the video for a song), markers and 0:00, with the guide line and the haptic tick a move already had. A ripple trim ignores the clips it carries along. |
| EP-4 | The trim bubble read "00:01:28". | It reads "6.0 s · −2.0 s": the new length and what came off. (The picture already showed the frame under the edge; the audit's "cutting blind" was a script artefact.) |
| EP-5 | Split acted only on the selection; with the playhead in another clip it refused ("Nothing to split here") and the left piece stayed selected. | With the selection elsewhere it splits the main track's clip under the playhead and its sound; the right-hand pieces become the selection. |
| EP-6 | The phone strip kept its scroll when the selection came or went. | It starts at its first tool on every change of mode. |
| EP-7 | The first-run trim hint swallowed taps and clicks on the lane or ruler under it. | Its words let taps through; only its close button takes one. (It is shown once ever; "it comes back" in the audits was each script's fresh browser.) |
| EP-8 | The timecode was text; a held frame step sped up to about 120 frames a second. | Tap or click the timecode to type a time (Premiere style: 1012 = 00:00:10:12); a held step runs at 10 then at most 30 frames a second. |
| EP-9 | Only S split; W inserted a whole clip; `?` opened How to. | S, Ctrl/Cmd+B and C split; Q / W trim to the playhead (W insert stays in the Final Cut preset); `?` opens Keyboard; the palette finds "shortcuts". |
| EP-10 | Typing into a number field appended ("20" became 200 %). | Every number field selects its text on focus. |
| EP-11 | The media card's right-click menu was clipped to a 1 px sliver. | It opens on top of everything, inside the window. |

| | 360x640 | 1280x800 |
|---|---|---|
| Trim to the playhead, before | ![](img/ep-r1-trim-before-360x640.png) | ![](img/ep-r1-trim-before-1280x800.png) |
| Trim to the playhead, after | ![](img/ep-r1-trim-after-360x640.png) | ![](img/ep-r1-trim-after-1280x800.png) |
| Split with clip 1 selected and the playhead in clip 2, before / after | ![](img/ep-r1-split-before-360x640.png) | ![](img/ep-r1-split-after-360x640.png) |

Tests: `tests/unit/editing-polish-r1.test.ts`, `tests/unit/editing-polish-r1-keys.test.ts`, `tests/smoke/editing-polish-r1-keys.spec.ts`; stale specs updated with the reason in each.

## Round 2: room to work (EP-12, EP-13, part of EP-14)
| ID | Before | Now |
|---|---|---|
| EP-12 | A phone tool sheet opened at its peek above the tool strip: about 120 px of controls at 360x640 (1.3 rows of Edit), and the picture shrank to 149 px. | A tool sheet opens at half and lies over the tool strip (CapCut's model). Half reaches up to the ruler and one lane under the player row, so the picture keeps its full size (191 px at 360x640), the playhead and the selected clip stay in view, and the panel gets about 240 px (Position X, Y and Scale whole). Peek and full are a drag away. The player row is time, Play, Undo, Redo, full screen; the step buttons and the shape chip left it (tap the time to go to a frame; Canvas is in the strip and names the canvas). The timeline toolbar's Undo/Redo step aside. Deselecting closes an Edit sheet so the strip comes back. "Details" no longer takes a row. |
| EP-13 | Portrait tablet stacked the panel above the preview: the picture was 280x160 with Edit open and changed size with every tool; 9:16 was about 115 px wide; Fit was cut off at x 765-809. | Rail, panel and preview side by side, as on a laptop: one preview size whatever the tool (370x208 for 16:9, a 9:16 picture fills the height) and the timeline gets the rows the stack took. Panel sliders get their own row (they were 52 px wide). The player row drops the total and the step buttons under 480 px of stage. Overlay moves into More at 720-899 px, so Fit fits. |
| EP-14 (part) | The phone track column was 60 px. | 44 px, with a compact name pill and the switches under it. The lane-per-sound, the empty drop lane and pinch zoom (EP-23) move to round 3. |

| | Before | After |
|---|---|---|
| 360x640, a clip in Edit | ![](img/ep-r2-edit-before-360x640.png) | ![](img/ep-r2-edit-after-360x640.png) |
| 768x1024, a clip in Edit | ![](img/ep-r2-edit-before-768x1024.png) | ![](img/ep-r2-edit-after-768x1024.png) |

1280x800 is unchanged (the before and after screenshots are identical).

Tests: `tests/unit/editing-polish-r2.test.ts`. Specs updated, with the reason in each: the shape chip to `tests/smoke/canvas-open.ts` (13 specs), sheets opening at half (m3-phone-layout, r17-phone, r17-panels), the phone player row (ux-pass, r17-shell), and Volume closing via the sheet's close button (audio-reach).

## Round 3: one tap to the common result (EP-15..EP-19)
| ID | Before | Now |
|---|---|---|
| EP-15 | Select clip 1, Transition: a note said transitions go on the next clip and offered "Select the next clip"; the list put a fade in from nothing at the start of the video. | The first clip of a cut works on the cut after it, as in CapCut: pick Dissolve and it plays from clip 1 into clip 2, and clip 1 stays selected. "At this clip's start" (one tap) keeps the fade in from nothing. |
| EP-16 | Colour opened on Show scopes; Exposure, Contrast, Saturation and Temperature were "+" chips under 20 alphabetical looks; no way to see the clip without its grade. | Colour opens on **Adjust**: Brightness, Contrast, Saturation and Warmth as sliders centred on 0 (the first move adds the tool; its other values open under More). **Compare** (hold) shows the clip without its effects and looks, with "Before" on the picture; the project is not touched. Looks group as Warm, Cool, Black & white, Film, Bright, with a chip row to keep one group. |
| EP-17 | No clip length to read or type; "Start and length" was 8th in More. | Details opens with the clip's length (a clock button at the end of the Fit / Fill / Stretch row; a "Length" row for titles); a tap opens the exact start/end/length dialog (one undo step). |
| EP-18 | Fit / Fill / Stretch were inside the closed "Crop & flip" section. Overlay listed only media already in the project ("Import first"). | Fit / Fill / Stretch sit at the top of Details, under Length: Fill is one tap after a shape change. Overlay's first tile is "From your device" (the phone gallery): the file lands as the overlay on a new track, selected. |
| EP-19 | Export size and frame rate were under "Advanced"; a 720p project could not export 1080p. | They are on the first screen of Export, above the destinations, and a project smaller than 1080p also offers 1080p (made larger; checked: a 160x120 project exports 1440x1080). |

Also fixed: since round 2 the phone tool strip lies under the sheet, and React handing focus back to a strip button (when a clip got selected from the Effects sheet) made the sheet close under the person's finger. The covered strip is now inert.

| | Before | After |
|---|---|---|
| 360x640, Colour (before, after, Compare held) | ![](img/ep-r3-colour-360x640.png) | |
| 1280x800, Colour (before, after with Warmth and the Cool group) | ![](img/ep-r3-colour-1280x800.png) | |
| 360x640, Fit row with the length, and its dialog | ![](img/ep-r3-length-360x640.png) | |
| 1280x800, Details (Transform whole, Opacity included) | ![](img/ep-r3-length-1280x800.png) | |
| 360x640, Fill at the top | ![](img/ep-r3-fill-360x640.png) | |
| 360x640, Export first screen | ![](img/ep-r3-export-360x640.png) | |

Left for later: a "+" on each cut in the timeline (it would sit on the trim handles; needs its own design), look thumbnails from the clip's own frame.

Tests: `tests/unit/editing-polish-r3.test.ts`, `tests/smoke/editing-polish-r3.spec.ts`. Specs updated, with the reason in each: the first clip's transition (effects-find, keyboard-effects, ftu-m4), Brightness in Adjust instead of the Exposure chip (colour, ux-rethink, keyboard-effects, ftu-m4), closing the Alt+V sheet before using the strip (scopes), export chips (keyboard-export).

## Audit 2: new personas on rounds 1-3 (2026-12-12 04:00 IST)
Two personas who had not seen the earlier rounds walked their own journeys on the round 3 build (frozen copy), Playwright with real CDP touch:
**Lior** (24, posts daily on TikTok from a 360x640 phone, CapCut every day): [editing-polish/lior.md](editing-polish/lior.md), 23 complaints;
**Ruth** (52, a baker, edits on an iPad 768x1024 and a laptop 1280x800, first video editor): [editing-polish/ruth.md](editing-polish/ruth.md), 30 complaints.
Each complaint is closed below with what was checked; the open ones are carried to the next round with their ids.

## Round 4: what the new personas hit first
Every fix has a smoke step that fails on the round 3 build and passes now (`tests/smoke/editing-polish-r4.spec.ts`, desktop and phone), plus unit
tests (`tests/unit/editing-polish-r4.test.ts`, `export-dialog`, `ux-r17-export`).

| ID | Before | Now |
|---|---|---|
| R6 | Typing `-38` into Position Y gave 38: the field threw the lone "-" away; on iOS the decimal keypad has no minus at all. | What is typed stays until the field is left (a clamp, undo or scrub still shows the real value); fields that can go negative use the plain number keyboard. |
| R4 | In the timing dialog `3` meant frame 3 ("a bare number is frames"), and a length read `00:03:00`, like three minutes. | A plain number is seconds (`3`, `2.5`, `2,5`, `3 s`); the length reads `3 s`; timecodes still work. |
| R5 | A typed shorter length left a black hole behind the clip with the magnet on (a dragged edge closed it). | With the magnetic track on, a typed length or end is the same ripple trim as a dragged edge; the clips after it (and their sound) follow. |
| R7 | A card dropped at 10 s on V1 went to the end of the video while the guide line said 10 s. | A picture dropped on the main track goes in before the first clip whose middle is after the drop (CapCut's insert), one undo step, its sound along; the guide shows that point. |
| L2-L4, R2 | A 720x1280 phone clip exported 720p from every tile ("YouTube 1080p" too); after tapping 1080p nothing was lit and every tile still said 720x1280; no TikTok tile in sight. | The Full HD tiles (YouTube, TikTok / Reels / Shorts, Facebook, X) make a 480p-1080p project Full HD and say "made larger from your 720x1280 project"; Original and Small never enlarge. A tall project lists TikTok / Reels / Shorts right after Original. A size or frame rate chip lights the tile it matches; otherwise the last tile stays lit with "Your choice: 1080x1920 · 60 fps". An Advanced change unlights it as before. |
| L5 | Music 1 s longer than the video: "Your video has 1 gap (1 s) that will be black" and "Export anyway", right after import. | "The sound runs 1 s past your last clip, so the end is black", with Trim to the video, and the button is plain Export. A real gap between clips still says gap and "Export anyway". |
| R13 | "Sound runs 3.1 s past the video" stayed up after a photo made the video longer than the music. | The offer leaves as soon as it is no longer true. |
| R1 | A title photo picked first made the project 4:3 (iPad) and the export 1440x1080. | In a batch with a video, the first video sets the canvas; the notice names it. A batch of photos still takes the first photo's shape. |
| R14 | After a reload some thumbnails were broken pictures (3 of 3 reloads with a photo). | Fixed: the poster URL was revoked before React put it on the card (the "was it used" check ran before the batched update). 3 of 3 reloads clean, and no poster is read again on every edit. |
| L1 | "I grab the end of the clip and nothing happens." Measured: a selected clip's end near the phone's right edge, dragged 40 px left, trimmed 2 s only when grabbed 8-14 px inside; from the edge to 26 px outside it trimmed 1 s, 0.1 s or nothing, as the timeline scrolled away under the finger. | Edge auto-scroll starts only once the drag heads toward that edge. Every grab from 14 px inside to 26 px outside trims exactly 2 s. |
| L6 | Effects opened with the list already open below the fold; "Add effect" then CLOSED it, so the tap seemed to do nothing. | While the list is open the button says "Hide the list" (chevron up); closed, it says "Add effect". |
| R25 | iPad portrait: Play sat 15 px over Loop. | At a narrow stage both sides keep their width: Play 530-574, Loop 578-622. |

| | Now |
|---|---|
| 360x640, Export after tapping 1080p on a phone's 720x1280 clip | ![](img/ep-r4-export-360x640.png) |
| 1280x800, the same | ![](img/ep-r4-export-1280x800.png) |
| 360x640, Timing: Length in seconds (a photo picked before the video: the canvas came from the video) | ![](img/ep-r4-timing-360x640.png) |
| 1280x800, the same | ![](img/ep-r4-timing-1280x800.png) |

### Audit 2, every complaint
| ID | Status |
|---|---|
| L1, L2, L3, L4, L5, L6, R1, R2, R4, R5, R6, R7, R13, R14, R25 | Fixed in round 4 (above). |
| L22, R15 | Not a defect: on touch the header is the compact kind, one target of the whole header (>= 44 px) that opens the track menu with Mute and Solo; the 24 px buttons the audits measured are the keyboard's focus targets laid over the painted switches (pointer events off). |
| R24, L17 | Fixed in round 5: a music clip's Volume has "Lower under voices" (the track's duck, the mixer's switch), one undo step. |
| R19, R16, L10 | Fixed in round 5: the "+ Video / + Audio" row is in the timeline's scroll range (it was cut off and out of reach at 1280x800); the lanes' foot fades while more is below. |
| L7, L8, L16, R20 | Room in small sheets (EP-14 rest): open. |
| L9 | By design (centre playhead, CapCut's model, round 2); the lead before 0:00 is half the width. Keep, re-check with the next persona. |
| L11, L12 | Fixed in round 5: dragging a clip that is already picked still scrolls (EP-1) and says once "To move a clip, hold it for a moment, then drag"; a long press lifts it (drawn as its ghost). |
| L13, L14, R18 | Fixed in round 5: with a phone sheet up, or no free slot, a notice goes on the picture's foot (CapCut's place) at once, instead of waiting 1.5 s and then covering the ruler and the clip; the ruler is never a notice slot. R23 ("Go to clip" bar) stays open. |
| L15, R12, R17, R26, R27, R28, R29, R30 | Wording and discoverability: next round. |
| L18, R10, R11, R3, R9 | Text defaults, overlay size, card buttons over the picture, Instagram 4:5 tile, pick order: EP-21 / EP-22 (round 5). |
| R8 | Fixed after round 4: Captions says "First time only: it downloads the speech model once (152 MB). After that it works offline." before the tap, and hides it once the model is in (captions.spec step). |
| L19, L20, L21, L23, R21, R22 | P3 / speed: logged; R21 (export time) is the test machine's software encoder. |

### Audit 3 (Omer: p390 Shorts; Grace: 1280x800 promo), every complaint
Reports: docs/m4/editing-polish/omer.md, grace.md (on the round 5 build). Round 6 tests: tests/smoke/editing-polish-r6.spec.ts, tests/unit/editing-polish-r6.test.ts (each smoke test fails on the round 5 build).
| ID | Status |
|---|---|
| O1 | Fixed: a phone's first import opens at least 24 px a second (an 8 s clip about 190 px); a phone's Fit fits the picture, not a song running on (a desktop Fit keeps the whole project). |
| G2, O13 (part) | Fixed: the Length dialog opens with the cursor in Length (typing 3, Enter works; the phone keyboard opens). Set per field stays. |
| O5, G19 | Fixed: Split with nothing selected cuts the main track's clip under the playhead and its sound; music and titles stay whole (doc: timeline-ops.md). |
| O17, G16 | Fixed: a music clip running past the video shows "End with the video (N s past it)" in its Volume, the timeline's own Trim to the video. |
| G15, O16 (wording) | Fixed: "Lower under voices" explains itself without "Track levels" jargon. |
| G1, G10 (corners) | Fixed: an overlay has four one-tap corner places in Transform (small, whole, a margin from both edges). G10's sign of Position Y: open (a data convention; needs the owner). |
| G7 | Fixed: the black after the last picture is "After the video · N s", sound only, with Trim to the video. |
| O25 | Fixed: the first export of a tall project starts on TikTok / Shorts; a remembered choice wins. |
| G3, O11, O10, G11, G14, G17, O18, G5, O26 | Room (EP-14): open, the next round's main theme (sheets and Details too long, timeline too short). |
| O3, O4, O6, O7 | Precision on a phone (scrub overshoot, Go to time digits, trim at low zoom): open. |
| O12, O14, O15, O30, G8, G9 | Text (keyboard on add, size slider, readable default, emoji): open, with EP-21. |
| O19, O20, O21, G12, G13 | Transitions and looks discoverability ("+" on cuts, thumbnails, Colour from the clip): open, EP-20 / EP-22. |
| O2, O8, O9, O22, O23, O24, O27, O28, O29, G4, G6, G18, G20-G30 | P2/P3 polish: logged, open. |

Round 7 (room and reach) closed, each with a smoke test that fails on the round 6 build (tests/smoke/editing-polish-r7.spec.ts):
| ID | Status |
|---|---|
| G11 | Fixed: on a laptop each Details value is one row (name, slider, number, unit, key, reset), about 32 px instead of 54: Transform, Opacity and Blend fit 1280x800. |
| G17, O18 | Fixed: music's Volume, End with the video and both fades come first (one row each on a laptop); Lower under voices after them. |
| O26 | Fixed: at 360 px the three export kinds share one row and the black-after-the-video warning has its two buttons on one row ("Show it"). |
| O10, O9 | Fixed: a picked ramp scrolls its graph into view, its end points sit wholly on screen, touch words on a phone; why Freeze frame and Loop are off is said. |
| O19 | Fixed: each bare cut of the main track has a small transition button (CapCut's square): a tap opens the Transition tab for the clip after the cut; a mouse drag there still trims. |
| O12 (part) | Fixed: Add text puts the cursor in the words (selected); Size, Spacing, Line and Width have sliders. Pinch / drag of the words on the picture: open. |
| O3 | Fixed: a finger drag on the clips follows the finger 1:1 from its first pixel (8 px were dropped); only a flick (300 px/s) coasts. |

### Audit 4 (Yael: p360 TikTok montage; Marcus: 1280x800 bakery ad), every complaint
Reports: docs/m4/editing-polish/yael.md, marcus.md (on the round 7 build). Round 8 tests: tests/smoke/editing-polish-r8.spec.ts, tests/unit/editing-polish-r8.test.ts, Rust tests in crates/timeline and crates/text.
| ID | Status |
|---|---|
| M2 | Fixed (P1, a bug): a picture, a title or an adjustment layer has no source time, so its start trims earlier freely (engine `trim_in` and ripple trim keep its source point; UI range unbounded; a drag of its left edge earlier moves its start with ripple on too, found by the verification walk). A logo added 4 frames late stayed late. |
| Y4 | Fixed (P1): a title never breaks a word in half; a word wider than its box overflows it (only a run wider than twice the picture is cut). |
| M5 | Fixed: turning a title's Box on drops the outline and makes a 75% box. |
| M4 | Fixed: the title's value names are 96 px wide ("Letter spacing" reads whole). Marcus's missing names did not reproduce on the round 7 build. |
| Y11 | Fixed: after End with the video the row stays, greyed "Ends with the video", so nothing jumps up under the next tap. |
| Y3 | Eased: the cut button's touch target is 26 px (was 32), so taps beside it select the clip. It hides beside a selected clip, as in CapCut (that clip's trim handle is there). |
| M8 | Fixed: Lower under voices says Off / On in words, On in the accent colour; its help has no track names. |
| Y1, M3 | Fixed in round 9 (the owner picked thin side lanes, like CapCut): see below. |
| M1 | Open: titles are always bold (every bundled font is a bold cut); a Regular weight needs new fonts. |
| M7, Y2 (part) | Fixed: picking a transition keeps the picked card where it was under the pointer (the list no longer reflows away). Y18 (the sheet's height): open. |
| M6 | Fixed: the cut button's tooltip says what a click does; a search for crossfade or cross fade finds Dissolve. |
| Y18 | Checked on the round 8 build: every phone tool sheet (Volume, Effects, Speed, Edit, Crop, Text) opens at the same height (its handle at y 399 at 360x640); the jump Yael saw was the transition list growing after a pick (M7). A fixed panel with a taller timeline is the room question (Y1/M3). |
| Y8, N3 | As designed (round 6, O1): a phone's Fit fits the picture to the half right of the centred playhead, so the whole edit is in view; the empty half left of 0 s is the centred playhead, as in CapCut. |
| N2 | Open (P2): a word wider than the picture (a big title) is cut at the frame with no warning; a warning needs the engine's text measure (a new Engine call), left for the text theme (EP-21). |
| Y5-Y7, Y9, Y10, Y12-Y17, Y19-Y28, M9-M26 | P2/P3: logged in the reports, open. |

Verification walk on the round 8 build (docs/m4/editing-polish/verify-r8.md): M4, M5, M6, M7, M8, Y11 fixed; Y4 fixed (a run wider than twice the picture is still cut); M2 was partly fixed (the left-edge drag with ripple on), now fixed; Y3 eased by design. No new P0/P1; new P2s: N2 (a title placed near the frame edge is clipped at 22%), N3 (Fit on a phone, as Y8).

## Round 9: thin side lanes (the owner's pick, 2026-12-12 11:13 IST)
Y1 and M3 (audit 4): with a title, an overlay and music the lanes scrolled inside the timeline and the music lane was out of sight. The owner chose
"Thin side lanes, like CapCut" over a taller timeline or keeping the scroll.
- Once the lanes do not fit under the ruler at 60 px each, every lane but the main track is 26 px (view.ts `THIN`, `layoutLanes`); while they fit,
  nothing changes (a laptop or a phone with two or three lanes keeps full lanes with filmstrips). On a 360x640 phone four lanes now fit (138 of 139 px).
- A thin lane draws the clip's name (centred) and its waveform, no filmstrip, speed or fx badges; a thin sound lane has no volume line or fade
  handles (the Volume tool has them). Its header is the kind pill alone on a phone, one row with the switches on a laptop.
- Lane geometry is one table (`View.lanes`, read through `laneTop` / `laneH` / `laneAt`): hit tests, header drags, marquee rows, drop rows, the
  Mute/Solo buttons, notices, the trim hint and the cut-off fade all follow it. The canvas exposes it as `data-lanes` (a test hook).
- Touch: a thin lane is 26 px tall, so a selected clip's trim handle also takes a finger up to 9 px above or below the lane (a 44 px target).
- Tests: tests/unit/editing-polish-r9.test.ts, tests/smoke/editing-polish-r9.spec.ts (both fail on the round 8 build).
- Screenshots (before / after, 360x640 and 1280x800): /mnt/project-files/m4/editing-polish/r9/shots/.

| | Round 9, now |
|---|---|
| 360x640, four lanes | ![](img/ep-r9-lanes-360x640.png) |
| 1280x800, five lanes | ![](img/ep-r9-lanes-1280x800.png) |

## Audit 5 (Dana: p390 travel reel; Sam: iPad portrait 768x1024 class video) and round 10
Reports: docs/m4/editing-polish/dana.md, sam.md (on the round 9 build): 51 complaints, 8 P1. Round 10 tests: tests/unit/editing-polish-r10.test.ts,
tests/smoke/editing-polish-r10.spec.ts (each smoke step fails on the round 9 build).
| ID | Status |
|---|---|
| D1 | Fixed (P1): a trim grabbed inside the phone's edge zone raced away (a 12 px drag cut 2.6 s). The zone now starts 16 px past where the finger pressed and ramps from there: the same drag trims exactly 0.5 s at 24 px/s. |
| D2, N2 | Fixed (P1): a title whose widest word is wider than the picture says so under Size, with "Fit to the picture" (one tap, sets the size that fits). Measured in the UI with the engine's own font files (text/textFit.ts). |
| D3 | Fixed (P1): on a phone, a half or full tool sheet hides the overview strip, so the timeline keeps its lanes (T1, V1 and A1 in view at 390x844). |
| D4 | Fixed (P1): after a pick, Duration sticks under the Effects tabs while the cards scroll; opening the picker by touch no longer focuses the search (no keyboard over the list). |
| S2 | Fixed (P1): the "Name · Role" lower third starts with two lines (name, role). |
| S3 | Fixed (P1): a picture dragged to the title lane (or a title to a picture lane) is no longer lit as a drop and slides in its own lane, instead of failing with a message about sound tracks. |
| S5 | Fixed: on a tablet the text values read name and number on one row, slider under them (the number no longer sits on the knob). |
| S15 | Fixed: a thin lane shows a clip's name from 40 px wide (a 3 s title at 17 px/s said nothing). |
| D8, S17 | Eased: a clip too narrow to show its name (under 56 px) has no transition squares beside it; zoom in or use the Effects tool. |
| S1 | Fixed (P1): a title's frame in the preview hugs its words (wrapped as the engine wraps them, plus the box's padding), measured in the UI with the engine's fonts (`textBlock`); the frame stays at least 44 px to grab. |
| N1 (verify) | Fixed (P1): a template that slides or fades in was invisible on its first frame, so adding one at the playhead showed nothing; the playhead now steps to where the entrance ends. |
| N3 (verify) | Fixed: the "wider than the picture" note sat over the Size row (it borrowed a sticky hint style); it is now in the flow under Size. |
| S4, S14 | Open (P1/P2): lane naming and order with two overlays (V4, T1, V2), and a 214 px timeline on an iPad portrait: a lane-model question for the owner. |
| D18, S16 | Open: Mute/Solo are 24 px in the header column; 44 px needs a wider column or a long-press menu. |
| M1, S6 | Open: titles are always bold (every bundled font is a bold cut). |
| D5-D7, D9-D17, D19-D24, S7-S13, S18-S27 | P2/P3: logged in the reports, open. |

| | Round 10, now |
|---|---|
| 360x640, a title wider than the picture | ![](img/ep-r10-too-wide-360x640.png) |
| 1280x800, the same | ![](img/ep-r10-too-wide-1280x800.png) |
| 360x640, Duration stays in sight over the cards | ![](img/ep-r10-duration-360x640.png) |
| 1280x800, a lower third: visible at once, its frame on the words | ![](img/ep-r10-lower-third-1280x800.png) |

## Audit 6 (Noa: p360 birthday montage; Daniel: 1280x800 interview cut) and round 11
Reports: docs/m4/editing-polish/noa.md, daniel.md (on the round 10 build): 57 complaints, 12 P1. Round 11 tests: tests/unit/editing-polish-r11.test.ts,
tests/smoke/editing-polish-r11.spec.ts (each smoke step fails on the round 10 build).
| ID | Status |
|---|---|
| N1, N21 | Fixed (P1): photos come in at 3 s (`STILL_SECONDS`, was 5 s), as in CapCut; a six-photo montage needed 40+ actions to retime. |
| N2 | Fixed (P1, discoverability): Beat detection existed only in the timeline's More menu. The selected music's phone toolbar now has Beats next to Volume; the result says where the marks are and how to cut to them. A one-tap "match the cuts to the beat" is open. |
| N17, D13 | Fixed: a photo's toolbar has no greyed Speed; a sound's has no Crop or Effects. |
| N9 | Fixed: Go to time takes "12s" / "1.5 sec" as seconds; bare digits stay Premiere digit entry (Daniel relies on it), and the hint says both. |
| K10, S2 | Fixed: the Name and role lower third selects only its first line, so typing a name keeps the role line. |
| N14 | Fixed: on a phone Fade in and Fade out are full rows like Volume ("Fade out" read "Fade …" over a 90 px slider); a phone under 600 px tall keeps the two halves so both stay above the fold. |
| N7 | Not reproduced: the canvas notice left after its 5 s in a fresh import on 360x640. |
| N10 | Not reproduced: Enter in a Timing field submits its form (Set). |
| K1-K6 | Open (P1, a keyboard editor's expectations): the selection after S, S; I/O + Delete to lift or extract a range; Ctrl+K is the palette; S with nothing selected splits every track; slivers after close splits; a card's + appends at the end. Owner question for K2/K3 (Premiere keys vs the web's Ctrl+K). |
| N3-N6 | Open (P1): 6 px trim handles on touch; text-only transition picker (D5); export defaults (round 6 decision); sheets that leave a thin timeline (D3, partly fixed). |
| N8, N11-N13, N15-N29, K7-K28 | P2/P3: logged in the reports, open. |

| | Round 11, now |
|---|---|
| 360x640, the selected music: Beats in the toolbar, beat marks on the ruler | ![](img/ep-r11-beats-360x640.png) |
| 360x640, Volume and both fades, one row each | ![](img/ep-r11-fades-360x640.png) |

## Round 12 (audit 6, the P1s that needed no owner input)
Tests: tests/unit/editing-polish-r12.test.ts, tests/smoke/editing-polish-r12.spec.ts (each smoke test fails on the round 11 build).

| Complaint | Now |
|---|---|
| K2 | Fixed: with nothing selected and an In/Out range set, Delete lifts the range (Magnetic on: extracts) and Shift+Delete extracts it on every unlocked track, so picture and sound stay in sync; one undo step, a note with Undo, the playhead on the new join (`timeline/rangeCut.ts`). |
| K1, K5 | Fixed: S, then S again through the piece the first split selected, selects the piece between the two cuts and says "Delete removes it". |
| K4 | Fixed (second half): with a selection the playhead is not inside, S cuts only the main track's clip there, never the song. The first half (S with nothing selected cuts the picture and its own sound) is the round 5 rule and stays. |
| K6 | Fixed: a Media card's "+" (and Enter, double-click) adds at the playhead, at the nearest cut, then moves the playhead to the new clip's end, so repeated taps still play in order. "Add as overlay" for media already on the timeline is in the card's ⋯ menu. |
| N3 | Fixed: on touch the drawn trim handle is 16 px (was 10 px) over the 44 px grab zone; clip names start clear of it. |
| K3 | Decided by the owner: Ctrl+K stays the command palette (shortcuts never change meaning with context). |

| | Round 12, now |
|---|---|
| 360x640, a selected clip: 16 px trim handles | ![](img/ep-r12-handles-360x640.png) |
| 1280x800, I at 2 s, O at 5 s, Shift+Delete: 3 s gone on picture and sound, note with Undo | ![](img/ep-r12-range-1280x800.png) |

## Wrap-up and backlog (2026-12-12, the owner closed the pass after round 12)
Rounds 1-12 are merged (PRs 427-433). A final audit 7 ran on the round 12 build (Avi, a first-timer on a 390x844 phone: docs/m4/editing-polish/avi.md;
Maya, a YouTuber on a 1280x800 laptop: maya.md). It found no P0, and every journey was finished. Round 13 shipped three of its finished fixes and
then the pass closed: A4/M3 Popular transitions above the search, with Dissolve ("a soft fade") first and the category chips in one row; M1 an
In/Out cut leaves the music whole; A2 the hold-to-move hint on the first drag that starts on any clip (tests: tests/smoke/editing-polish-r13.spec.ts,
tests/unit/editing-polish-r12.test.ts).

Decided by the owner: Ctrl+K stays the command palette. Shortcuts keep one meaning everywhere and never change with context.

Open, in the order we would take them (ids point into the audit reports):
1. **P1, the timeline under sheets.** On a phone the Edit, Text, Transition and Audio sheets leave a 46-90 px strip of timeline (A3, N6, D3). Needs an
   owner call on the sheet height against the picture's size.
2. **P1, transitions.** Thumbnails or previews, Dissolve/"Fade" first, a usable list height at 1280x800, and a 44 px cut marker that stays visible
   after a transition is set (A4, A5, M3, M4, N4, D5). Popular first and the one-row chips shipped in round 13; on a 360x640 phone the Popular tiles still start below the sheet's peek.
3. **P1, the In/Out cut also cut the music** (M1): fixed in round 13.
4. **P1, import places everything** (M2, S8): the song, a second video glued after the first, and a transition at once. Round 4 chose to place a batch;
   the alternative is to keep b-roll and music in Media until asked.
5. **P1, moving a clip on touch** (A2): hold-to-move is not discoverable. The hint now comes on any clip (round 13); "Move earlier / later" buttons are open.
6. **P1, Go to time "3" = frame 3** (A1, N9): bare digits are Premiere digit entry (round 11), "3s" is seconds. Phone users expect seconds.
7. **P2, notices** that stay across steps and cover the toolbar or lanes (A10, A11, M15, N7, D6, S20).
8. **P2, lanes and targets:** thin V2/T1/A2 lanes, waveforms gone (M9, K7, S15); 24 px Mute/Solo (A18, M14, D18, S16); the tiny piece between two
   cuts (A7, K5); Fit with a long song (A9, D7); the empty half-timeline before the centre playhead (A8).
9. **P2, audio you can see:** no volume line or fade ramp on clips (M8, K13), no per-track meters or dB (K12), no multi-clip volume (M7).
10. **P2, cutaways:** Overlay ignores the selected clip; no one-click "as overlay at the playhead" for media already placed (M5, K6), no whole-second
    snap on trims (M6), overlays and titles do not follow a speed change (M12).
11. **P2, titles:** size shown as "8 %" (A12), no words on title clips (A13), no outline/shadow suggestion (A14), a lower third without Name/Role
    fields (M10, K10), bold-only fonts (M1 of audit 4, owner).
12. **P2, export:** the 1080p default upscales a 720p project; WhatsApp sits under a scroll (A19, N5, D19); no YouTube preset (M16); "Save" does
    not say where (A21).
13. **P2/P3, the rest:** the phone strip hides half its tools behind an arrow (A15, D12), small labels (A16), Go to time box cut off (A17), no history
    list (M11), the focus frame round the timeline (M17), Split shortcut not shown (M18), and the audit 6 items N8, N11-N29, K7-K28 not listed here.

## Log
- 2026-12-12 00:00-00:50 IST: research, three persona audits (above), this plan.
- 2026-12-12 01:00-02:20 IST: round 1 built and checked against the baseline build with the same steps.
- 2026-12-12 02:20-03:50 IST: round 2 checked (full smoke), round 3 built while PR 427 waits for the owner's OK.
- 2026-12-12 03:50-04:10 IST: audit 2 (Lior, Ruth) on the round 3 build.
- 2026-12-12 04:10-05:40 IST: round 4 built; each fix checked against the round 3 build with the same test.
- 2026-12-12 05:40-06:40 IST: R8 and round 5 (notices, Lower under voices, hold hint, add-track row); each fix fails on the round 4 build and passes now (tests/smoke/editing-polish-r5.spec.ts). Audit 3 (fresh personas) on the round 5 build.
- 2026-12-12 06:40-07:20 IST: round 6 from audit 3 (O1, G2, O5, O17, G15, G1, G7, O25); each smoke test fails on the round 5 build.
- 2026-12-12 07:55-08:35 IST: round 7 (room and reach: G11, G17/O18, O26, O10/O9, O19, O12, O3); each test fails on the round 6 build.
- 2026-12-12 08:35-08:45 IST: audit 4 (Yael p360, Marcus 1280x800) on the round 7 build: 54 complaints, 7 P1.
- 2026-12-12 08:45-09:10 IST: round 8 (M2, Y4, M5, M4, Y11, Y3, M8, M7, M6); Y1/M3 and M1 left for the owner.
- 2026-12-12 09:10-09:50 IST: full smoke on the round 8 build (621 passed, 7 known container failures/flakes), verification walk by fresh personas, M2 left-edge drag fixed.
- 2026-12-12 11:13-11:42 IST: round 9, thin side lanes (the owner's pick on the timeline-room card); 66 timeline smoke files on the round 9 build: 413 passed, none failed.
- 2026-12-12 11:50-12:50 IST: audit 5 (Dana p390, Sam iPad portrait) on the round 9 build: 51 complaints, 8 P1; round 10 fixes D1-D4, S2, S3, S5, S15, D8/S17; verification walk (verify-r10.md): 6 fixed, 3 partly (S2, S3, S15), new N1 and N3 fixed with S1; each smoke step fails on the round 9 build.
- 2026-12-12 13:20-14:15 IST: rounds 1-10 merged (PRs 427-431); audit 6 (Noa p360, Daniel 1280x800) on the round 10 build: 57 complaints; round 11 (N1, N2, N17, N9, K10, N14).
- 2026-12-12 14:15-15:00 IST: PR 432 (round 11) merged; round 12 (K2, K1/K5, K4, K6, N3).
- 2026-12-12 14:30-15:20 IST: PR 432 and PR 433 (round 12) merged; final audit 7 (Avi p390, Maya 1280x800): no P0; round 13 stopped by the owner, kept as a bundle; backlog above.
- 2026-12-12 15:15-15:30 IST: round 13 (A4/M3, M1, A2) shipped as one PR, then closed.

## Sim 8 (2026-12-12, after Eshel's own test): what shipped and the backlog
Five personas drove the real build with canvas-pixel checks (reports and shots: project files `m4/sim8/`): Rivka (63, first time, 360x640), Noam (16, CapCut user, 390x844), Dave (47, first time, 1280x800), Maya (29, Canva/iMovie), Shira (38, Premiere/DaVinci).
Shipped in PR 459: transitions show at once (playhead to mid-transition, cut button, Space, Enter+Delete, plain words), the Effects drawer rethink (laptop 380 px + Details folded, tiles, Popular first; phone tile strip), visible effect defaults, WebGPU start-up falls back to WebGL2, 9:16 export centred, double-click a title to edit it, the "sound runs past" notice only after the person's own edit.

Backlog (open):
- P1 N5: the transition button on a cut hides beside a selected clip and is ~22 px (keep it visible, 44 px hit area).
- P1 N6: new projects default to 16:9 with no shape question; 9:16 sits off the end of the phone toolbar.
- P1 N7: a rotated portrait clip's move/resize box is a small landscape box.
- P1 R3: looks are under four tall sliders in Colour (Effects now opens on Popular looks, so this is partly met).
- P1 R4: export opens on Resolution/Frame rate; "Where is it going?" (WhatsApp, TikTok) is below the fold. R5: the WhatsApp preset made 16.5 MB ("under 16 MB").
- P1 D4: a 16:9 project exported 9:16 gets bars (centred now); reframing to fill is not built.
- P1 M2: transitions cannot be dragged onto a cut. M3: effects cannot be browsed with nothing selected. M5: search "film" lists Flicker first.
- P1 S4: the transition on the timeline has no draggable edges or duration label. S5: no shortcut for the default transition.
- P1 phone: a picked effect's controls still list vertically in the sheet (Vignette card ~550 px tall); a CapCut-style one-slider row is next.
- Risk: on a real GPU, if WebGPU's VideoFrame copy fails mid-session wgpu panics the preview worker (needs a JS-side copy or a wgpu patch). The WebGPU preview with real video frames is unverified in CI (SwiftShader cannot import a VideoFrame).
- P2: no hover preview for effects; no tooltip on the cut icon; look thumbnails use a stock image; Strobe shows nothing on most paused frames (by nature); scopes are small in the left panel; blur radius in %; typed transition duration clamps to 3 s silently; Ctrl+K stays the palette (Eshel's rule); tiles and chips cut at the phone's bottom edge; no "apply to all" for transitions; Fit timeline not fitting; no visible "saved" sign; Mask tab 40 px wide at 320 px.
