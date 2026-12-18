# Feature: Split into scenes and Remove silent parts (AI-11, AI-07 silence only; M5 lane AQ)

Pulled into M5 from M6 (owner OK 2026-12-15 02:20 IST: "progress beyond the family release"). Only the two tools that need **no model**: scene
detection with auto-split (AI-11; highlight detection stays M6) and silence removal (AI-07; filler words, retakes and transcript editing stay M6).
Both run on the device, offline, in a Worker; nothing is uploaded.

## Behaviour
- **Where**: the clip's menu (right click on the desktop: "Split into scenes", "Remove silent parts"), the phone strip's **More**
  ("Split scenes", "Remove silence": selected clip, More, the tool = 3 taps), and the command palette ("scenes", "silence", "quiet", "pauses", "shots", ...). Scenes is offered when the selection is one
  video clip (with its own sound or not); Silence when it is one clip with sound (a sound, or a picture whose linked sound is used). From the palette
  with nothing fitting selected, a note says what to select. On a locked track: the usual "locked" note.
- **Nothing changes until the person says so.** A sheet opens (bottom sheet on a phone, a card at the bottom right on a desktop) and shows progress
  ("Looking at the video... 40%"), then the result: "Found 6 scenes" with **Split into 6 scenes** / Cancel, or "3 quiet parts, 5.7 s in all" with
  a **How quiet counts as silent** slider (ends: "Only near silence" / "Also soft sounds"), the choice **Cut them out and close the gaps** (default)
  or **Only cut around them (keep them, selected)**, and **Remove 3 quiet parts** / Cancel. The count and the time update live as the slider moves
  (no second analysis). Cancel, Esc, the X or a tap outside stops the analysis and changes nothing.
- **What was found is shown before Apply** (round 2): light marks on the clip in the timeline (and its linked partner): a scene change is a thin
  accent line with a dark edge and a small notch on top; a quiet part is a dark wash with light diagonal hatching between two light edges. The
  sheet shows the same marks on a small bar of the clip in place of its hint (on a phone the sheet covers the timeline). The marks follow the
  slider live and go away when the sheet closes (Apply, Cancel, Esc). They are drawn by the canvas from `smartMarksStore.ts` (`Overlay.smart`);
  nothing is stored.
- **One undo step** each (one `batch` op, ADR 0006); the history names it "Split into scenes" / "Remove silent parts". All times are ticks on the
  sequence's frame grid (ADR 0010): every cut lands on a frame.
- **Split into scenes**: the picture and its linked sound are split at each scene change; the pieces stay linked pairwise. Nothing else moves.
- **Remove silent parts, cut out**: like Extract (Shift+Delete on an In/Out range) for every quiet part at once: each quiet range is taken out of
  every unlocked track and everything after it moves earlier, so overlays, titles and the picture's own sound stay in sync. Music (a sound linked
  to no picture) is left whole and in place, as Extract leaves it. **Split only**: the clip and its linked partner are split around each quiet part
  and the quiet pieces are selected, so Delete or Ripple delete removes them, or the person checks them first.

## Detection
- **Scenes** (`packages/engine-client/src/scenes.ts`): one picture per timeline frame inside the clip is decoded (the production decoder, streaming
  forward) and made 32x18: an 8-bit 4:2:0 picture (I420 / NV12, what decoders give) is copied out with `VideoFrame.copyTo` and sampled
  straight from its planes (`yuvToTiny`: 3x3 samples per tiny pixel, BT.601 to RGB); any other picture is drawn through a 2D canvas (the
  round 1 path, which spent ~90 % of the time drawing and reading back); each gets a 16x9 luma grid and a luma/chroma histogram. Frame distance = half histogram earth mover's distance
  (a fade or a light change slides every pixel a little and reads small) + half grid difference. A **hard cut** is a peak over 0.3 that is
  2.6x the mean of its +-0.5 s neighbours (a pan or a shaky hand changes every frame a little and never peaks) and whose next frames still differ
  from the previous ones (a camera flash or a one-frame glitch does not count). A **dissolve** is a large change across +-0.4 s whose middle frame
  is the blend of its ends (a pan is not a blend). A **fade through black** (or white) is a run of 3+ flat dark frames, at most 4 s, with light
  on both sides: the cut goes in the middle of the run (a fade in at the start or out at the end is no cut; a night scene is too long and not
  flat). Scenes shorter than 0.6 s keep the stronger cut.
