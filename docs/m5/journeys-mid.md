# M5 lane M: mid-M5 persona audit (newcomers first)

UX-0 pass (Eshel 2026-12-12 18:35 IST: the app is "for everyone, technical geniuses and dummy newcomers alike"). Five personas drove the
real built app from `m5` at f98c728 (includes the M4 effects/transitions fix, PR 459 via 461), `npm run build`, served locally with
COOP/COEP, Playwright Chromium with touch emulation and real CDP touch drags. Nothing was fixed. Shots and raw notes:
`/mnt/project-files/m5/audit-mid/` (file names in the last column). Times IST, 2026-12-12 evening.

**Honest limits.** Software rendering, no GPU: playback and export speed are pessimistic. No real OS: "leave the app mid-export" was
emulated (hidden visibility state + `Page.setWebLifecycleState frozen`), which does not stop a Worker the way Android or iOS can, so it shows
the UI survives, not that a real background freeze does (FU-6 device run). Captions could not download a model (huggingface.co is not
reachable here). Share was tested with a stubbed `navigator.share`/`canShare` (Chromium headless has neither). Tap counts are from the
persona's path; per-task wall times were not journaled (scripted), so only export times are given. CapCut counts come from
`m4/editing-polish/capcut-research.md` and are estimates.

## Verdicts

- **P0: 0. P1: 5. P2: 17. P3: 7.**
- **Pixels: every effect and transition tested shows on the picture in all four states** (paused, while dragging its slider, touch
  scrubbing on the ruler, playing), and in the exported file. The M4 fix holds on phones.
- **WebGPU flags**: the app starts and effects show, but through the WebGL2 fallback: an `engine panic` (wgpu `webgpu.rs:2573` unwrap,
  OperationError) is logged at start and the preview reports `backend: webgl2`. The WebGPU renderer itself is still unexercised here.
- **Biggest newcomer stoppers**: "make it shorter" has no obvious door (M5A-1); a look or a fade goes on one clip only, with no "apply to
  all" (M5A-2, M5A-12); the Effects door with nothing selected and the Export dialog still open with technical words and settings
  (M5A-4, M5A-5); landscape phone layout breaks the Effects panel (M5A-3).

## Pixel verification

Method: crop of `.canvas` (180x321 at p390), same frame with and without the change (the effect's own on/off switch, Remove transition,
or a baseline captured first). Numbers: mean absolute difference 0-255 / % pixels changed by more than 12, plus Laplacian sharpness and HSV
saturation where they tell the story. **Noise floor** (no change, frame f vs f+2, needed because a frame read while playing can be off by
one or two): 7.0 / 28%. Clips: a 9:16 Mandelbrot clip (cut at frame 240) into a 9:16 test-pattern clip. "Scrubbing" = touch drag on the
ruler with the finger still down when the shot is taken. "Playing" = three frames read while playing, compared with the same frames
paused and switched off.

| change (how the persona applied it) | paused | while dragging its slider | scrubbing (touch) | playing |
|---|---|---|---|---|
| Gaussian blur (Effects tab, Popular tile) | **yes** 17.1 / 49%, sharpness 1149 -> 154 | **yes**, live: Radius 5 -> 9.1 under the finger, 8.8 vs before | **yes** 23.6 (f135) | **yes** 28.1 / 27.9 / 27.2 |
| Look "Vivid pop" | **yes** 18.7 / 83%, saturation 180 -> 210 | **yes**, live (Strength) 13.6 | **yes** 16.0 (f133) | **yes** 22.8 / 22.6 / 21.6 |
| Colour: Brightness (Colour > Adjust) | **yes** 28.1 / 97% | **yes**, live 53.2 | **yes** 34.3 | **yes** 40.2 / 40.5 / 38.9 |
| Dissolve ("To the next clip") | **yes**: the pick moves the playhead to f255 (mid); 115 at f240, 89 at f248, 41 at f256, 0 at f232 and f270 | **yes**, live (Duration 1 -> 2.5 s) 43.9; but the playhead jumps to f278 on release (M5A-13) | **yes** 79.0 (f250) | **yes**, smooth ramp 115 -> 6.6 over f241-266 |
| Slide | **yes** 118 / 132 / 145 (f243 / 248 / 256) | **yes**, live 92.4 | **yes** 131 (f248) | **yes** 117 -> 24 over f241-267 |
| Ellipse mask (Avi, t768) | **yes** 84.7; dragging the shape on the picture moves the mask (X 50 -> 69.8), not the clip | - | - | - |
| LUT, imported warm.cube (Avi) | **yes** 4.5 (R +7, B -7; the masked picture is mostly black); no file loaded = 0.0 | - | - | - |
| Keyframed Scale 100 -> 150 % over 3 s (Avi) | **yes** 75.4 at f90, 1.1 at f0 | - | - | - |
| Exported file (Michal: Warm film, title, Dissolve) | look in the file (18.5 vs the source frame, warmer), title present, blend at 30.5 s | - | - | - |
| WebGPU flags run: blur / Dissolve | **yes** 19.8 / 47.3 (WebGL2 fallback after the panic) | - | - | - |

