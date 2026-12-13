# Lior audit (360x640, touch, CapCut user) — OverCut

Setup: Playwright, p360 touch, `/?e2e=bare`, 4 clips + song.mp3 imported in one go. Screenshots in `lior/`.

## 1. Journey log

| Step | What I did | Taps/actions (OverCut) | CapCut (est.) |
|---|---|---|---|
| Import 4 clips + song | Import media, picked 5 files | 2-3. Canvas auto-set to 9:16 720x1280 with a toast. Clips and song land on the timeline in order, no ask | 3 (select 4 clips, Add) |
| Trim each clip | Tap clip, drag the end handle | 3-4 per clip; first attempts missed the handle (hit zone only ~2-3 px wide at 313 vs 311), so 2 of 3 drags did nothing, no feedback | 2 per clip, handle is large |
| Split + delete half | Move playhead, tap Split, tap Delete | 4. My first playhead drag didn't move it (touch started in the ruler area); Split said "Nothing to split", Delete then removed the whole clip silently | 3 |
| Reorder two clips | Long-press-hold drag | Plain drag does nothing, silently. Hold 600 ms then drag works but there is no hint, and drop target is hard to judge (landed after clip3 not clip2) | long-press, drag, 3 |
| Transition | Select clip, Effects, Transition tab, scroll, Dissolve | 6-7; it plays and the playhead jumps to the cut (nice) | tap the small "+" between clips, 2-3 |
| Speed | Select clip, Speed, 2x | 3 (good, presets 0.5/1/1.5/2); custom speed/curves hidden below the fold | 3 |
| Big outlined title, 3 s | Text, Outline preset | 2 taps, default length 3 s, text selected, keyboard opens: very good | 4-5 |
| Music under, original lower | Select clip, Volume | slider is there, but 100% is the only readout; I could not find "lower clip audio when music plays" | 3 |
| Look/filter | Effects, Add effect / Colour tab | Add effect shows no list; Colour tab is only sliders (Brightness, Contrast...). No one-tap looks found | Filters tab, thumbnails, 2 taps |
| Preview from start | Play | 1 tap, plays. Timeline scrolls under a fixed centre playhead | 1 |
| Export TikTok 9:16 1080p | Export, 1080p | 1080p chip is below the fold; selecting it unselects "Original" and everything still says 720x1280; no TikTok button | Export, 1080p default, 2 taps |
| Pinch / playhead / undo / long-press | tried each | Pinch zoom works. Playhead drag works only from the playhead head. Undo works with named labels. Long-press on a clip does nothing visible | all work, long-press = menu |

## 2. Complaints

