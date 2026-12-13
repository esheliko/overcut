# Audit 7: Avi (62, first video edit, phone p390 touch, 390x844)

Persona: Avi, 62, never edited video, used CapCut once with a grandchild. Patient, confused by jargon and small buttons. Setup: http://localhost:4229, route `/` for first look (project auto-created), real touch via CDP drags, one persistent page across the whole journey. Software rendering, so playback/export speed is pessimistic (export of 17 s finished in ~20 s anyway).

## 2. Tasks

| task | actions (me) | CapCut (est.) | time | result |
|---|---|---|---|---|
| 1 First look at `/` and start | 0 (project already open; tap Import media) | 2-3 | 5 s | done, calm empty state |
| 2 Import 4 files | 2 (picker counted) | 6-8 (multi-select in one go) | 4 s | done; photo, beach, food, song land in order automatically |
| 3 Order beach, photo, food | 1 long-press-drag (500 ms hold, 20 steps) after a fit/zoom hunt (3 gestures) | 2-3 | ~25 s | done with pain: had to guess long-press |
| 4 Photo 5 s | tap (select by drag), Edit, "3 s" chip, type 5, Set = 4 taps + keys | 4-5 | 20 s | done; ripples later clips |
| 5 Cut a second from the beach clip | timecode tap + "3s" Enter, Split, timecode "4s" Enter, Split, Delete = ~9 actions | 6-7 (scrub twice) | 40 s | done with pain: first try "3" gave frame 3 |
| 6 Title, bigger | Text, Add text, type, drag size slider (+1 Fit tap) = 4 + typing | 5-6 | 30 s | done; slider hit a clipping warning at 16% |
| 7 Fade between two clips | scroll timeline, tap the cut marker, search "fade", Dissolve = 5 | 3-4 | 45 s | done with pain (no "Fade", Dissolve is below the fold) |
| 8 Music quieter, end with video | tap song, Volume, drag slider, End with the video = 4 | 4-5 | 20 s | done, one of the best flows |
| 9 Watch back | go to 0, Play | 2 | 10 s | done; plays, timeline scrolls under centre playhead |
| 10 Export for WhatsApp | Export, scroll, WhatsApp, Export = 4; watched progress | 3 | 25 s | done; finished, never needed to cancel |

## 3. Complaints log