Shots: `px-02-blur-added.png`, `px-03-after-scrub.png`, `px-08-dissolve-picked.png`, `px-10-slide.png`, `mi-export-strip.png`
(source frame, exported frame with look + title, then three frames across the Dissolve).

## Personas

### 1. Savta Rina, 72, first smartphone video ever (p360)

Her grandchild's three birthday clips and a song; wants it shorter, with music, sent to the family. Reads every word literally, taps what
is big, never drags unless told to.

| goal | her taps | CapCut (est.) | result |
|---|---|---|---|
| open, import 3 clips | 3 (Import media + picker) | 3 | done |
| make it shorter | 8 (tap clip, More, Edit, "⏱ 8 s", type 4, Set, close, close) after hunting; the drag path is 3 (tap clip, ">\|", drag the edge) once known | 2 | done with pain; she would ask the grandchild |
| add the song | 5 (Tools, Audio, Add music, picker) | 4 | done (music trimmed to the video by itself) |
| send it to the family | 5 (Export, scroll, WhatsApp, Export, Save); 15 s video exported in 183 s here, 9.48 MB | 2-3 | done with pain |

Journey. *"It opens straight into a black box with 'Import media' and 'Try the sample'. Fine, I press Import."* (`m-p360-00-first.png`)
After the import a dark strip says "Drag an edge to trim · ✂ splits at the playhead" over the bottom of the picture: *"Edge? Playhead?"*
(`r-01-imported.png`). To make it shorter she taps the clip: Split, Speed, Volume, Effects, Delete, More, Tools. *"Nothing says shorter.
Split? I don't want to break it."* (`r-02-tapclip.png`). She tries More: Edit, Crop, Duplicate, Replace with..., Extend to playhead, Detach
audio, Keyframe (`r-03-more.png`). Edit opens Fit / Fill / Stretch / "⏱ 8 s" and Position X sliders (`r-04-edit.png`). The 8 s button opens
"Timing of clip1-beach.mp4" with Start / End / Length and a line about "minutes:seconds:frames (30 frames per second), for example 00:12:15"
(`r-05-length.png`). She types 4 and presses Set: it works and the rest moves up. The drag path also works once found: the ">|" button on
the clip fits the whole clip on screen, and dragging its right edge shows "4.07 s · -3.93 s" and snaps to the playhead
(`r2-02-after-endbtn.png`, `r2-03-trimming.png`), but nothing tells her that is the way.
Music: back to Tools, Audio, Add music. A notice "Music trimmed to 0:15 · Undo" covers the picture and the sheet hides the music track, so
the only sign is the notice; the sheet underneath shows "TRACK LEVELS · A1 · M · S · 0.0 dB" (`r-10-music.png`).
Export opens on Resolution and Frame rate (`r-12-export.png`); "Where is it going?" is below the fold, with TikTok preselected for her
tall video ("made larger from your 720x1280 project") (`r-13-export-scrolled.png`). She picks WhatsApp: 9.48 MB, under the 16 MB promise
this time. The ready screen offers Save (Share only where the browser can share files) and warns "older apps (e.g. QuickTime) may play it
without sound" (`r-15-export-done.png`). *"Is it in my gallery now? Will my son hear it on his iPhone?"*

