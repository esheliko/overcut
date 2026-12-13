# Audit 6, Noa (p360, 360x640 touch)

## 1. Persona and setup
Noa, 34, cheap Android phone (p360 touch). Birthday montage for her dad's 70th: 6 photos (photo.jpg x6, ~3 s each), clip1-beach.mp4, clip3-food.mp4, song.mp3 (30 s), title "Happy 70th, Abba!" at the start, a transition on a few cuts, song fading out, export for WhatsApp. CapCut twice, impatient, big thumbs, 15 minutes. Build http://localhost:4226. Software rendering, so playback/export speed is pessimistic (export of 33 s took ~60 s in this box; not blamed). Screenshots are in /tmp/ep/audit6/noa/ (NN-*.png). Note: the brief's song is 30 s and "40 s" was not reachable with these files; my result is 33 s.

## 2. Tasks
| task | actions (me) | CapCut (est.) | time | result |
|---|---|---|---|---|
| First look at `/` | 0 | 0 | 5 s | ok, but empty 16:9 box and "Import media" |
| Import 6 photos + 2 videos + song | 2 (picker) | 3-4 (picker, tick 8, Add) | 5 s | done; canvas silently became 9:16 from the first video, toast stays up |
| Photos to 3 s each (6x) | per photo: tap clip, Edit, Length chip, type, Set, Close, Close panel = 7 (or 1 tap + 1 drag + handle hunt) = ~42 | 0 (photos import at 3 s) or 3 each | long | done with pain |
| Add 2 more photos from bin | 5 (strip Media, "+" x2, close) | 3 | 10 s | done, they arrive at 5 s again |
| Title "Happy 70th, Abba!" | Text, Add text, type = 3 (+keyboard) | 4 | 8 s | done, good: text is selected and ready to type |
| Transition on a cut | tap square, scroll the sheet twice, find Dissolve, tap = 4 | 3 | 12 s | done with pain (list below the fold, text-only) |
| Song fade out 3 s | tap song, Edit, tap fade field, type 3, Enter, close = 6 | 3 | 8 s | done; label "Fade ..." truncated |
| Cut to the music beat | none exists | Beats/auto-match = 2 | - | failed (no beat markers seen anywhere) |
| Export for WhatsApp | Export, scroll, WhatsApp preset, Export = 4 (+scroll) | 2-3 | ~60 s render | done, 12.6 MB, but default preset is TikTok at 1080p |

