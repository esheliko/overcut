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
| Trim 2.0 s off a clip's start, exactly (phone) | 2, but lands at 1.93 s | 2 | 2, exact (snap) | |
| Split a clip and delete the second half (phone) | 8-9 (split failed once) | 5 | 4 | |
| Cut out a 0.5 s "um" (phone) | about 17 | about 6 | 6 | |
| Trim to an exact frame (phone / desktop) | 2 tries / 4 tries, failed by drag | zoom + drag | first try | |
| Music that ends with the video, quieter, faded (phone) | 13, overshot 0.9 s | 8-10 | 7 | |
| Title, styled, at the top, 3 s (phone) | 14 | 9-12 | 8 | |
| Transition between two clips (phone) | 9-10 | 4 | 3 | |
| Warm look on a clip (phone) | 14 | 6-8 | 4 | |
| Export at 1080p (phone) | about 11 | 3 | 3 | |
| Split with Ctrl+B / step a frame with an arrow, clip selected (desktop) | fails / selects the next clip | works | works | |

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
- **Round 4** (EP-20..EP-22) and a fresh audit by new personas that did not see the earlier rounds.

## Log
- 2026-12-12 00:00-00:50 IST: research, three persona audits (above), this plan.