### 2. Yoni, 12, CapCut habits (p390)

Fast cuts, a filter, text, a transition, a speed ramp; expects CapCut gestures.

| goal | taps | CapCut (est.) | result |
|---|---|---|---|
| pinch to zoom the timeline | 1 pinch (24 -> 88 px/s) | 1 | done |
| three fast cuts | 7 (tap clip, then swipe + Split x3) | 6 | done; swipes fling further than meant (2 s asked, 3.4 s moved) |
| speed ramp "Bullet time" | 3 (Speed, Ramp, Bullet time) | 3 | done; curve editor with 4 draggable points is clear (`yo-05-bullet.png`) |
| trim by dragging an edge | 1 drag | 1 | done: live picture and "2.73 s · -1.0 s" readout, gap closes (`yo-07-trimming.png`) |
| hold and drag to reorder | 1 | 1 | done, but the collapsed tiles are blank (M5A-9) (`yo-09-hold-drag.png`) |

*"Split is right there when I tap a clip, nice."* After the third cut a notice says "Cut at 00:06:28. The piece between your two cuts is
selected: Delete removes it" while the playhead reads 10:14 (`yo-02-splits.png`): *"What piece? I didn't select anything, and 6:28 isn't
where I am."* After the ramp the clip shows no ramp badge. Hold-to-move works and the sound follows, but in the collapsed row every tile is
the same grey box: *"Which one am I holding?"*

### 3. Michal, 41, parent, never edited (p390)

Holiday clips (16:9 talking clip, 16:9 b-roll, a 9:16 clip, a photo); wants it "nicer", a title, a fade between clips, export and share.

| goal | taps | CapCut (est.) | result |
|---|---|---|---|
| import 4 items | 3 | 3 | done (canvas 16:9 from the first clip) |
| "make it nicer" on the whole video | 4 for the first clip (Effects, Select the clip at the playhead, Looks, Warm film) + 4 for the next (Copy, swipe, tap clip, Paste) + 3 per further clip: 14 for 4 clips | 3 (Filters, pick, Apply to all) | done with pain |
| a title | 4 + typing (Close, Tools, Text, Big title) | 2 + typing | done (`mi-11-title-typed.png`) |
| a fade between clips | 4 per cut (2 swipes, tap the cut icon, Dissolve) | 2-3, one "Apply to all" | done per cut (`mi-14-dissolve.png`) |
| export and share | 3 (Export, Export, Share); 33 s in 73 s here | 2-3 | done; Share shows when the browser can share files |

*"I tapped Effects and it talks about a playhead and an adjustment layer."* (`mi-02-effects-nosel.png`). The look lands on one clip only
(`mi-04-look-added.png`); the copy icon gives no "copied" feedback, and to reach the next clip she swipes the timeline, which flings past it
(`mi-06-scrolled.png`, `mi-12-at-cut.png`: aimed at the 12 s cut, landed at 29:25). The cut icon opens the Transition tab directly, which is
good. Export starts on the right preset (Original for 16:9) (`mi-15-export.png`), but promised "Up to about 12.7 MB" and made **20.4 MB**
(`mi-19-saved.png`). The file plays with look, title and Dissolve (`mi-export-strip.png`); its sound is Opus in MP4.

### 4. Avi, 35, prosumer (t768 touch tablet)

Keyframes, masks, colour, LUT, captions, voice-over, export settings.

| goal | taps | CapCut (est.) | result |
|---|---|---|---|
| keyframe Scale 100 -> 150 % | 3 + seek (diamond, move playhead, type 150) | 4 | done, diamonds on the clip (`av-03-keyframes.png`) |
| ellipse mask, moved on the picture | 5 (Effects, Mask, Add mask, Ellipse, drag) | 4 | done (`av-06-mask-ellipse.png`) |
| LUT from a .cube file | 6 (Add effect, search box, LUT, Import LUT file..., picker) | 5 | done, library keeps it, "Remove from this device..." offered |
| captions | 2 (Captions, Make captions from speech) then a model card | 3 | blocked here by design: asks before any download, no request made (`av-14-captions-run.png`) |
| voice-over | 4 (Audio, Voice-over, Record, Stop) | 3 | done with a fake mic; clip lands at the playhead |
| export settings | 2 (Export, Advanced) | 2 | MP4 / WebM, Quality High / Medium / Low, loudness targets; no bitrate or audio codec choice |