- **Silence** (`packages/engine-client/src/silence.ts`): the clip is mixed alone to 11 025 Hz mono by the export mixer (speed, trims and volume as it
  plays: the beat Worker's `mixClipMono`), and its RMS level is taken every 20 ms (dBFS). A quiet part is a stretch below the threshold for at
  least 0.7 s (blips under 60 ms, a click or a breath, do not break it); 0.15 s of it is kept next to sound on each side so words are not
  clipped; at the clip's start or end it runs to the edge (a sliver under 0.2 s left at an edge goes too). The default threshold is a little above
  the clip's background noise (its quiet tenth + 6..14 dB, -55..-24 dB): about -40 dB for a phone video in a room. The slider runs -60..-20 dB.
- **Worker** (`analysis-worker.ts`, spawned per job by `openAnalysis()`): decoding, drawing, mixing and detection all run there; the UI thread
  only plans the edit (microseconds) and recounts quiet parts when the slider moves (a loop over at most 60 000 values). The desktop webview runs the
  same Worker (like beat detection).

## Data model
None new: the result is `split` / `delete` / `move` ops in one `batch`. No schema bump, no ABI change. Nothing is stored about the analysis.

## Edge cases
- Refused with a plain note: a photo, a title, an adjustment layer or a nested clip (no scenes); a frozen, reversed or speed-ramped clip (scenes);
  a clip longer than 20 minutes (split it first); a file that is not on this device (offline). No scene found: "this clip looks like one shot",
  Close only. No quiet part at the setting: the button goes away and the note says so. The whole clip quiet: refused with "move the slider left".
- The clip edited while the sheet is open: the plan is made against the timeline as it is when the person presses the button; cuts outside the
  clip by then are skipped.
- A cut less than one frame from the clip's edge is skipped (no one-frame pieces).

## Cost (container, 4 vCPU, software decode, headless Chromium)
- 22 s 720p30 test video: 660 pictures analysed in ~1.6 s (round 1: ~4 s); its sound in ~0.3 s. The UI thread stays free (progress updates
  every 150 ms). 20 min 720p30 clip on the built app: scenes in 39 s (round 1: 172 s; 36 000 pictures, ~940/s: decoding 27 s, sampling 11 s),
  silence in 31 s; while it ran the UI thread's worst frame gap was 17 ms and there were no long tasks. Progress shows throughout and Cancel stops it at once. A phone decodes in hardware,
  so expect a similar order (not yet measured on the S24).
- Known limit: a change of colour only (the same picture tinted) is not a new scene (on a test clip tinted every 30 s, about half the tints still
  count, a little more with the plane sampler than with the canvas); a cut between two shots of the same place in the same light
  may be missed (the threshold favours no false cuts).
- Memory: ~0.3 KB of features per analysed picture (36 000 pictures = ~12 MB in the Worker, freed when it ends); the level envelope is 4 bytes per
  20 ms (240 KB for 20 minutes).

## Test plan
- `tests/unit/scenes-silence.test.ts`: detectors on synthetic pictures (hard cuts on the exact frame; a pan, a shaky hand and a dark noisy scene
  give none; a camera flash gives none; a fade through black cuts in the black and a fade in at the start does not; a dissolve cuts near its middle;
  close cuts keep the stronger) and synthetic sound (levels, quiet parts with padding, a click inside a pause, a quieter setting finds less); the
  edits on a project with a linked pair, an overlay, a later clip and music (one batch, pairs stay linked, gaps close with no overlap on the way,
  music untouched, split-only returns the quiet pieces; targets).
- `tests/smoke/scenes-silence.spec.ts` (desktop and phone): `tests/fixtures/scenes-talk.mp4` (hard cuts at 3 s and 6 s, quiet at 2.5-4.5 s and the
  end): 3 scenes from the clip menu / More, one undo; 2 quiet parts from the palette / More, cut out with picture and sound in sync, one undo.
- Journey on the built app at 360x640 and 1280x800 (shots in the PR): a 22 s family-style clip (cuts, pan, fade, dark scene, dissolve) gives its
  6 scenes; its talk with pauses gives 3 quiet parts. Round 2: the same counts through the plane sampler on every fixture (longgop,
  phone-portrait60, uhd4k, hdv-anamorphic: one scene; vfr-step's number stripes: the same 6 changes as the ffmpeg reference); the marks show before
  Apply and clear after; at 360x640 Cancel at 18 % (scenes) and 5 % (silence) leaves the project and the undo history untouched.
- `yuvToTiny` unit test: grey stays grey, I420 and NV12 give the same picture, a red half lands on the left.
