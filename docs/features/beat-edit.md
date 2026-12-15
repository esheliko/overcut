# Feature: Cut to the beat (AI-12 beat-synced edit; M5 lane AQ round 3)

The clips laid one after another on the song's beats, each shot a whole number of beats long, as one undo step. Builds on Cut to beat
([markers.md](markers.md) "Beat markers", M3 T3-03: `cutToBeatPlan`), which needed the beats detected first and a step picked by hand; this picks
the song, the clips and the step itself, and shows what it will do before doing it. Planner: `apps/web/src/timeline/beatEdit.ts`; sheet:
`BeatEditDialog.tsx`; strings `smart.beat.*` in `i18n/{en,he}/smartcut.json`.

## Behaviour
- **Where**: the clip's menu ("Cut to the beat"), the phone strip's **More** ("Cut to beat": a selected clip, More, Cut to beat = 3 taps) and the
  command palette ("beat", "music", "sync", "montage", ...). Offered when the project has a song (a sound linked to no picture) and two or more
  pictures to cut. No shortcut.
- **What it uses**: the selected song, else the longest song; two or more selected pictures, else every clip on the main picture track (titles and
  adjustment layers are left out). The sheet says which ("All 5 clips on the main track and the song "song.mp3""). Refused with a plain note: no
  song ("Add a song first"), fewer than two pictures, a picture on a locked track.
- **Count first, nothing changed until the person says so**: the sheet listens for the beat (the beat Worker, ~0.1 s for 30 s of song; skipped when
  the song already has 8+ beat markers), then shows "5 cuts on the beat, about 2 s per shot", a **How fast to cut** choice (Faster cuts / Normal /
  Slower cuts) that updates the count live, and **Cut 5 clips to the beat** / Cancel. While it shows, the new shot starts are marked on the song in
  the timeline (thin lines, `smartMarksStore.ts`). When the song is too short for every clip, a note says how many stay where they are.
- **The step**: the musical step (1, 2, 4, 8 or 16 beats) that first makes a shot at least 1.5 s at the song's tempo (median beat gap): 120 BPM is
  4 beats = 2 s, 90 BPM 4 = 2.7 s, 60 BPM 2 = 2 s, 180 BPM 8 = 2.7 s. Faster halves it, slower doubles it.
- **The edit** (one `batch`, ADR 0006): the song's beat markers (when they came from a fresh detection), then `cutToBeatPlan` with that step:
  the pictures back to back in time order from the beat nearest the first one, each `step` beats long (shorter when its media runs out, ending on
  the last beat it reaches), their linked sounds following; the song, titles and other tracks stay. Every cut is on the frame grid (ADR 0010). The
  first shot keeps its old start (runs to its beat) when it started before the first beat, so the edit does not open on black. One undo takes back
  the clips and the markers together.

## Data model
None new: `add_marker` + `set_clip` ops in one batch. No schema bump.

## Edge cases
- Song shorter than the clips: the rest stay where they were (the note names how many); clips too short for one step end on the last beat they
  reach. A clip after the montage on the main track that would be overlapped refuses the whole batch (the engine's Overlap), like Cut to beat.
- No steady beat in the song: "No steady beat in this song", Close only. Song file not on the device: the offline note.
- Speed-changed clips keep whole source ticks (`cutToBeatPlan`'s rounding); the first-shot lead-in is skipped for them.

## Test plan
- `tests/unit/beat-edit.test.ts`: target rules (song pick, selected vs all main-track clips, no song, locked); the step per tempo and pace; the plan:
  one batch, markers first, every later shot starts and ends on a beat, ~2 s shots at 120 BPM, linked sound follows, song untouched, marked beats
  reused without new markers.
- `tests/smoke/beat-edit.spec.ts` (desktop palette, phone More): 3 clips + `tests/fixtures/beat120.mp3`: "3 cuts on the beat, about 2 s per shot",
  faster = 2 beats, nothing changed before Apply, cuts on beat markers after, one undo restores clips and markers.
- Built-app journey at 1280x800 and 360x640 (5 clips + a 30 s 120 BPM song): 5 cuts, 2 s / 1 s / 4 s per shot for normal / faster / slower, all
  later cuts on beats, one undo, no overflow, no errors.
