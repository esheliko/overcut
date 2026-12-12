# Clip speed (M2-008, M2-026, T2-04)

A clip plays its source at a constant speed from 0.25x to 4x, backwards, or held on one picture (freeze frame), and can be looped. Preview,
timeline length and export all follow, and the sound keeps its pitch.

## Behaviour
- The user selects a clip and picks a preset (0.5, 1, 1.5, 2) or types a value (0.25 to 4). The inspector's Speed section says "Keep pitch".
- The clip keeps its **start** and its **source window**. Its timeline length becomes `source length / speed`: 2x halves it, 0.5x doubles it.
- **Default: no overlap.** Slowing a clip so that it would run into the next clip on its track is refused whole (`Overlap`), and the UI says
  so. With **ripple** (the user's choice) the clips that start at or after the old end shift by the change.
- **Linked** (H-03): the editor sends ONE `set_clip_speed` with `links: true`. Its linked partners on unlocked tracks (video + its audio) get the
  same speed, and the ripple moves the clips after each of them by the clip's length change, every moved clip taking its linked partners along
  (as a linked `ripple_trim`, `timeline-ops.md`). So speeding up a soundless clip moves the next picture AND its sound; an unlinked clip on
  another track (music) stays where it is. Before H-03 the editor sent one op per partner, each rippling only its own track: a soundless
  clip's change moved the next picture without its sound.
- Speed is not animated (no keyframes) and is the same for the whole clip. To change speed mid-clip, split first.

## Data model
`Clip.speed` already exists (`Rational`, positive, 1/1 by default, schema v4): source length = `duration * speed`. No schema bump.

New ops (wire: `packages/engine-client/schema/edit-contract.json`):
- `set_clip_speed { clip, speed, ripple?, links? }`: compound; expands to one `set_clip` per member (plus `set_clip` shifts when `ripple`).
  Atomic, one undo step. `links` absent = false = the old behaviour (the clip alone, its own track ripples), so older journals replay unchanged.
- `set_clip` gains optional `speed` (absent = unchanged). The inverse of `set_clip_speed` uses it, so undo restores speed and geometry exactly.

Errors: `BadSpeed` (outside `1/4..=4`, zero, negative), `Overlap`, `EmptyClip` (nothing left), `BeyondMedia` (cannot happen when slowing:
the window only shrinks), `TrackLocked`.

## Exact integer maths
- A clip must read a whole number of source ticks (`duration * num` divisible by `den`; the speed is reduced `num/den`). So the new length
  is a multiple of `den`: `steps = floor(source_len / num)`, `new_len = steps * den`, reading `steps * num <= source_len` source ticks.
  At most `num - 1` source ticks (under a microsecond for the speeds the UI offers) are dropped at the clip's end. Nothing else is rounded.
- Source time at timeline time `t` = `source_in + floor((t - start) * num / den)` (`evaluate`, unchanged): monotonic, integer.
- Frames shown while slowed repeat source frames (no blending in M2); sped-up playback skips source frames.

## Playback and export (M2-026)
- `evaluate` already reports `speed` on each audio segment and the source time of each video layer; the decode scheduler asks the source
  for those times, never for `t - start + source_in`.
- Audio is time-stretched (pitch preserved) by a WSOLA time-scale modifier written in `crates/audio/src/stretch.rs` (own code, no
  third-party DSP, so no licence to check against ADR 0004). A clip's whole source window is stretched once to its timeline length
  (`ClipStretchCache` in `engine-client`, a few clips kept, clips over 5 minutes fall back to plain resampling and shift pitch) and the
  mixers read it like speed-1 audio: `evaluate` gives each audio segment `clip_source_in`, `clip_source_len` and `clip_offset` for this.
  Preview and export call the same function, so what you hear is what you export.
- The stretcher runs in the wasm module on every host, the desktop webview included (as the compositor already does): PCM never crosses
  IPC, so there is no Tauri command for it.
- Algorithm: 25 ms Hann frames; slower than 1x the frames are placed 12.5 ms apart in the output, faster they are read 12.5 ms apart (so
  the windows tile the input and a click never lands on a window edge); each frame slides up to +-10 ms to the position that best matches
  the natural continuation of the previous one (coarse then fine search), overlapping windows are summed and divided by their sum.
- Export uses the same evaluation per frame and the same stretcher, so the exported length equals the sequence length and A/V stay in sync.
- Tests: stretcher output length and pitch (unit); 0.5x and 2x sync on `crates/media/tests/fixtures/flash_click.mp4`; export a 2x clip and
  check duration and sync with ffprobe.

## UI
- Inspector "Speed" section (`apps/web/src/inspector/`): four preset buttons + a number field + "Keep pitch" note, 44 px targets, in the
  phone sheet like the other sections. A refusal shows the engine's reason in plain words.
- Timeline: a speed badge ("2x") on clips whose speed is not 1 (`apps/web/src/timeline/`, lane C).

## Edge cases
- Image clips have no source length; speed is hidden for them. Audio-only and video clips both take speed.
- Speed on a clip with transform keyframes: key times are clip-relative timeline times, so they keep their timeline position; keys past the
  new end are simply unused.
- Old files: every clip already carries `speed: 1/1`; nothing to migrate.

## Test plan
Engine: exact length and source window at several speeds, ripple on/off, overlap refusal, bad speeds, undo restores byte for byte,
H-03 `a_linked_speed_ripple_moves_later_pictures_with_their_sound` and the linked property test (`a_linked_edit_keeps_every_linked_pair_in_sync`),
proptest (read never exceeds the old window, source mapping monotonic, undo exact), the op in the S7 generator and the wire contract,
`npm run test:e2`. Playback/export and UI tests as listed above; smoke step for the inspector section; smoke `ripple-linked.spec.ts` (a
soundless clip's speed change with "move later clips" keeps the next picture and its sound together, desktop and phone).

## Freeze frame, reverse, loop (M2.1 T2-04)
### Behaviour
- **Freeze frame**: the Speed tab's "Freeze frame" holds the picture under the playhead for "Freeze holds" seconds (2 s by default, 0.1 to 60). The
  clip and its linked sound are cut at the playhead and a **hold clip** goes in there; everything after it on those tracks (the clip's second
  half, later clips and their linked sound) moves later by the hold, so sound after the hold stays in sync. **The hold is silent** (sound is
  silent or muted under a freeze, by rule: a held picture has no sound of its own; the cut sound simply has a gap). At the clip's start nothing is
  cut. A hold is an ordinary clip: trim, move, delete and undo it like any other; trimming it never changes the held picture.
- **Reverse**: "Play backwards" (a toggle, `aria-pressed`) flips the clip **and its linked sound**. Place, length, speed and the source range
  read stay the same. **A reversed clip is silent** (decision: reversed speech and music are rarely wanted and a reversed WSOLA stream is a new
  audio path; reversing back restores the sound). The tab says so.
- **Loop**: "Loop" with "Loop plays" = N (1.1 to 20, decimals allowed) repeats the clip's source range so it plays N times: copies of the clip and of
  its linked sound go right after it, each copy pair with its own link, later clips moving later with their sound. A fractional N cuts the last
  copy (to a tick its speed reads exactly). Picture and sound must start and end together (else "cannot be changed that way").
- **Layout** (FP-3): presets, then ONE row of "Freeze frame", "Play backwards" and "Loop" (on screen as the tab opens, the phone's half-height
  Edit sheet included), then the speed field, "move later clips", the pitch note, "Freeze holds" (s) and "Loop plays" (x).
- **The playhead is a frame number** (the store's `playhead`); the tab converts it to ticks (`frameTicks`, floor like the preview) before
  `freezeOps` (FP-1: the frame number was read as ticks, so the cut landed a few ticks after the clip start: a sliver clip reading 0:00-0:00,
  the hold at the start and the whole clip after it). No clip shorter than a frame is left by a freeze.
- Each action is one undo step. All controls are native buttons and number fields (keyboard), 44 px targets (touch), in the phone sheet.
- On a hold, the Speed tab shows only "This is a freeze frame" and Loop (speed presets and reverse do not apply).

### Data model (schema 7, `ABI_VERSION` unchanged: the ops and fields are additive)
- **Freeze = `speed: 0/1`** (`Clip::is_freeze`): source time is `source_in` for the whole clip; reads no source range; video tracks only,
  never reversed, no speed change (`BadSpeed`). `source_in` must be inside the media. Because every geometry op adds `delta * speed` to
  `source_in`, trims and splits of a hold keep its picture with no special case.
- **`Clip.reverse: bool`** (absent = false). A reversed clip stores its window **mirrored**: it reads source `[-(source_in + len), -source_in)`
  with `len = duration * speed`, so `source_in` is negative. Every trim, split, roll, slide and ripple keeps the forward linear rule
  (`source_in += delta * speed`) and still cuts what the viewer sees at that edge; `Clip::source_window` gives the real range
  (`check_clip` checks it against the media). Slip on a reversed clip moves the real window the other way (follow-up for the timeline UI).
- Time map (`Clip::source_at`, used by `evaluate`): forward `source_in + floor(d * speed)`; reversed `-(source_in + floor(d * speed)) - 1` (the
  first tick shows the last source tick of the window); frozen `source_in`. Exact integer maths.
- `evaluate` drops audio of reversed and frozen clips; video layers carry `reverse` / `freeze` hints for the decode scheduler.
- New op `set_clip_reverse { clip, reverse, links? }` (Delete + InsertClip per member that changes, re-checked; inverse = the old clips).
  Freeze and loop need no new op: the editor sends a `batch` of `split` + `insert_edit` (`freezeOps`, `loopOps` in
  `apps/web/src/inspector/speedModel.ts`), which are already exact, link-aware and undoable.
- Migration 6 -> 7 only bumps the version (older apps must not open a file whose clips play backwards or hold a frame).

### Playback and export
- **Reverse playback** (`packages/engine-client/src/decode/reverse.ts`, `ReverseReader`): frames wanted in descending order are decoded
  forwards in chunks (8..60 frames, two chunks within half the preview prefetch budget: 16 at 1080p with the default 192 MB), kept in a reverse
  cache and handed out backwards; at half a chunk the chunk below starts decoding. Used for a reversed clip under forward play and for a forward
  clip under reverse transport (J); it reads the proxy when the ladder picked one (ADR 0016, GOP 30 run-ups). A **freeze** holds one decoded
  picture (`chunk = 1`, one seek, no prefetch). The player's forward feed for that clip is dropped meanwhile.
- **Export** reads the same `evaluate` source times; a reversed clip's frames come through the export's random-access path (correct, slower
  than the sequential stream: follow-up), a hold re-uses its one decoded picture.
- Measured (container, 4 shared vCPU, software decode, headless Chromium): 1080p30 GOP 60 + B-frames reversed: **9.4-10.4 fps of exact
  pictures** (playback drops to that; every shown frame is the right one), reverse cache peak **16 frames, 49.8 MB**; 720p GOP 150
  (`longgop.mp4`): 11-15 fps, peak 36 frames (49.8 MB). Before: the forward feed restarted at the keyframe on every frame and most frames drew
  no picture. GOP-long chunks (32 at 1080p) doubled memory with no gain, so chunks stay budget-sized.

### Edge cases
- Freeze at the clip's first tick: no cut. Off the clip: refused with a message. On a hold: not offered. Locked tracks are refused by the ops.
- Freeze on a 3/2x clip: the cut moves back to the nearest tick the speed reads exactly (under a microsecond), the hold shows that frame.
- Keyframed transforms are copied to a hold as they are (clip-relative keys replay over the hold).
- Reverse twice = the original clip byte for byte. Image clips: no Speed tab.
- Linked sound that does not span the playhead is not cut; insert refuses a clip running over the cut on another track (`Overlap`, message).

### Test plan
Rust (`crates/timeline/src/tests/speed.rs`): reversed time map and reverse-twice identity, trims/splits of a reversed clip cut what is seen,
linked reverse silences the sound, freeze batch holds the picture and keeps the sound in sync with exact undo, freeze-frame refusals, loop
copies; property test (map inside the window, monotonic in its direction, any split changes no picture). The S7/E2 generator has `Reverse` and
`Freeze` steps (`npm run test:e2`), the wire contract has `set_clip_reverse`. Model: v7 fixture with a hold and a reversed clip, migration.
TS (`tests/unit/speed-freeze-reverse.test.ts`): `sourceAt`, `freezeOps`, `loopOps`, `reverseOps`, the reverse reader (seeks per chunk,
decoded frames, bounded cache, freeze decodes once, no leaks). Smoke: `speed.spec.ts` (reverse, freeze, loop from the tab, desktop mouse and
phone touch, 44 px, three undos restore the project; reverse playback through the reader, fps and memory logged, no speed assertion),
`export-parity.spec.ts` (a reversed clip with a 5-frame freeze and a forward overlay: export frames = preview frames, exact length).

FP-1: engine property `a_freeze_anywhere_holds_the_frame_at_the_playhead_and_leaves_no_empty_clip`; TS `freezeAtFrame` (frame 174 at 30 fps = 5.8 s);
smoke `speed.spec.ts` "freeze frame with the playhead mid-clip" (desktop and phone; also checks the action row is on screen without scrolling, FP-3).
## Overlays follow the speed (M5 lane L, M12)
A speed change leaves a picture overlay or a title above the clip where it was, so it covers the wrong moment. After a NEW speed change (not Undo / Redo) that changes the clip's length, overlays and titles on other video / text tracks that sit wholly inside the clip's old span and did not move are offered the same scaling: "Follow the speed" (`tl-speed-follow-go`) scales their start (from the clip's start) and length by new length / old length, on whole frames, as one undo step ("overlays follow the speed"). The linked sound, music tracks, locked tracks and clips outside the span are never touched. Code: `timeline/speedFollow.ts` (pure plan), the offer in `Timeline.tsx`. Tests: `editing-polish-r1.test.ts`, smoke `speed-follow.spec.ts`. A video overlay lengthened past its source is refused by the engine; the notice then says the edit failed and nothing changes.