Selecting a clip opens its Edit panel on the tablet now (BL-5 part). The player bar's Canvas button is cut by the right edge on first open
(`av-01-imported.png`). With no effects, the Effects tab stretches "Add effect" into a 204x210 px block with two 44x210 px columns beside it
(`av-09b.png`). Typing on a hardware keyboard before the search box has focus runs single-key shortcuts: T silently made the clip 2x
(half the length), U switched the edit tool to Slide (`rep-after-T.png`); the keys are right by the owner's rule, but nothing on screen
says what happened.

### 5. Dana, 55, non-technical (p360 portrait and landscape)

Rotates the phone mid-edit; leaves the app mid-export and comes back.

| goal | taps | result |
|---|---|---|
| rotate while a look is selected | 0 | state kept (look, selection, playhead), but the landscape Effects panel is broken (M5A-3) (`da-02-landscape.png`, `dl-01-landscape-transition.png`) |
| rotate back | 0 | fine |
| leave mid-export, come back | 0 | emulated hide + 15 s freeze: export went on (7% -> 31%) and finished; UI fine. Real OS freeze: device run |
| ask to be told when done | - | "Tell me when it's done" sits under the sticky Hide / Export another / Cancel footer at 360x640 (`da-04-exporting.png`) |

*"I turned the phone and the words at the top of the panel ran into each other: Effec-Transition-Colour-Mask."* In landscape the timeline
header's More is cut to "M", a BETA badge and a theme button appear (desktop header), and the picture is about 100x170 px. The landscape
Export dialog is fine (sticky Export button).

## Findings

Severity as in `m4/editing-polish/harness/BRIEF.md`. "Seen before" names the earlier report id where the problem was already logged.

