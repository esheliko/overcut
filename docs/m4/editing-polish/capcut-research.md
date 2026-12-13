# CapCut editing UX research (benchmark for OverCut phone UI)

Research date: 2026-12-11. Method: web search + fetch of official CapCut pages, tutorials, reviews.

**Confidence legend** used on every claim that matters:
- **[S: url]** stated by that source.
- **[K]** author knowledge of the app (layout/gestures widely known, NOT confirmed by a fetched source this session; verify on a real device before committing to a design number).
- **[E]** estimated tap count, derived step by step from the UI as understood; no tutorial gave a count.

**Honest limit:** fetched sources were thin on mobile toolbar detail (CapCut's own pages give only 3-step overviews). The tap table is therefore mostly [E]. Recommended follow-up: one person records the flows on a real iPhone/Android CapCut and replaces [E] with measured counts.

Sources used:
- CapCut beginner tutorial: https://www.capcut.com/resource/capcut-tutorial-for-beginners
- CapCut iPad guide: https://www.capcut.com/resource/ipad-capcut-editing
- CapCut trim guide (desktop): https://www.capcut.com/features/how-to-trim-a-video-capcut-workflow
- Transcript of 11 mobile tips: https://gotranscript.com/public/top-11-capcut-video-editing-tips-from-text-effects-to-green-screens
- Shortcut lists: https://www.skillademia.com/shortcuts/capcut-shortcuts/ , https://capcutguide.com/capcut-keyboard-shortcuts/
- Reviews/complaints: https://www.eesel.ai/blog/capcut-reviews , https://explore.picc.co/why-mobile-video-editing-so-frustrating/ , https://androidauthority.com/i-am-ditching-capcut-3545614 , https://www.sikayetvar.com/en/capcut-us/capcut-locked-everything-behind-pronow-we-cant-use-basic-features
- Competitors: https://www.videomaker.com/reviews/software/adobe-premiere-for-iphone-review-a-step-up-for-mobile-editing/ , https://techpp.com/2025/05/01/instagram-edits-vs-capcut/ , https://videowizardtools.com/capcut-vs-inshot-vs-vn/
- UI-changes help page (CapCut admits tool locations move after updates): https://www.capcut.com/th-th/help/capcut-ui-update-changes

---

## 1. CapCut mobile: screen layout per state

General frame [K]: top bar = back arrow (left), resolution/Export button (right; "1080P" chip next to a blue Export arrow). Preview in the middle with a play button, time "00:03 / 00:12" and undo/redo/fullscreen row directly under it. Timeline below with the playhead fixed in the centre. Bottom toolbar (single horizontally scrolling row of icon + label, ~5 visible, rest by swipe).
Export is top right [S: iPad guide, beginner tutorial].

| State | Bottom toolbar, in order [K] | Visible before scroll |
|---|---|---|
| Nothing selected (root) | Edit, Audio, Text, Overlay, Captions, Stickers, Effects, Filters, Format (canvas ratio), Background, Adjust, (Templates/AI tools vary by build) | about 5 |
| Video clip selected | Split, Speed, Animations, Cutout/Remove BG, Volume, Beats, Filters, Adjust, Mask, Effects, Opacity, Delete, Crop, Rotate, Mirror, Reverse, Freeze, Replace, Keyframe etc. (order changes between versions) | about 5 |
| Text selected | Edit, Style (font/colour/stroke), Animations, Text-to-speech, Auto lyrics/captions, Tracking, Split, Duplicate, Delete | about 5 |
| Audio selected | Volume, Fade, Beats, Split, Voice changer, Speed, Delete, Extract | about 5 |

Key structural facts:
- **Toolbar replacement, not a panel:** selecting a clip swaps the root toolbar for a contextual one, and a back arrow (left of the toolbar) returns to the root toolbar. Deselect by tapping empty timeline. Tool sub-panels (e.g. Speed, Style) open as a bottom sheet over the toolbar with a check mark to confirm [K]. Result: every second-level action is "select clip, find the icon in a scrolling strip, tap, adjust, tick".
- **Overlay vs Edit:** the root toolbar item "Overlay" adds a PiP clip on a new track above main [K]. The transcript also shows "tap a clip and select the overlay option to move it to another track" [S: gotranscript] and keyframes reached via Video > Basic > diamond beside Scale [S: gotranscript] (so keyframes are not on a top-level icon; they are inside a sub-tab).
- **Instability:** CapCut itself publishes a help page on "why feature positions or the UI changed after I updated" [S: capcut.com/th-th/help/capcut-ui-update-changes]. Tool order is not stable, which hurts muscle memory.
- Toolbar count: the clip toolbar has well over 15 entries, about 5 visible at once on a 390 px phone [K]; the rest is discoverable only by horizontal swipe with no scroll hint beyond a cut-off icon.

## 2. Timeline behaviour (mobile)

- **Fixed centred playhead** (white vertical line); the content scrolls under it [K]. Scrubbing is a one-finger horizontal drag on empty timeline or on a clip (drag on a clip scrolls, it does not move the clip unless long-pressed) [K].
- **Pinch zoom** two fingers, out = whole project, in = frame-level [S: iPad guide: "pinching out shows the whole project, pinching in allows frame-by-frame cuts"].
- **Select clip:** single tap; selected clip gets a white rounded border with two white handles at the left and right edge [K]. Handles are chunky white bars, roughly 12-16 pt wide, taller than the clip thumbnails strip [K, estimated size].
- **Trim:** drag a handle; while dragging the preview shows the frame at the handle and a duration label (e.g. "2.4s") appears; a light haptic ticks as the edge crosses the playhead or a neighbour clip boundary [K]. Trim also snaps to beat markers (yellow dots) when beat match is on [S: gotranscript: "clips snap to them when you trim"].
- **Split:** put playhead on the cut, select clip, tap Split (scissors) [S: iPad guide names the Split tool as main cutting tool]. Split only acts on the selected clip.
- **Delete:** select clip, tap Delete (trash) in toolbar [K].
- **Reorder:** long-press a main-track clip; all clips collapse into small equal thumbnails; drag to new position; release re-expands [K]. Only works on the main track; overlays move freely by dragging.
- **Multi-track:** overlay tracks stack above main; text/sticker/audio each get their own lanes; clips drag between lanes [K]. iPad guide: "a dedicated overlay track holds B-roll, graphics, effects, leaving the main track untouched" [S].
- **Main-track magnet:** bottom-left icon on the track row toggles magnetic snapping/auto-close gaps for the main track [K]. No magnet on overlays.
- **Track head (left of the timeline):** small "mute clip sound" speaker toggle, and "Cover" thumbnail button [K]. The scroll column also holds a "+" button at the track end to add more media [K]. These sit in the same column and scroll with the timeline.
- **Keyframe button:** a diamond icon appears in the preview/timeline area when a clip is selected in the keyframe-capable sub-panel; its location differs per panel (Video > Basic panel diamonds next to each property) [S: gotranscript]. Auto-keyframe on edit once the first diamond exists [K].
- **Undo/redo:** two arrows just under the preview, right side, with fullscreen [K]. Single-step, no history list.
- **Overly sensitive touch** is an issue in Premiere iPhone, not CapCut [S: videomaker], but CapCut also moves clips on accidental long-press [K, forum-type complaint, unverified].

## 3. Benchmark table: task -> CapCut mobile taps

Counting rules: a tap is one discrete touch; dragging a handle = 1; selecting multiple gallery items = 1 per item. "Estimated" = derived by me from [K] UI. Only "from source" entries have a URL.

| Task | Taps (mobile) | Steps | Basis / source |
|---|---|---|---|
| New project from 3 phone clips | 6 | New project, tap 3 clips, Add (and maybe a permission dialog first time) | Tutorial gives "tap New project, select videos" [S: beginner tutorial]; count [E] |
| Split a clip in two | 3 (2 + scrub) | scrub playhead (drag), tap clip, tap Split | Split tool existence [S: iPad guide]; count [E] |
| Delete the second half | +2 | tap second half, tap Delete | [E] (the second half is selected by tapping; may need toolbar scroll if Delete is off-screen) |
| Trim a clip's end | 2 (tap clip + 1 drag) | tap clip, drag end handle | [E] |
| Reorder two clips | 1 long-press + 1 drag (about 2) | long-press, drag, release | [E] |
| Add music from device file | 5-6 | Audio, Sounds/"From device" tab, pick file, tap Add (+ permission) | [E]; CapCut puts device files under a sub-tab not on the first screen [K] |
| Add text title, change font/colour/position | about 9-12 | Text, Add text, type, tick; Style tab, Font, pick, Colour, pick, tick; drag on canvas | [E] |
| Auto captions | 4-5 | Captions (or Text > Auto captions), choose language, Start/Generate; wait; (then edit style: select a caption, Style, change, "apply to all" toggle) | Flow stated in [S: gotranscript: "tap text, auto captions... edit one caption's style and apply to all"]; count [E]. Free limited to once a month per [S: androidauthority]. |
| Change speed (normal) | 4 | tap clip, Speed, Normal, drag slider / presets, tick | [E] |
| Change speed (curve) | 5-6 | tap clip, Speed, Curve, pick preset or Custom, tap point to edit, tick | [E] |
| Transition between two clips | 4 | tap the small white square between clips, choose category, pick transition, tick (+ drag duration) | [E] |
| Apply filter and adjust brightness | 6-8 | tap clip (or root Filters), Filters, pick, tick; then Adjust, Brightness, slide, tick | [E] |
| Keyframe zoom-in | 7+ | tap clip, Video (or Edit), Basic, diamond at Scale, scrub to later point, change scale (pinch or slider; keyframe auto-adds) | Path [S: gotranscript]; count [E] |
| Crop/rotate to 9:16 | 3-5 | tap clip, Edit/Crop (Rotate), rotate/ratio chip, tick; or simply Format > 9:16 | [E] |
| Change canvas ratio | 3 | nothing selected, Format, pick ratio (tick) | [E] |
| Export at 1080p | 3 | tap resolution chip, choose 1080p, tap Export arrow | Export top right, settings chosen [S: iPad guide]. iPad guide also claims free 2K/4K, 50/60fps and custom bitrate. Watermark/end card: default end card toggle removable in settings [S: gotranscript]; Pro required for no-watermark claims in some regions [S: androidauthority] |

**Time-to-first-export for a first-timer making a TikTok** (no source measured it; [E]): launch + sign-in/consent prompts (CapCut asks for account/permissions and shows upsell; about 20-40 s) + select 3 clips (10 s) + trim/split (30-60 s) + add music (30-60 s) + captions (20-60 s incl. wait) + export (20-60 s). Realistic first-timer total: 4-8 minutes; experienced user: 1.5-3 minutes. OverCut target: under 2 minutes for a first-timer with templates "Auto cut + captions + export" in 3 taps.

## 4. Feedback and feel

Mostly [K], no fetched source covers it in detail:
- **Haptics:** light tick when a dragged trim handle or clip edge snaps to the playhead, a clip boundary or a beat marker; a heavier tap on the long-press that starts reorder mode. Moves to snap are visible as a thin vertical white/yellow guide.
- **Snap lines:** playhead-to-clip-edge and clip-to-clip (main track magnet), yellow beat dots on audio [S: gotranscript].
- **Preview while trimming:** preview shows the frame under the dragged edge (scrubbing feedback) and a floating duration bubble; the preview does not play.
- **Toasts:** brief dark pill toasts at the screen bottom ("Saved to camera roll", "Copied"), plus upsell sheets for Pro features.
- **Export:** full-screen progress with percentage and "do not lock screen / keep app open" text, then a done screen with share targets (TikTok, WhatsApp, etc.) and "Done"/"Share". Export crashes near completion are a known problem on Android [S: picc.co].
- **Ads/notifications:** frequent promotional notifications and ads [S: androidauthority].

## 5. Text and caption editing UX

[K] unless noted:
- Tap Text > Add text: a keyboard opens with the text field overlaid on the preview, a tick confirms. Text appears as a purple-ish bar on its own lane.
- Selecting a text layer: canvas shows a box with corner handles (rotate, scale via one corner, delete/duplicate icons at corners) and drag-to-move; pinch scales and rotates; on-canvas double tap re-opens the keyboard.
- Style panel tabs along the top: Keyboard/Font/Style/Effects/Bubble/Animations; colour grid with eyedropper; stroke, shadow, background chips, spacing sliders.
- Auto captions: generates one text lane per sentence; style tab edited once and "apply to all" is required explicitly [S: gotranscript]. Editing captions after generation goes through a list sheet in some builds.
- Text-to-speech: select text, tap text-to-speech, choose voice; output lands as a separate audio track [S: gotranscript]. Tracking: select text, Text > Tracking [S: gotranscript].

## 6. Known complaints (where to beat it)

From sources:
- **Paywalling basic features**, auto captions limited, watermark/credits, pricing confusion [S: sikayetvar, androidauthority, picc.co].
- **Spammy notifications and ads** [S: androidauthority].
- **Export crashes, overheating, hidden storage use, RAM exhaustion without warning** [S: picc.co]; "laggy, out of sync" on Pro [S: sikayetvar].
- **Lost projects after login** [S: https://www.sikayetvar.com/en/capcut-us/capcut-deleted-my-work-after-logging-in-hours-of-editing-lost].
- **UI shifts between versions** [S: capcut help page above].
- **Clumsy for long-form, light timeline for complex multi-track** [S: eesel.ai]; desktop reportedly buggier than mobile [S: eesel.ai].
- **Optimised for speed rather than deep precision** compared with VN [S: videowizardtools].

From knowledge [K] (unverified in this session, likely true; verify with a Reddit pass): toolbar icons hidden off-screen; two-level navigation; keyframes buried; "where is X" after updates; accidental moves on long press; no multi-select of clips on phone; no visible history; silent Pro gating on effects picked from library (you only learn at export).

## 7. Other editors (one paragraph each; mostly summary-level sources)

- **VN:** rated "very strong" timeline control, clean, precise and intentional trimming; free without watermark [S: videowizardtools, picc.co]. Copy: precision and no watermark.
- **InShot:** basic timeline; quick simple cuts, not for complex timelines [S: videowizardtools]. Copy: simplicity for 80 % of users; avoid its limits.
- **iMovie [K]:** magnetic single main track, a yellow-bordered selected clip with trim handles showing a precise time tooltip, pinch to zoom, tap-and-hold-less split via the playhead + Action menu; very few tools visible, which makes it easy but limiting.
- **LumaFusion [K, picc.co lists it as a $30 one-off]:** pro multitrack, magnetic toggle per track, long-press to select multiple clips, trim by dedicated trim view with two-up frames. Selection model: tap select, multi-select with a toggle.
- **Instagram Edits:** CapCut-like interface with small learning curve; basic timeline (trim, split, overlays); only 9:16; no keyframes comparisons say absent in table, though reviews list them [S: techpp.com]; free 4K without watermark [S: picc.co].
- **YouTube Create [K]:** simple linear timeline with big touch targets, auto captions and beat sync; trimming via handles with a bubble; limited tracks.
- **DaVinci Resolve for iPad [K]:** the Cut page with a dual timeline (overview strip above zoomed one); Apple Pencil/touch trimming, ripple/roll edits; heavy for a phone.
- **Premiere on iPhone (2025):** preview on top, timeline below with a draggable divider to resize; tapping a clip shows trim tools; tapping an edit point shows transitions; arrow buttons for frame-accurate nudges; pinch zoom; drag snaps; unlimited tracks; weak: touch overly sensitive, clips moved by accident; audio fine-tuning limited [S: videomaker]. Copy: frame-nudge arrows, edit-point tap = transition; beat: forgiving gesture thresholds.

## 8. CapCut desktop

- **Layout [K]:** top = menu/project name and Export; **Media panel top-left** (Media, Audio, Text, Stickers, Effects, Transitions, Captions, Filters, Adjustment, Templates tabs), **Player centre**, **Details/inspector panel right** (Video, Audio, Speed, Animation, Adjustment tabs; Basic has scale/position/keyframe diamonds), **timeline bottom** with a toolbar row (Select, Undo, Redo, Split, Delete, Freeze, Mirror, Crop etc.) on top of the timeline and, at its right end, magnet, link and zoom controls [K].
- **Shortcuts:** Split = Ctrl+B (Cmd+B on Mac) [S: capcut trim page; capcutguide]. Play/pause Space; frame step Left/Right; set In/Out I and O; Shift+X range [S: capcutguide]. Q and W as "trim left / trim right to playhead" are in the owner's brief and match common knowledge [K]; the fetched Skillademia list gives instead Q = insert at playhead and W = overwrite, plus Ctrl+Shift+D "delete and close gap", Ctrl+Shift+Z redo, Alt+K keyframe, Ctrl+R speed, M mute [S: skillademia; page also says it may be a user-customised/unreliable cheat sheet, so treat as unconfirmed]. Verify in the installed app's Shortcut list.
- **Selection/ripple/magnet [K]:** main video track is magnetic (clips close gaps, delete = ripple on the main track); the **Magnet** icon toggles snapping to playhead and clip edges; **Linkage** icon links video and its audio; "Auto snapping" is a settings toggle; Ctrl+click multi-select; Shift+click range; drag a box to select. Delete on the main track closes the gap unless the magnet is off.
- Reviewers: lighter than Premiere; cramped for complex multi-track [S: eesel.ai].

## Benchmark summary (for the build target)

| Task | CapCut taps | Source | OverCut target |
|---|---|---|---|
| New project, 3 clips | 6 [E] | beginner tutorial (overview) | 4 (pick 3 in the system picker, auto-open) |
| Split | 3 [E] | iPad guide (tool exists) | 2 (tap clip + Split, or "split at playhead" always visible) |
| Delete second half | +2 [E] | - | +1 (Delete visible for selected clip) |
| Trim end | 2 [E] | - | 1 drag after select, with bubble + haptics |
| Reorder | 2 [E] | - | 1 long-press drag with shrink |
| Music from device | 5-6 [E] | - | 3 |
| Text title + style | 9-12 [E] | - | 6 |
| Auto captions | 4-5 [E] | gotranscript | 2-3, free, unlimited |
| Speed normal / curve | 4 / 5-6 [E] | - | 3 / 4 |
| Transition | 4 [E] | - | 3 |
| Filter + brightness | 6-8 [E] | - | 5 |
| Keyframe zoom | 7+ [E] | gotranscript | 4 with a "Zoom in" preset |
| 9:16 crop | 3-5 [E] | - | 2 (Format sheet) |
| Canvas ratio | 3 [E] | - | 2 |
| Export 1080p | 3 | iPad guide | 2 |

## Patterns worth copying

1. Fixed centred playhead + pinch zoom to frame level (CapCut; iPad guide).
2. Contextual bottom toolbar per selection, with back arrow (CapCut) but see below.
3. Long-press to reorder with shrunk thumbnails.
4. Beat markers that trimming snaps to [S: gotranscript].
5. Frame-nudge arrows beside the timeline (Premiere iPhone [S: videomaker]); tap an edit point for transitions.
6. Draggable divider between preview and timeline [S: videomaker].
7. Apply-style-to-all for captions [S: gotranscript]; make it default.
8. Keyframe presets (e.g. "zoom in") rather than manual diamonds.

## Patterns worth beating

1. **Tool strip overflow:** show at most 5-6 core actions (Split, Delete, Speed, Volume, Trim-to-playhead?) in a fixed bar and a "More" sheet with search, instead of an unbounded scrolling row.
2. **Stable layout:** never reorder tools between releases [S: capcut UI-change page].
3. **No Pro gating, ads, notifications, watermark; captions unlimited** [S: androidauthority, sikayetvar].
4. **Forgiving touch:** accidental-move complaints [S: videomaker re Premiere]; require a small movement threshold before drag; undo toast "Moved clip - Undo".
5. **Visible undo history and autosave** after lost-project complaints [S: sikayetvar].
6. **Export that does not crash:** chunked/resumable export, memory warning before it [S: picc.co]; show ETA and allow cancel.
7. **Precision:** VN-level control: numeric trim time on tap-hold, 1-frame nudge, zoom to frames [S: videowizardtools].
8. **Keyframes discoverable:** one diamond button on the playhead row, shared by all properties.
9. **Multi-select on phone:** CapCut lacks it [K]; add a Select mode.
10. Measure time-to-first-export in the smoke tests as a budget.

## Gaps to close before relying on this document
- Replace [E] tap counts with measured counts on a real CapCut (iOS and Android), same 3 clips.
- Reddit threads were not fetched (search returned only complaint aggregators); do a targeted pass on r/CapCut.
- Confirm desktop Q/W semantics and the Magnet/Link icon placement in the installed CapCut desktop.