## 3. Complaints log
| id | sev | where | complaint | better design | screenshot |
|---|---|---|---|---|---|
| N1 | P1 | import, photos | Every photo comes in at 5 s. I wanted 3 s on all six. There is no "photo length" default and no "apply to all photos". I had to open Edit -> Length for each photo (about 7 actions each, 40+ in all). CapCut gives 3 s photos and it took me no work. | Default photo length 3 s (or ask once at import); multi-select + set length; "apply to all photos" | 04-tapphoto.png, 11-length.png |
| N2 | P1 | cut to music | Nothing helps me cut to the song. No beat markers, no "match cuts to the beat", no snap to the music. CapCut has Beats in 2 taps. The whole point of this video is cut to the music and I did it blind. | Beat markers on the song lane, trim and cut snap to them, one-tap "auto-cut photos to beat" | 37-song.png |
| N3 | P1 | trim photo by drag | The trim handle is a thin bar of about 6 px inside the clip edge; the ones I can see are not 44 px. Drag it by thumb and I often scrub the timeline instead (my second drag moved the playhead to 2 s, not the edge). | Wide (44 px) invisible hit zone on each handle, bigger bar when selected | 05b-trim1retry.png |
| N4 | P1 | transition picker | After tapping the square on the cut I get a sheet with search and category chips only. Dissolve is two scrolls below. No thumbnails, no preview, just words: "Flip", "Slide over", "Slide away". I pick blind. CapCut shows small animated tiles at once. | Top row of 6 popular ones with animated thumbnails, Dissolve first | 33-trans-big.png, 35-scrolled2.png |
| N5 | P1 | export preset | Export opens with TikTok / Reels selected and 1080p high-lighted; WhatsApp is the 4th card below the fold, under a scroll. I said "for WhatsApp" and the default would give a bigger, upscaled file (720p project made "larger" to 1080x1920). | Remember last choice / put WhatsApp first for 9:16 small projects; ask "Where to share?" as the first step; do not default to upscale | 41-export.png, 42-export-scrolled.png |
| N6 | P1 | sheets cover timeline | When the text, edit, audio or transition sheet is open the timeline is a 46-90 px strip; I can't see where my title sits or what my fade does on the waveform. I typed the title blind. Still the worst thing on a phone. | Half-height sheet that keeps the selected lane and playhead in view, or a compact bar | 27-typed.png, 40-fade.png |
| N7 | P2 | canvas toast | "Canvas set to 9:16 from clip1-beach.mp4 / Change" appeared after import and stayed for the whole session on top of the bottom lane (song lane) and over the preview when the sheet is open. I never asked for it and had no X. | Auto-dismiss in 4 s, dock above the toolbar, swipe away | 02-imported.png, 10-edit.png |
| N8 | P2 | canvas | It chose 9:16 because the first clip was 9:16. Good for WhatsApp, but my photo is a different shape and was letterboxed with the black bars; I did not choose Fit/Fill and nothing told me. | Ask "Vertical (9:16) fits WhatsApp: use it?" and offer Fill for photos | 02-imported.png |
| N9 | P2 | timecode | "Go to time": I typed 12 and got frame 12 (0.4 s), not 12 seconds. Typing "12s" just turns the box red with no message. In the Length box "3" means seconds. Two meanings of a bare number. | One rule; red box says why and shows an example; seconds default | 15-at12.png, 16-bad.png |
| N10 | P2 | length dialog | Edit -> Length opens a Timing dialog with Start, End, Length, three Set buttons. For "make it 3 s" I type 3 and then must also press Set; Enter did nothing for me. If I close without Set, nothing is saved and nothing says so. | Enter applies; one Length field, no Start/End by default | 11-length.png |
| N11 | P2 | length dialog | The dialog hides the timeline so I can't see the clip shrink or the next clips move up (ripple) when I press Set. | Show the change behind or a toast "Total 33 s -> 31 s" | 13-set3.png |
| N12 | P2 | transition cut square | The small square on each cut is about 24 px (not 44). I hit it only because I knew its x. At a 3 s photo it sits on the name label, and it vanishes after the cut moves. | 44 px target, always visible between clips | 31-start.png |
| N13 | P2 | transition feedback | After choosing Dissolve the playhead jumped to 3:15 and the clip got big selection handles; I could not tell if the dissolve is applied to this cut only or all. No "apply to all cuts". CapCut has "Apply to all". | "Apply to all cuts" button; fixed dissolve badge on the cut | 36-dissolve.png |
| N14 | P2 | audio fade | The Fade out box is cut to "Fade ..." and the slider is a 90 px sliver. Dragging for 3 s is luck; I typed 3 into a 40 px field. No fade shape drawn on the song until I close the sheet. | Preset chips (1 / 2 / 3 s), full label, draw the ramp live | 40-fade.png |
| N15 | P2 | song vs video | Song is 30 s; the video is 33 s (after my trims) and nothing told me the last 3 s are silent, nor did it offer to fit. | Offer "Fit pictures to the song" / "Trim video to music" | 24-all.png |
| N16 | P2 | root toolbar | Only Media, Audio, Text, Effects, Captions fit; Overlay, Split, Canvas, Edit hide behind a chevron with no cue. | Per-context shorter list, scroll fade-out edge | 01-first.png |
| N17 | P2 | clip toolbar | Photo toolbar offers Speed (greyed out), Crop, Keyframe. Delete is 3rd, no Duration button though that's my main need for a photo. | "Duration" as first tool for photos | 04-tapphoto.png |
| N18 | P2 | timeline Fit | Fit makes the project occupy only the right half of the strip (content starts under the centre playhead) and the left half is empty. | Fit puts the whole project across the full width | 19-fit.png |
| N19 | P2 | thumbnails | In the zoomed-out view some photo clips are plain blue blocks and in the first screenshot after import (and at 24 s) the preview was black until I moved. I could not tell which block was which photo. | Thumbnails for every clip immediately, even tiny | 19-fit.png, 20-media.png |
| N20 | P2 | media bin | Six separate "photo.jpg" tiles, no counters or names. To add the same photo again I had to find any tile; the tile has 3 overlapping buttons (tags, more, add) of 44 px that sit on top of the picture. | One tile with "x6"; one big "+" | 20-media.png |
| N21 | P2 | bin add | "+" added a photo at the END of the video (good) but at 5 s again, not the 3 s I had just set on the others. | Remember last photo length | 22-added2.png |
| N22 | P2 | trim feedback | During the trim drag the preview still shows the photo; for videos the pill "3.0 s . -2.0 s" is good but nothing shows the exact end frame in the video trim. | Show the frame at the handle plus length | 06-middrag.png |
| N23 | P2 | text panel | The Text panel is a long scroll: text box, Length, three fonts, then Size. I did not find colour or position of the title without scrolling; the sheet leaves only a 60 px timeline. Title in the preview is small and wraps in two lines at default. | Presets ("Birthday", "Big title"), colour and size at first view | 27-typed.png, 28-sheetbig.png |
| N24 | P2 | selection frame | A selected photo shows a full frame with 4 round handles and a rotation dot on the preview, hiding the picture I am looking at. | Thin frame, handles only on touch | 04-tapphoto.png |
| N25 | P3 | track headers | Mute/Solo are 24x24 px at 5 px from the edge. | 44 px | 02-imported.png |
| N26 | P3 | timeline scroll | One 150 px drag across the empty lane moved the playhead 9 s, another one different; I could not land on a given clip. | Same ratio, no inertia | 07-pan.png |
| N27 | P3 | export | Progress screen buttons "Hide / Export another / Cancel export" are heavy; I don't know what "Hide" does to my export. When it finishes I get Save / Export again / Close. Good time estimate ("About 49 s left"). | Share to WhatsApp button next to Save | 44-exporting.png |
| N28 | P3 | export summary | The estimate says "Up to about 27.8 MB" for the TikTok default, while WhatsApp wants under 16 MB; only the WhatsApp card says so. | Warn at the top when over 16 MB | 41-export.png |
| N29 | P3 | first look | Export is bright teal and the lane hint says "Import media to start" at the same time. Project name "Untitled proj..." is cut. | Grey Export until there is a clip | 01-first.png |