| id | sev | persona/view | finding | better design | shot |
|---|---|---|---|---|---|
| M5A-1 | P1 | Rina p360 | "Make it shorter" has no door a newcomer finds: the clip strip has no Trim or Length; Length is More > Edit > "⏱ 8 s" > a Timing sheet in frames format; the drag path needs the words "edge" and "trim" and the end handle is off-screen until the small ">\|" icon is tapped | Select = both white handles on screen (auto-fit the clip, as ">\|" does) plus a plain hint "Drag the white bars to make it shorter"; a "Length" item on the clip strip with seconds only (CapCut: select, drag the handles; duration shown on the clip) | r-02-tapclip.png, r-05-length.png, r2-03-trimming.png |
| M5A-2 | P1 | Michal p390 | A look goes on one clip only; no "Apply to all"; the whole video takes Copy, swipe, tap, Paste per clip (14 taps for 4 clips) with no "copied" sign; the whole-video route ("Add adjustment layer") is jargon | "Apply to all clips" button next to the picked look (CapCut Filters has it); "Copied" toast; rename the adjustment layer door "Change the whole video" | mi-04-look-added.png, mi-06-scrolled.png |
| M5A-3 | P1 | Dana p360 landscape (640x360) | Effects panel tabs overlap into "EffecTransitionColour Mask" (tabs 23-38 px wide), timeline More cut to "M", picture ~100x170 px, clip names overlap (BL-6 open) | Landscape phone: picture left, one tool panel right with scrollable tabs >= 44 px, timeline below the picture; or keep the portrait layout rotated | da-02-landscape.png, dl-01-landscape-transition.png |
| M5A-4 | P1 | Rina p360, Michal p390 | Export opens on Resolution and Frame rate; "Where is it going?" is below the fold; a tall 720p project defaults to TikTok 1080x1920 "made larger" (bigger file, no gain) (seen before: sim8 R4) | Destination first ("Send to family / WhatsApp", "Save to gallery", "TikTok"), size and settings under Advanced; default Original when the project is already tall | r-12-export.png, r-13-export-scrolled.png |
| M5A-5 | P1 | Michal p390, Rina | Effects with nothing selected says "Select a clip on the timeline, then pick an effect, a transition into it, or a look" with buttons "Select the clip at the playhead" and "Add adjustment layer" (seen before: sim8 R2) | "Tap a video below to change it" + the clip tiles themselves; a plain "Change the whole video" button; or open straight on the clip under the playhead | mi-02-effects-nosel.png |
| M5A-6 | P2 | Michal p390 | Export promised "Up to about 12.7 MB" and made 20.4 MB (high-detail b-roll) | Estimate from the encoder's bitrate cap and say "about", or cap the bitrate so "up to" holds | mi-15-export.png, mi-19-saved.png |
| M5A-7 | P2 | Rina, Michal | MP4 sound is Opus; the ready screen warns "older apps (e.g. QuickTime) may play it without sound". The family has iPhones (device run 1: check Photos, WhatsApp on iPhone 14) | AAC where the platform encoder offers it (licence check per ADR 0004), else say plainly which apps play the sound; never make a newcomer guess | r-15-export-done.png |
| M5A-8 | P2 | Dana p360 | "Tell me when it's done" (y 507) is covered by the sticky Hide / Export another / Cancel footer (from y 516); only a hairline shows | Put it in the footer or above the progress text; the export sheet must fit 640 px without hidden actions | da-04-exporting.png |
| M5A-9 | P2 | Yoni p390 | Hold-to-reorder collapses clips to identical blank tiles: no thumbnail, no name | Thumbnail per tile (CapCut collapsed reorder shows frames) | yo-09-hold-drag.png |
| M5A-10 | P2 | Yoni p390 | After the third Split: "Cut at 00:06:28. The piece between your two cuts is selected: Delete removes it" with the playhead at 10:14; frames-format timecode, surprise selection | Say nothing for a plain split, or "Split at 0:10" in seconds; select the piece only on S,S as documented | yo-02-splits.png |
| M5A-11 | P2 | Rina p360 | The trim hint covers the bottom of the picture after import and comes back after ">\|"; jargon "edge", "playhead" (seen before: sim8 R11) | Once, in the timeline area, plain words, never over the picture | r-01-imported.png, r2-02-after-endbtn.png |
| M5A-12 | P2 | Michal p390 | Transitions go on one cut at a time; no "Apply to all cuts" | "Apply to all" next to the picked transition (CapCut) | mi-14-dissolve.png |
| M5A-13 | P2 | pixel run p390 | Releasing the transition Duration slider jumps the playhead (f248 -> f278), losing the frame being judged | Keep the playhead where it is after the first pick | px-08-dissolve-picked.png |
| M5A-14 | P2 | Rina p360 | Add music with the Audio sheet open: the new music track is hidden behind the sheet, only a notice over the picture says it worked; mixer reads "A1 · M · S · 0.0 dB" | Close the sheet after a successful add and flash the new track; mixer rows named "Video sound" / "Music" with Mute words | r-10-music.png |
| M5A-15 | P2 | Avi t768 | Effects tab with no effects: "Add effect" stretched to 204x210 px, Copy/Paste to 44x210 px columns, large empty gap above | Normal 44-52 px row under the empty-state text | av-09b.png |
| M5A-16 | P2 | Rina p360 | Transition tab at 360x640 shows 2 tiles fully (Dissolve, Dip to colour); Slide and the rest are below the edge (seen before: sim8 R6, improved for Effects: 6 tiles now) | Tile strip like the Effects tab, or fold the "To the next clip / Start of this clip" toggle | q-02-p360-transition.png |
| M5A-17 | P2 | Rina p360 (newcomer) | Captions model card: "Whisper tiny · Speech to text · tiny · 152 MB · MIT · 99 languages" vs "Whisper base 291 MB", no recommendation | One "Download (152 MB, once)" button with "recommended for phones"; details folded | av-14-captions-run.png |
| M5A-18 | P2 | Michal, Yoni p390 | Timeline swipes fling far (a 2 s swipe moved 3.4 s; aiming at a 12 s cut landed at 29:25); no snap to cuts while flinging | Gentler momentum, settle on the nearest cut when the fling ends near one, haptic tick | mi-12-at-cut.png |
| M5A-19 | P2 | Rina p360 | No visible "Saved" sign in the phone editor (tablet shows a tick) (seen before: sim8 R9) | Small "Saved" tick next to the name on phones too | r-01-imported.png |
| M5A-20 | P2 | Rina, Michal | Effect and look tiles are generic gradients or a stock photo, not her own picture (seen before: sim8 R10) | Thumbnails rendered from the selected clip's frame | q-01-p360-effects.png |
| M5A-21 | P2 | Rina, Michal | Several "Up to about" and destination labels speak resolution ("1080x1920", "made larger from your 720x1280") to people who think "WhatsApp" | Destination names and plain size ("about 9 MB, fine for WhatsApp") | r-13-export-scrolled.png |
| M5A-22 | P2 | Dana p360 | Landscape shows the desktop header (BETA badge, theme toggle, Commands) on a phone | Same compact header in both orientations | da-02-landscape.png |
| M5A-23 | P3 | pixel run | Undo label says "remove Exposure" for the control named Brightness | Same name in undo as on the control | px-02-blur-added.png |
| M5A-24 | P3 | Yoni p390 | A speed-ramped clip has no badge on the timeline (a 2x clip shows "2x") | Small ramp icon on the clip | yo-05-bullet.png |
| M5A-25 | P3 | Avi t768 keyboard | Typing before the search box has focus runs single-key shortcuts silently: T = 2x speed, U = Slide tool | Keep the keys (owner rule); show a short notice "Speed 2x (T) · Undo" and "Tool: Slide (U)" | rep-after-T.png |
| M5A-26 | P3 | Michal p390 | "Tap + to add media" box shows no + | Show a + icon or say "Tap here to add media" | mi-02-effects-nosel.png |
| M5A-27 | P3 | WebGPU run | `engine panic` (wgpu unwrap OperationError) in the console at start with WebGPU on; preview silently on WebGL2 | Catch the adapter/device error in the self-test without a panic message; record which renderer runs in diagnostics | (console) |
| M5A-28 | P3 | Michal p390 | Export preview thumbnail is the playhead frame (here mid-Dissolve), not the video's first frame | First frame, or a frame the person chose | mi-15-export.png |
| M5A-29 | P3 | Rina p360 | Bottom strip scrolls sideways: "Captio" is cut, Split / Canvas / Edit hide past the arrow | Fewer entries on the first row, or a second row; never a cut label | m-p360-00-first.png |