| id | sev | where | complaint (Avi) | better design | screenshot |
|---|---|---|---|---|---|
| A1 | P1 | Go to time (timecode) | I typed "3" to jump to 3 seconds and landed on frame 3, a blink after the start. The photo length box said "3 s" and "type 3" in its hint, so I thought a bare number meant seconds. I did not notice until the preview looked wrong. | A bare number means seconds (frames only with a colon or "f"), and the field shows the result in words ("jumps to 3 s"). | 12-at3.png |
| A2 | P1 | Reorder clips | I never would have found that you must press and hold the clip to move it. Quick drag just scrolls. No hint, nothing says "hold to move". Nothing in the toolbar either (no Move left/right). | One-time hint on first long press, plus "Move earlier / later" buttons in the clip toolbar. | 06-reorder.png |
| A3 | P1 | Edit sheets cover timeline | When Edit/Text/Transition/Audio sheets are open I only see a 90 px sliver of timeline, so I cannot see my title, where the cut is or the fade I just made. I closed the sheet every time to check. | Sheets collapse to a half height by default on phones, or the timeline stays above the sheet. | 09-len5.png, 25-dissolve.png |
| A4 | P1 | Transition picker | "Fade" is what I asked for and there is no Fade. The first sheet shows Cut and Dip to colour, and Dissolve is one scroll down. I found it only by searching "fade" (which finds Dissolve, nicely). Words only, no pictures. | Put Dissolve/Fade first with a label "Fade", thumbnail previews, and keep the sheet taller. | 24-search.png |
| A5 | P1 | Transition marker | The cut marker (small bow-tie) is 24 px wide and sits on the edge of the screen; between beach and photo there is none at all after my cut. I did not know that tapping it is how you fade. After applying, it shrinks to a tiny triangle. | A visible "+" at each cut (44 px) with the word "Fade", staying visible after applying. | 22-scrolled.png, 26-pre.png |
| A6 | P2 | Delete button look | After my second cut the Delete button looked greyed out (dim), so I almost did not tap it. It was working. | Same full-strength look when active. | 14-split2.png |
| A7 | P2 | Cut result | The piece between the two cuts is selected, but on screen it is 14 px wide, almost invisible, and the notice covers the bottom. If I had not read the toast I would not know what is selected. | Zoom to show the selected piece, brighter highlight. | 14-split2.png |
| A8 | P2 | Timeline starts empty | The playhead sits mid-screen and the first half of the timeline is empty dark space, so I see only half my clips. | Start scrolled so clips begin at the left, or fit to the full width. | 03-fit.png |
| A9 | P2 | Fit button | I tapped "fit timeline" and nothing visibly fitted; the clips still ran off the right edge, with a 30 s song making everything small. | Fit should show the whole video, ignoring music over-length. | 03-fit.png |
| A10 | P2 | Music longer than video | A notice at import says "Sound runs 14 s past the video: Trim to the video". Good, but it sat over the toolbar and the timeline and stayed for ages, so it covered things I needed. | Auto-dismiss in 4 s. | 02-import-after.png |
| A11 | P2 | Stale toasts | "Drag an edge to trim" and "Cut at 00:04:00..." stayed on screen across several steps, hiding the bottom of the timeline and the minimap. | Dismiss on next action. | 04-pinch.png, 15-deleted.png |
| A12 | P2 | Text size | The size slider shows "8 %". 8% of what? At 16% "Grandpa's" got cut off at the edges and a warning appeared below, off-screen. I had to scroll to see "Fit to the picture". The default title looks small for a phone. | Show "Small / Medium / Big" chips; clamp the slider to what fits; default bigger. | 19-size.png |
| A13 | P2 | Text on the timeline | My title clip is a purple box with no words on it. With three texts I would not know which is which. | Show the text on the clip. | 21-tl.png |
| A14 | P2 | Text colour on busy video | White title on the colour bars is readable but my test clip is wild; there is no suggestion of an outline or box until I find Outline preset. Presets (Plain, Outline, Box) only appear in the first sheet before I press Add text. | Keep style presets in the Text edit sheet. | 16-text.png |
| A15 | P2 | Strip scrolls | The bottom toolbar has 9-10 icons and only 5 show; the rest hide behind a small arrow. Volume on music is 4th, but Speed/Edit/Replace are cut off at the edge. | Fade hint at the edge; fewer top-level icons. | 27-song.png |
| A16 | P2 | Strip icons small | Strip buttons are 68x56 but icons are about 20 px and labels tiny (about 11 px); for my eyes the labels are hard. | Larger labels (14 px). | 27-song.png |
| A17 | P2 | Timecode field | When I tap the time it opens a box where the left of the number is cut off ("00:08:00" shown as "0:08:00"), and I get no hint what to type. | Wider field, example text under it. | 11-timecode.png |
| A18 | P2 | Mute/Solo | Mute and Solo icons beside the tracks are 24 px; I miss them. Solo means nothing to me. | 44 px targets; hide Solo behind a menu. | 03-fit.png (controls list) |
| A19 | P2 | Export default | Export opens on TikTok/Reels 1080p (upscaled from my 720p project). I asked for WhatsApp, which is below the fold in a scroll; the size heading says "Up to about 14.3 MB" for the wrong choice. | Ask "Where is it going?" first, WhatsApp visible, defaults to the smallest right size. | 31-export.png |
| A20 | P3 | Export progress | Good: big percent, frame count, "About 1 second left", Hide/Cancel. But the first 5 s said "Working out the time left..." and the "Keep this page open" line is small. | Fine. | 33-prog2.png |
| A21 | P3 | Export done | Nice "Your video is ready", but "Save" does not say where it goes (Photos? Downloads?) and no "Share to WhatsApp". | A Share button on phones. | 34-done.png |
| A22 | P3 | Photo length hint | The chip says "3 s" but is a stopwatch icon button; I tapped it by luck. A dedicated "Duration" tab next to it does the same thing (two doors). | One path. | 07-edit.png |
| A23 | P3 | Edit panel names | "Edit" opens a Photo panel with Fit, Fill, Stretch, Transform, Position X/Y, Scale, Rotation, Blend. For a first-timer, "Stretch" and "Blend" are jargon and the length is hidden in a small chip. | Put "How long?" first and hide advanced items. | 07-edit.png |
| A24 | P3 | Opening state | Clean and welcoming, but timeline, "More", "Edit tool: Select" and the arrow icon are puzzling before I have anything. "Select" and the pointer icon mean nothing to me. | Hide tools until there is a clip. | 01-first.png |
| A25 | P3 | Photo preview | The photo only fills a small box in the middle of the vertical preview (Fit), with big black bars. A normal photo would look the same. | Default to Fill for photos on a vertical canvas. | 07-edit.png |
| A26 | P3 | Slider precision | Volume slider on a 225 px track is jumpy (landed on 33% when I aimed for 30). | Step buttons or 5% snapping. | 29-endvid.png |

Counted 26 real complaints; nothing was lost (no P0).

## 4. Top 5 things that would most change how editing feels

1. Keep the timeline visible with sheets open (A3), the single biggest gap versus CapCut on a phone.
2. A visible, labelled fade/transition at each cut with Fade first and thumbnails (A4, A5).
3. Bare numbers mean seconds in Go to time (A1), and a visible way to move clips without a secret long press (A2).
4. Strip toasts away faster and make the selected piece obvious (A10, A11, A7).
5. Friendlier text sizing and export defaults ("Small / Medium / Big", WhatsApp first) (A12, A19).

## 5. Still there from audit 6 / Fixed (only what my journey touched)

Fixed: photos import at 3 s (N1: the default is now 3 s, though still no "apply to all"); Beats shows in the phone toolbar for music (N2); touch trim handles are bigger (the 16 px handles on the photo drew clearly, N3 improved); "End with the video (13 s past it)" is clear and one tap; "12s" Go to time works; second split selects the piece between the cuts and Delete removes it with a clear message; export opens, progresses and finishes cleanly.
Still there: sheets covering the timeline (N6 = A3); transition picker words-only with Dissolve below the fold (N4 = A4); export defaults to TikTok/1080p with WhatsApp under a scroll (N5 = A19).