## 4. Top 5 that would change how editing feels
1. Photos default to 3 s with "apply to all" (N1, N21).
2. Beat markers and snap for cutting to music (N2).
3. A phone layout where the sheet never hides the timeline (N6).
4. Real 44 px handles, cut squares and track buttons (N3, N12, N25).
5. Transition and export pickers with the common choice first and live thumbnails (N4, N5, N13).

## 5. Still there from audit 5 / Fixed (only for what I touched)
Still there: D3/N6 (timeline hidden under sheets), D5 (text-only transitions, N4), D7 (Fit leaves left half empty, N18), D8/S17 (small cut squares, N12), D12 (chevron hides tools, N16), D13 (toolbar with greyed Speed on a photo, N17), D18/S16 (24 px mute/solo, N25), D19 (default 1080p upscale, N5), D20 (canvas flips to 9:16 silently, N8), D24 (minimap strip at the bottom when something is selected), S6/D16 (text panel long scroll, N23), D21/S19 (big selection frame, N24), S20/D6 (toast over lanes, N7), D11 (scrub inertia, N26).
Fixed (seen working): D4 (Duration now stays in sight after picking a transition), S10 (song now starts at 0:00), D23 (no toast on the audio sheet), S25 (typed title was one undo step: "Undo Edit text" still separate but the Add text is selected and ready to type), trim pill "3.0 s . -2.0 s" works well, title preview hugs its words.