## What worked (keep it)

Every pixel state above; trim by dragging with a live readout and snap to the playhead; pinch zoom; hold-to-reorder with sound following;
the ">|" fit button; the cut icon opening the Transition tab straight on the right cut; music trimmed to the video on import; the speed-ramp
presets and curve; keyframe diamonds; mask dragged on the picture; LUT import and library; captions asking before any network; Share on
the ready screen where the browser can share files; WhatsApp 9.48 MB under 16 MB; state kept through rotation and an emulated background
freeze; the export file matching the preview.

## Proposed ledger rows

- UX-0a (P1): newcomer doors: Length/Trim on the clip strip and handles fitted on select (M5A-1, M5A-11); Effects empty state and
  whole-video wording (M5A-5); Export destination first (M5A-4, M5A-21). Wave 3/4, one lane.
- UX-0b (P1/P2): "Apply to all" for looks and transitions, "Copied" toast (M5A-2, M5A-12).
- BL-6 (open): add M5A-3 and M5A-22 as its acceptance shots.
- EX-x (P2): export size estimate (M5A-6), Opus vs AAC for iPhones (M5A-7, device run 1), "Tell me when it's done" placement (M5A-8).
- Small P2/P3 batch for a polish lane: M5A-9, 10, 13-20, 23-29.