| ID | Sev | View | Step | Complaint (Lior's voice) | CapCut does | Suggested fix | Screenshot |
|---|---|---|---|---|---|---|---|
| L1 | P1 | p360 | Trim | "I grab the end of the clip and nothing happens. Then one pixel over it works." The trim handle hit zone is tiny; 313 missed, 311 hit, start handle at 128 missed too. No feedback on a miss (the playhead just jumps). | Fat handle, 20+ px touch area | Make handle touch area >= 44 px wide (extend into the clip, win over body drag when selected), and show a haptic/visual pressed state | 12-trim4.png |
| L2 | P1 | p360 | Export | "I tap 1080p and the whole screen still says 720x1280, the 'Original' card is no longer lit and nothing is lit. Is it 1080 or not?" Destinations all say "stays 720x1280" after choosing 1080p. | 1080p default for 9:16; picks apply instantly and the summary updates | Update destination text to the chosen size; keep one preset highlighted; 1080p default for a phone project | 42-export-1080.png |
| L3 | P1 | p360 | Export | "I want TikTok. There is no TikTok button." TikTok is a sub-line under "Original" ("Same file as YouTube 1080p, TikTok / Reels / Shorts"), the 1080p chip is below the fold. Export button says "Export anyway". | One-line resolution/fps panel, Export | Add a TikTok/Reels preset card (1080x1920, 30 fps) first; rename button "Export" unless there is a real blocker | 40-export.png |
| L4 | P1 | p360 | Import / Export | "Project came out 720x1280, not 1080. For TikTok I want sharp." Canvas auto-set to 720x1280 from the first clip, so 1080p export is an upscale. | Project is 1080x1920 for vertical | Canvas should default to 1080x1920 for vertical media | 03-tapclip.png |
| L5 | P1 | p360 | Export | "It says 'Your video has 1 gap (1 s) that will be black' and I did nothing. I just imported." The 29 s video vs 30 s song leaves a 1 s black gap right after import; the card takes half the screen and pushes the real info down. | Music longer than video is just trimmed | Auto trim music to video on import, or collapse the warning to one line | 40-export.png |
| L6 | P1 | p360 | Effects | "Where are the filters? I tapped Add effect and nothing opened." After tapping Add effect (1.2 s later) the screen is identical: "No effects yet". Colour tab is only slider rows. No looks with thumbnails. | Filters tab with preview thumbnails, tap to apply | One-tap Looks row with live thumbnails on the Effects tab; Add effect must visibly open a list | 46b-fxpick.png |
| L7 | P1 | p360 | Panels | "Every panel is a tiny slit. I scroll inside a window the size of a sticker." The bottom sheet takes ~240 px and shows 2-3 rows (Colour: one slider; Transitions: search box and nothing else until I scroll twice). Pulling it taller shrinks the preview to a thumbnail and still shows ~4 rows. | Short sheets with one row of big thumbnails | Horizontal thumbnail rows, fewer vertical sliders, sheet with snap points that keep preview at 9:16 | 28-transition.png, 23-sheet-tall.png |
| L8 | P1 | p360 | Speed | "Speed panel shows 4 presets, the rest is hidden: custom speed and curves are under the fold and the text is cut off." Ramp buttons ("Ease in", "Bullet time") are half cut at the bottom. | Speed has Normal and Curve tabs with a slider | Put a custom speed slider at top; do not clip rows | 17-speed-tall.png |
| L9 | P2 | p360 | Timeline | "The clips start in the middle of the screen." The left 45% of the timeline is empty because the start sits under the centre playhead; leaves ~150 px for 30 s of footage. Fit doesn't actually fit (song bar still runs off the right edge). | Clips start at the left, fit shows whole project | Fit should show the full project; start-of-timeline padding only when scrolling | 02-imported.png |
| L10 | P2 | p360 | Timeline | "Three tracks are 3 tiny rows; the music track gets cut off." Only V1/A1 and half of music fit; when I zoom, a minimap strip covers the music track. | Video track tall, audio thin | Collapse audio rows by default; drop the minimap on phone | 06-pinch.png |
| L11 | P2 | p360 | Reorder | "I dragged a clip and nothing happened, no message." A plain drag does nothing and gives no hint; needs a ~600 ms hold. Drop position has no insertion marker I could see; clip went after clip3 instead of clip2. | Long-press lifts the clip, gap opens where it lands | Show a lift animation + insertion line; hint toast on a plain drag | 36-drag-hold.png |
| L12 | P2 | p360 | Long-press | "Long-press on a clip does nothing." No menu, no vibration, no selection. | Long-press = drag/reorder mode or menu | Long-press: lift for reorder, or open the clip menu | 36-drag-hold.png |
| L13 | P2 | p360 | Split | "Playhead drag from the ruler didn't move it; Split said 'Nothing to split' in a long banner that covers the timeline." The toast covers the sheet and the timeline exactly where I'm working, and Delete then deleted the whole clip (2 clips: video + audio) silently. | Drag anywhere on timeline scrubs; split is one tap | Make the ruler area scrub; show toasts above the toolbar, not on the timeline; Delete should confirm which part | 16-speed.png |
| L14 | P2 | p360 | Selected clip | "A toast about 9:16 sits on top of my timeline on first tap." The 'Canvas set to 9:16 ... Change' banner appears on first selection and covers the clips I want to touch. | none | Show once at import, above the preview, auto-hide | 03-tapclip.png |
| L15 | P2 | p360 | Tool strip | "The toolbar scrolls sideways and I don't know what's off-screen." With a clip selected there are 13 tools in one row (Split, Delete, Volume, Effects, Speed, Edit, Crop, Duplicate, Replace, Extend, Detach, Keyframe); only ~4 visible with a tiny arrow. | Bottom toolbar, same, but with the key items first | Put Split / Delete / Speed / Volume first (they are), add a fade at the edge; group rest under "More" | 03-tapclip.png |
| L16 | P2 | p360 | Transition | "Transitions are a plain list of words: Dissolve, Flip, Whip pan. I can't see what they do." No thumbnails or animated previews; picking needs scroll past 'Into the next clip / At this clip's start' toggle, which I don't understand. | Thumbnail grid with animated preview | Add animated thumbnails; default to the cut between this clip and the next | 30-trans-scroll2.png |
| L17 | P2 | p360 | Volume | "I want the music under the clips. I found a volume slider per clip but no 'duck' / balance." Slider is thin with the number far away; Fade in/out sliders are only ~94 px wide each. | Per-track volume + Voiceover/Audio ducking | Add a Music-vs-clip balance row and make sliders full width | 24-volume.png |
| L18 | P2 | p360 | Text | "Text is tiny: default 8%, I have to scroll the sheet four times to reach colour, outline, size." Outline preset: outline is hard to see on my video. Keyboard will cover the sheet on a real phone. | Big default text, colour/outline are on a horizontal bar | Default 12-14% for 9:16; show the Outline options next to the textarea | 23-sheet-tall.png |
| L19 | P3 | p360 | Playback | "Little red/green meter bars sit over the bottom of my video while playing." Level meters are drawn on the picture; they look like a bug. | none | Move meters beside the timecode | 47-playing.png |
| L20 | P3 | p360 | Preview | "There's a grey spinner next to Play all the time and 'Preparing smooth playback 80%' text somewhere." The loader never explains itself; first frame looks like a TV test pattern (fixture clip). | Quiet background cache | Show progress in one place; hide when ready | 02-imported.png |
| L21 | P3 | p360 | Top bar | "The project name is cut: 'Untitled proj...'." | Name hidden on edit screen | Hide name on phone or widen | 02-imported.png |
| L22 | P3 | p360 | Track controls | Mute/Solo buttons 24x24 px, "Solo" means nothing to me. | Mute icon, 44 px | Enlarge to 44 px, drop Solo on phone | 02-imported.png |
| L23 | P3 | p360 | Undo | "Undo label after a drag that missed still says 'Undo import of song.mp3'". Not wrong, but with no feedback on a miss I can't tell whether anything happened. | Undo greys out | Flash the affected clip on every successful edit | 12-trim4.png |

## 3. Switch / go back

Top 5 that would make Lior switch from CapCut:
1. Named, instant undo/redo and a fast "Add text" with a 3 s default plus outline preset (2 taps).
2. Free, no watermark, no account, works offline: export for free at any resolution.
3. Transitions that play across the cut and move the playhead there so I see the result right away.
4. Pinch-zoom and playhead scrub work on touch; clips carry their own audio lane.
5. Speed presets, freeze frame, reverse, loop, ramps in one panel.

Top 5 that make Lior go back to CapCut:
1. No filters/looks I can browse with thumbnails; "Add effect" shows nothing (L6).
2. Panels are tiny scroll slits; transitions are a text list (L7, L16).
3. Trim handles are tiny, drag that silently does nothing, no long-press (L1, L11, L12).
4. Export is confusing: 720p default, no TikTok button, 1080p chip hidden and contradictory text (L2-L4).
5. Timeline wastes the left of the screen, fit doesn't fit, music track covered (L9, L10).
