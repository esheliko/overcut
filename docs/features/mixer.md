# Mixer: per-track level, Mute, Solo, track meters (M3 wave 3, T1-07 remainder, AU-02)

Balance voice, music and effects in one place, the way CapCut-level editors do, and export exactly what you hear.

## Behaviour
- **Where**: the **Audio** tool (live since M3), under its two actions **Add music** (audio files, onto the timeline) and **Voice-over** (full UX pass, 2026-12-11), as "Track levels". Desktop and tablet: the rail's Audio button docks the mixer in the tool panel; it is also in the
  timeline's **More** menu ("Open the mixer", Tracks section) and the command palette (`view.mixer`, no default key). Phone: **Audio** in the
  tool strip (nothing selected: Media, Text, Audio, ...) opens it in the sheet at the peek; tapping it again closes it. Opening it from the
  palette or the menu moves focus to the first strip.
- **One strip per audio track**, in timeline order (A1 first): the name, **M** (Mute) and **S** (Solo) (the same `muted` / `solo` as the track
  header, so the two always agree), a **dB field** and the **fader** with the track's **meter** under it. A strip whose track is not heard
  (muted, hidden, or silenced by another track's solo) is dimmed.
- **Fader**: -inf (bottom, written as -60 dB) to +12 dB, default 0 dB ("as recorded"). Arrows move 0.5 dB; a pointer or touch drag clicks into
  0 dB within 0.75 dB; double-click (fader or field) puts it back to 0 dB. The dB field takes "-12", "−6,5 dB", "+3", "-inf"; a value past the
  ends is clamped and a note says the range. One drag, one keyboard press-and-hold or one typing session is **one undo step** ("A2 level").
  Touch follows the Details rule (D-05): a vertical swipe over the mixer scrolls the sheet, only a sideways drag moves a fader.
- **Track meters**: the post-fader peak of what that track adds to the mix (before the limiter), -60..0 dBFS with the master meter's colours,
  hold (1.5 s) and fall (24 dB/s). They follow what is heard (the output clock), not what is mixed ahead.
- **Master strip**: the stereo master meter (the same reading as the preview's meter row: after the limiter) and the **limiter** (-1 dBTP,
  `loudness.md`) with how much it is turning the mix down right now ("−2.4 dB", or "idle").
- Locked tracks and read-only projects: faders and fields are disabled (Mute / Solo stay, like the header switches, except read-only).

## Data model
`Track.gain_db: f32` (dB, `MIN_TRACK_GAIN_DB = -60` .. `MAX_TRACK_GAIN_DB = 12`; 0 is not written). Schema **10 -> 11** (`v10_to_v11`, only the
version changes: older files open at 0 dB everywhere; older apps must not open a file whose levels they would drop). ABI **7 -> 8** (an older
engine would silently ignore the new op field). `Project::validate` and the op refuse a gain that is not finite or out of range (`BadTrack`).

Op: `set_track_props { track, gain_db }` (the existing track patch gains one field). Inverse: the old gain. A fader drag sends many under one
`History` key. Valid on any track kind (only audio tracks are heard).

## Engine and parity
`evaluate` multiplies `track_gain_linear(gain_db)` (`10^(dB/20)`, 0 at -60) into every `AudioSegment.gain` of the track; at -inf the track yields
no segment (nothing is decoded). So the level lives in the one definition of a sample's gain, `AudioSegment::gain_at` / `segmentGain`, and
**preview and export cannot disagree**: both mixers already call it (`clip-audio.md`). The TypeScript twin `trackGainLinear`
(`packages/engine-client/src/audio-gain.ts`) is only for readouts. No new wasm binding or Tauri command: the op and the evaluated description are
JSON the existing bindings carry.

Track meters (preview only): `mixSegment` / `mixStretched` (`preview/audioMix.ts`) take an optional per-track array and record, per 10 ms block
(480 samples), the larger absolute sample the segment added. The player passes them with each chunk (`AudioOut.schedule(..., tracks)`, through
the worker message) to `PreviewMaster`, which hands them to `TrackMeterTap` (`apps/web/src/audio/trackMeters.ts`) with the chunk's clock time
and the limiter's gain reduction (`Limiter.takeReduction`). The mixer's single animation-frame loop reads it; the master strip shows
`MeterTap.lastRead` (the preview meter's reading, so the master samples are not consumed twice). Unread chunks are capped at 16 (3.2 s).
The ballistics are shared (`PeakBallistics` in `meterTap.ts`).

## Edge cases
- +12 dB on a loud track: the limiter catches it in preview and export alike (the strip's reduction readout shows it).
- A track at -inf yields no segment: its meter stays down; Mute and -inf are independent (unmuting does not bring back a -inf fader).
- An edit while playing (PV-06) replaces sound from a chunk boundary: the track tap drops the chunks that were not heard.
- No audio tracks: the mixer says so and still shows the master strip.

## Test plan
- Rust: `crates/timeline/src/tests/mixer.rs` (op and inverse, both ends, refusals incl. NaN/inf, a bad gain refuses the whole patch, one undo
  step per drag, journal replay, wire format), `evaluate.rs` `the_track_gain_scales_every_segment_and_minus_inf_leaves_none`, model fixtures
  `project.v11.json` and `a_v10_file_opens_at_0_db_and_the_v11_one_keeps_its_mixer_gain`, the property test now draws gains (some out of range),
  the patch contract has a gain case.
- TypeScript: `tests/unit/mixer.test.ts` (twin values, strips, dB parse / format / clamp / snap, **preview and export identical samples at
  -12 dB and exactly 12 dB under 0 dB**, the per-track peaks, `TrackMeterTap` timing, hold / fall, cut, limiter reduction), `tool-strip.test.ts`.
- Smoke: `tests/smoke/mixer.spec.ts` (desktop and phone: open from the rail / strip, 44 px targets, no overflow, mute A1, lower A2 by 12 dB in
  the dB field, keyboard fader steps, export and decode: -12 +-1 dB; track meters move while playing, A1 at -inf stays down, cost per frame;
  desktop: the More menu and the palette open it).

## Cost (measured 2026-12-04 in the container, node 22 / headless Chromium, 4-core Xeon)
- **Mixer open during playback** (`tests/smoke/mixer.spec.ts`, 3 runs each): the mixer's meter read + paint is **65-230 us per animation frame**
  (desktop 104-227, phone 65-119; `data-cost-us`), next to the preview meter's own. Frame interval while playing with it open: mean 16.7-18.9 ms,
  p95 16.7 ms (one phone run 33.3 ms; the headless container, not a device). The loop stops when nothing plays.
- **Audio CPU**: the per-block peak in the mix loop costs about 0.03 ms per track per 0.2 s chunk (0.073 -> 0.104 ms for a stereo 9600-sample
  segment, node micro-benchmark), i.e. about 0.015 % of one core per track. Per chunk, one 20-float array per track crosses to the main thread.
- **Engine**: one multiply per segment in `evaluate`; export is unchanged (the gain is in the segment). Memory: at most 16 unread chunks of
  per-track peaks (a few KB).

## Duck under voice (M3 wave 4, T2-02, closes B-05)
Music sits under the voice without keyframes: mark the music track once, and wherever someone talks it goes down and comes back after.
- **Where**: each mixer strip, under the fader: **Duck under voice** (a 44 px switch). On, the track is **music** and a depth picker shows next to it:
  −6, **−12 (default)**, −18, −24 dB (a depth set elsewhere, e.g. in a file, is listed too). One press or one pick is one undo step. Locked tracks
  and read-only projects: disabled.
- **What counts as voice**: every audible clip on any other audio track that is heard (not muted, not hidden, not silenced by a solo, not at −inf, clip
  volume above 0, not reversed or frozen) and is not itself music. There is no speech detection: a sound-effects track counts as voice too; mark it
  as music (or mute it) if it should not duck the music. Two music tracks never duck each other.
- **Shape**: fully down while the voice plays; it starts falling **0.15 s** before the voice starts (attack) and rises back over **0.4 s** after it stops
  (release); the ramps are straight lines in dB. Voices closer together than attack + release keep the music partly down in between (the larger of
  the two ramps). Attack and release are in the file (ticks, 0-5 s each) but not in the UI yet.
- The duck multiplies the track's own fader and the clip's volume and fades; the meters show the ducked level; the limiter and Normalize loudness
  come after it (`loudness.md`).

### Data model
`Track.duck: Option<TrackDuck { amount_db: f32 (−40..0, default −12), attack: Time (default 0.15 s), release: Time (default 0.4 s) }>`, only on audio
tracks, not written when off. Schema **11 -> 12** (with `ClipAudio.denoise`, `clip-audio.md`), ABI **8 -> 9**. Op: `set_track_props { duck }`
(a value sets, `null` clears, absent leaves it; inverse: the old setting; `BadTrack` out of range or on a non-audio track).

### Engine and parity
`evaluate` puts on each segment of a music track `duck` (the linear gain at full depth, `10^(amount/20)`), `duck_attack` and `duck_release` (samples),
and, only when the window holds such a segment, fills `FrameDescription.duck` with the **voice spans** near the window (window-relative samples,
sorted, merged where they overlap or touch; as far out as the longest attack / release reaches). `duck_depth(spans, attack, release, o)` is the
envelope; `AudioSegment::gain_ducked(i, spans)` = `gain_at(i) * duck^depth` is the one definition of a music sample's level. The TypeScript twins
are `duckDepth` and `segmentGain(seg, i, spans)` (`packages/engine-client/src/audio-gain.ts`); both mixers pass the description's spans
(`AudioMixer`, `mixSegment` / `mixStretched`), so **preview and export duck identically**. The envelope depends only on absolute sample positions:
cutting the audio into windows differently gives the same values. No new binding: the op and the description are JSON the bindings already carry.

### Test plan
- Rust: `evaluate.rs` `music_ducks_by_the_set_amount_under_the_voice_with_linear_db_ramps` (fixture timings: voice 1-2 s and 3-3.5 s, music 0-5 s:
  0 dB before 0.85 s, −6 dB halfway down the attack, −12 under the voice, −6 halfway up the release, 0 in the gap),
  `the_duck_is_the_same_however_the_audio_is_cut_into_windows`, `only_heard_voice_ducks_and_a_plain_project_writes_no_spans`,
  `overlapping_voices_merge_and_a_deeper_duck_goes_deeper`; `tests/mixer.rs` (op, inverse, wire `null`, refusals); the property test marks and
  unmarks music; the patch contract has a duck case; model fixture `project.v12.json` and the v11 -> v12 test.
- TypeScript: `tests/unit/ducking.test.ts` (the twin gives the engine's values at the same points, preview and export identical samples, the duck
  section of a mixed fixture is −12 ± 0.05 dB, strip model and op).
- Smoke: `tests/smoke/audio-clean.spec.ts` (desktop and phone: the switch and depth picker are 44 px, the default lands in the project, **the exported
  music under a voice measures −11.99 dB against the same export with ducking off**, −18 and off; screenshots at 1280x800 and 360x640).

### Cost (measured 2026-12-05 in the container, node 22, 4-core Xeon, while a smoke run shared the machine)
- Ducking: per 0.2 s chunk of a music segment inside a ramp or the voice, the gain costs ~0.5 ms instead of ~0.01 ms (node micro-benchmark, two
  spans, every sample ramped or ducked: the worst case); none for tracks that do not duck. `evaluate` adds one pass over the other audio tracks'
  clips only when the window holds a ducking segment (no allocation once the span list has grown).
- Export of a 60 s project with a ducked music track: about +0.15 s of mixing (derived from the per-chunk figure; no extra pass, the limiter and
  loudness stages are unchanged).

## Track sound preset (M3 wave 5, T2-03, AU-06)
- **Where**: each strip, under Duck under voice: a **Preset** picker (44 px; "Preset: None" by default) with the clip presets (`clip-audio.md`:
  Voice clarity, Warm voice, Podcast (compress), Music bed, Remove hum, Gate) and, once one is set, an **amount** picker: 100% (default), 75%,
  50%, 25% (an amount set elsewhere is listed too). One pick is one undo step ("A1 sound preset"). Locked tracks and read-only projects: disabled.
- The track's preset runs on each of its clips **after** the clip's own preset (and after Reduce noise, before the stretch), then the fader, the
  duck, the limiter and Normalize loudness as before. Meters show the processed level.
- Data: `Track.fx: Option<AudioFx>` (only on audio tracks, not written when absent), schema 15 / ABI 12 with `ClipAudio.fx`. Op:
  `set_track_props { fx }` (a value sets, `null` clears, absent leaves it; inverse: the old setting; `BadTrack` when the amount is outside `0..=1`
  or the track is not audio). Engine and parity: `evaluate` puts it on each segment as `track_fx`; both mixers process through the same
  `ClipStretchCache` (`clip-audio.md`).
- Tests: `crates/timeline/src/tests/mixer.rs` `a_track_preset_sets_clears_undoes_and_is_refused_out_of_range`, the patch contract's
  "put a sound preset on an audio track", the property test; `tests/unit/audio-fx.test.ts`; smoke `tests/smoke/audio-fx.spec.ts` (desktop and
  phone: Remove hum on A1, 44 px, amount 50% then 100%; the export keeps the 440 Hz tone within 0.5 dB: measured -0.03 dB).
