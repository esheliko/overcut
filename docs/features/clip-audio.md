# Clip volume, fades and noise reduction (AU-01 M2 round 16, T1-08 M3 wave 4)

A clip's own loudness: a volume from 0% to 200%, a fade in and a fade out. Preview and export play exactly the same level.
Keyframed gain and pan stay in M3 (`docs/FEATURES.md`, AU-01); this page covers the static part that was pulled into M2 because, in the round-16
journey tests, the very next step after "add music" was "make it quieter" and there was no way to do it.

## Behaviour
- **Volume**: linear gain `0..=2`, shown as 0-200%. 100% (the default) plays the clip as recorded. 0% is silence ("Mute clip").
- **Fade in / fade out**: seconds, each from 0 to half the clip (so the two never overlap), set in steps of 10 ms. The fade is a **linear ramp of the
  level**: 0 to 1 over the fade-in from the clip's first sample, 1 to 0 over the fade-out ending at its last sample. The volume multiplies it.
  (A single clip fades to silence, so equal-power is not needed; it matters for crossfades between two clips, which are not in M2.)
- **Where**: Details, Audio tab (a sound clip, or a picture with sound: the edit lands on its linked sound). Volume and each fade have a slider and a
  number; double-click on a field puts it back (100% / 0 s); typing past the limit says so. **Mute clip** sets volume 0 and remembers the old level
  for this session; **Unmute clip** puts it back. The same toggle is in the clip's right-click menu.
- **On the timeline** (audio clips only): a clip that was changed shows its **volume line** at the real level (100% in the middle, 200% at the top,
  silence at the bottom) and its fade ramps. A selected clip always shows the line, plus a white **dot at each top corner** (the fade handles).
  Drag the line up or down to change the volume (it clicks onto 100%); drag a dot sideways to change that fade. The number shows while dragging.
  One drag is one undo step. Only a selected clip has a line to grab, so grabbing the clip anywhere else still moves it.
- A trim after the fades were set may leave them longer than the clip: playback shortens both in proportion; the Details fields keep what was set.
- Split: the left piece keeps the fade in, the right piece the fade out, both keep the volume. Undo of the split restores the original.

## Data model
`Clip.audio: ClipAudio { volume: f32 = 1, fade_in: Time = 0, fade_out: Time = 0 }`, not written while it is the default. Schema 5 -> 6 (`v5_to_v6`,
only the version changes: older files open with plain clips; older apps must not open a file that has it). `volume` must be finite in `0..=2`, fades
`>= 0` (checked by `Project::validate`, by `InsertClip` and by the op below; `BadAudio`).

Op: `set_clip_audio { clip, audio }`. Replaces the three values. Inverse: the old value. A slider drag, a typing session or a line/handle drag shares one
coalescing key, so it is one undo step. A fade longer than the clip is accepted (a trim can cause it, and an undo must always be able to restore it).

## Engine
`evaluate` puts on every `AudioSegment`: `gain` (the volume), `fade_in`, `fade_out` (samples at the sequence rate, already shortened to fit) and
`clip_len` (samples in the whole clip). `AudioSegment::gain_at(i)` is the one definition of the level of sample `i`; the TypeScript twin is
`segmentGain` in `packages/engine-client/src/audio-gain.ts`. A clip at volume 0 yields no segment (nothing is decoded for it).
The envelope depends on the sample's place in the clip (`clip_offset + i`), so cutting the audio into windows differently gives the same result
(`the_envelope_is_the_same_however_the_audio_is_cut_into_windows`).

Both mixers call `segmentGain` per sample: `apps/web/src/preview/audioMix.ts` (`mixSegment`, `mixStretched`) and `packages/engine-client/src/export/audio-mix.ts`
(`AudioMixer`). `tests/unit/audio-gain.test.ts` checks the TypeScript values against the engine's and that preview and export give identical samples.
No new Tauri command or wasm binding is needed: ops and the evaluated description are JSON the existing bindings already carry.

## Edge cases
- Volume above 100% can clip: the export clamps to [-1, 1] and the preview limiter rounds off what goes over (as for any loud mix).
- A muted track (header switch) stays silent whatever the clips' volume; clip volume and track mute are independent.
- A clip narrower than 40 px shows no line, narrower than 80 px no handles (use the Details fields).
- Touch: the line has a 28 px band, the dots a 44 px target; a press on them only becomes a change after the finger moves 8 px.
- Read-only projects and locked tracks: no handles, the fields are disabled.

## Test plan
- Rust: model (defaults not written, range checks, v5 and v6 fixtures), `SetClipAudio` (undo, one step per drag, refusals, split), `evaluate` (volume, ramps, windows, shortening), property test step.
- TypeScript: `tests/unit/audio-gain.test.ts` (parity), `tests/unit/clip-audio.test.ts` (model, hit, drag, ops), clip menu.
- Smoke: `tests/smoke/clip-audio.spec.ts` (Details volume and fade, line drag, mute, export level).

## Trim to the video (UX r17, C-1)
- M5 BL-4 (replaces the r17 offer): when a new sound clip (a song added to a short video) ends after the last picture it is cut at the picture's end on its own, with a 2 s fade-out, as ONE undo step; the note "Music trimmed to 0:05 · Undo" says so. Music alone, linked camera sound and clips a project opened with are left whole; each clip is fitted once. The tail stays on the clip: drag its end back to bring it in.
- The same action is "Trim to the video" in the audio clip's context menu (selected sound clips) and in the palette (selected sound clips, else every sound clip running past the picture). Delete on the selected black after the last picture does the same.
- Logic: `timeline/fitMusic.ts` (`fitToVideoPlan`): picture end = the latest clip end on a shown video track; every unlocked, unlinked audio-track clip that starts before it and ends after it gets a `trim_out` at the picture end, batched: one edit, one undo step. Reasons it cannot run: no picture, already fits, locked track.
- Edge zones beat the volume line: within a selected sound's trim zone a drag at the line's height trims (the fade handles at the top corners still win).
- Tests: `tests/unit/r17-timeline.test.ts`, smoke `tests/smoke/r17-timeline.spec.ts` (toast, undo, export shows no gap, clip menu, palette, Delete on the tail gap).

## Reach on phones and keyboards (M3 wave 2, B-01 / B-03 / B-06)
- **Volume in the clip strip** (B-01, BP-3): one selected clip with sound (a sound, or a picture with its linked sound) gets **Volume** in the phone clip
  strip, right after Delete, so it is on the first screen even at 320 px. It opens the Edit sheet on the Audio tab: two taps from the timeline (the clip,
  then Volume) put the Volume slider on screen with no drag of the sheet. Volume is the highlighted button while that sheet is open; tapping it again
  closes the sheet, Edit switches to the Video tab. Logic: `layout/toolStrip.ts` (`sound`), `layout/ToolStrip.tsx`.
- **No explainer above the controls** (B-06, BP-4, BD-6): the "Audio clip" card of a selected sound was a ~170 px block (icon, title, two sentences) above
  Volume. It is one short heading row in the docked Details; in the phone sheet the Audio tab already names it and the card is for screen readers only.
  At the peek: Volume on every phone, both fades too on a tall one (390x844); at 360x640 and 320x568 Fade in and out are one short scroll inside the sheet.
- **Track Mute and Solo for keyboards** (B-03, BD-1): see the track header section in `docs/features/shortcuts.md` ("Mute A1", "Solo A1", `Shift+O`).
- Tests: `tests/unit/tool-strip.test.ts` (Volume after Delete), smoke `tests/smoke/audio-reach.spec.ts` (iPhone 13, 360x640, 320x568: two taps, the
  slider inside the viewport above the strip, nothing over it, the explainer takes no room, it edits, Volume again closes).

## Reduce noise (M3 wave 4, T1-08)
Voice recorded on a phone carries hiss, hum, fans and wind. **Reduce noise** turns that steady background down and keeps the voice. Classic DSP, own
code, no model and no download: it works offline on every device.
- **Where**: Details, Audio tab, under the fades: a **Reduce noise** switch (off by default, 44 px). On, a **Strength** field and slider (5-100%, 50% when
  first switched on; double-click puts it back to 50%) appear under it. Off and on again brings back the strength the clip had (this session).
  One switch press is one undo step; a slider drag or a typing session is one undo step ("Noise reduction strength"). Read-only projects: disabled.
- A volume or fade edit (Details, the timeline's volume line and fade handles, Mute clip) keeps the clip's noise reduction (`AudioValues.denoise`).
- Split keeps it on both pieces (the clip's `audio` is copied). Each piece then measures its own noise profile (below), which is what a separately
  recorded take would need anyway.

### Data model
`ClipAudio.denoise: f32` (`0..=1`, 0 = off, not written). Schema **11 -> 12** (`v11_to_v12`, only the version changes; with `Track.duck`, `mixer.md`).
ABI **8 -> 9** (an older engine would drop the field from the op). The op is the existing `set_clip_audio` (it replaces the whole `ClipAudio`; inverse:
the old value). `Project::validate`, `InsertClip` and the op refuse a value that is not finite or outside `0..=1` (`BadAudio`).

### Engine (`crates/audio/src/denoise.rs`, `app_audio::denoise`)
Spectral gating over the clip's **whole source window**, processed once (like the pitch-keeping stretch, `speed.md`):
1. STFT: frames of ~43 ms (2048 samples at 48 kHz), hop a quarter frame, square-root Hann on analysis and synthesis; the output is divided by the window
   sum actually laid down, so it has exactly the input's length and alignment. A stereo pair is one complex FFT (left real, right imaginary); one real
   mask for both keeps the stereo image still. Own radix-2 FFT.
2. Noise profile: per bin, the 20th percentile of the power over up to 512 frames spread over the clip, then a running median over +-12 neighbouring
   bins (so a steady tone or a held note is not taken for noise), scaled to the mean noise power.
3. Gate: power spectral subtraction `1 - (1 + 1.5 s) N / P`, floored at `-30 dB x s` (s = strength), smoothed over 3 bins; an open bin closes over a few
   frames (60% per frame at most) to keep "musical noise" down.
The mixers read the cleaned clip from `ClipStretchCache` (`packages/engine-client/src/audio-stretch.ts`): read the source window, `Denoiser`
(the wasm `denoise_audio`), then the stretcher when the speed is not 1. `evaluate` puts `denoise` on every `AudioSegment`; `needsClipProcessing`
sends such a segment through the cache in **both** mixers (preview `player.ts` -> `mixStretched`, export `AudioMixer`), so preview and export play the
same samples. The preview runs it in the preview **worker** (where the player mixes), never on the UI thread; the export in the export worker (web)
or the desktop webview's wasm module (as the stretcher: PCM never crosses IPC, so there is no Tauri command). A clip longer than
`MAX_STRETCH_SECONDS` (300 s) plays without noise reduction (the same limit as speed), as does a host without the module.

### Edge cases
- Silence stays silent; a clip shorter than a frame is processed with the frames it has. Strength 0 / NaN returns the input unchanged.
- Noise that is not steady (a door, traffic passing) is only reduced where it stays under the profile; voice-like noise (babble) is kept.
- The profile comes from the clip itself: a clip that is all voice with no pause gets a slightly higher profile (still under the voice).
- First play of a cleaned clip computes it (about 1 s of CPU per 50 s of stereo clip in the worker); later plays and the export reuse nothing across
  sessions (the cache keeps 3 clips).

### Test plan
- Rust (`cargo test -p app-audio denoise`): **acceptance fixture** (1 kHz at -12 dBFS + white noise at -40 dBFS, 4 s stereo 48 kHz): noise floor
  -40.0 -> -61.3 dBFS (**21.3 dB drop**, >= 10 required) with the tone **-0.03 dB** (within 1); strength scales it and 0 is the input; mono and
  44.1 kHz; silence; shorter than a frame; voice-like bursts keep their level while the pauses drop >= 10 dB; the FFT round-trips.
  Model: range checks, written only when on, v11 -> v12 migration (`a_v11_file_opens_without_denoise_or_ducking_and_the_v12_one_keeps_both`,
  fixture `project.v12.json`); the property test draws strengths (some out of range); `evaluate` carries it.
- TypeScript: `tests/unit/ducking.test.ts` (the cache cleans before it stretches, once per strength; export and preview mix the same cleaned samples;
  nothing to do = no entry), `tests/unit/clip-audio.test.ts` (kept across volume, mute and fade edits; clamped; not written when off).
- Smoke: `tests/smoke/audio-clean.spec.ts` (desktop and phone: the switch, 44 px, strength 50 then 80, kept across a volume change, off/on brings it
  back, the export with it keeps the test tone within 1.5 dB; screenshot at 1280x800 and 360x640).

### Cost (measured 2026-12-05 in the container, the wasm module under node 22, 4-core Xeon, while a smoke run shared the machine)
- `denoise_audio` (strength 0.5, stereo 48 kHz): 1 s of clip in 48 ms, 10 s in 249 ms, **60 s in 847 ms**: about 14 ms of CPU per second of sound,
  **2.8 ms per 0.2 s chunk** of audio on a long clip (9.6 ms per 0.2 s on a 1 s clip, where the noise profile dominates). It runs once per clip and
  strength (cached), in the preview worker or the export worker, never on the UI thread. Memory: the clip's window twice plus a ~2 MB profile.
- Export of a 60 s project whose 60 s voice clip has Reduce noise: about **+0.85 s** (the one pass over the clip); the mixing itself is unchanged.
- Preview: the first chunk of a cleaned clip waits for that pass (under 1 s for a minute of sound); a long clip switched on right before Play can
  start a moment late. Later chunks read the cache.

## Sound presets (M3 wave 5, T2-03, AU-06)
A voice or a track sounds better with one pick. Classic DSP, own code (`crates/audio/src/fx.rs`), no model, no download, offline everywhere.
- **Where**: Details, Audio tab, under Reduce noise: **Sound preset** (a 44 px picker, **None** by default). Picking one shows **Amount** (0-100%,
  100% = as designed, the default; double-click puts it back). One pick is one undo step ("Sound preset"); a slider drag or a typing session is one
  ("Preset amount"). Read-only projects: disabled. The mixer offers the same presets per track (`mixer.md`).
- **Presets** (amount scales every EQ gain in dB, the compression ratio towards 1:1 and the makeup, the notch depth and the gate's range):

  | Preset | Chain at 100% |
  |---|---|
  | Voice clarity | high-pass 80 Hz, -3 dB at 300 Hz (Q 1), +4 dB at 3 kHz (Q 1), +2 dB high shelf at 10 kHz |
  | Warm voice | high-pass 60 Hz, +3 dB low shelf at 200 Hz, -3 dB high shelf at 8 kHz; compressor 2:1 at -20 dB, 10/150 ms, +2 dB |
  | Podcast (compress) | high-pass 80 Hz, +3 dB at 3 kHz; compressor 4:1 at -24 dB, 5/120 ms, +8 dB makeup |
  | Music bed | high-pass 35 Hz, -4 dB at 2.5 kHz (Q 0.8, room for a voice); compressor 2:1 at -18 dB, 20/250 ms, +1 dB |
  | Remove hum (50/60 Hz) | notches (Q 10) at 50, 60, 100, 120, 150 and 180 Hz |
  | Gate (quiet the pauses) | opens at -45 dBFS, closes under -51 dBFS (6 dB hysteresis) after 50 ms hold; 2 ms attack, 100 ms release, -40 dB range |
- A volume, fade, mute or Reduce noise edit keeps the preset (`audioOp` keeps the clip's `fx` unless the edit names one). Split keeps it on both pieces.

### Data model
`ClipAudio.fx: Option<AudioFx { preset: AudioPreset, amount: f32 (0..=1, default 1) }>`, not written when absent; `AudioPreset` is
`voice_clarity | warm_voice | podcast | music_bed | remove_hum | gate`. Schema **14 -> 15** (`v14_to_v15`, only the version changes; with `Track.fx`),
ABI **11 -> 12**. The op is the existing `set_clip_audio`; `is_in_range` refuses an amount that is not finite or outside `0..=1` (`BadAudio`).

### Engine (`app_audio::fx`)
- **EQ**: RBJ cookbook biquads (high-pass, peaking, shelves with S = 1), transposed direct form II, `f64` state. `Chain::magnitude_db` is the design.
- **Notch**: `x - depth * bandpass(x)` (the cookbook 0 dB band-pass shares the notch's denominator): depth 1 is a true notch, in between the centre
  is `20 log10(1 - depth)` deep and the phase stays the dry signal's.
- **Compressor**: feed-forward, hard knee; level = mean square smoothed over 5 ms + 3 dB (a sine reads its peak), stereo linked (the louder
  channel); gain reduction `threshold + (level - threshold) / ratio - level` follows with attack / release; makeup on top.
- **Gate**: the same detector; open at `open_db`, close only below `open_db - hysteresis` after the hold; the gain moves to the range over the
  release and back over the attack. Order in a chain: EQ, gate, compressor.
- `evaluate` puts `fx` (the clip's) and `track_fx` (its track's) on each `AudioSegment` (absent at amount 0). `needsClipProcessing` sends such a
  segment through `ClipStretchCache` in both mixers: source window -> `Denoiser` -> `FxProcessor` (the wasm `audio_fx`, clip preset then track
  preset) -> stretcher. So preview (in the preview worker, never the UI thread) and export (export worker, or the desktop webview's wasm module:
  PCM never crosses IPC, so no Tauri command) play the same samples. The cache key carries the presets and amounts.

### Edge cases
- The whole clip is processed at once, so the compressor and gate start from silence at the clip's first sample, never mid-chunk; cutting the
  playback into chunks differently changes nothing.
- A track preset runs on each clip of the track separately (the compressor does not see two overlapping clips summed; on one track clips never
  overlap). Speed-changed clips are processed before the stretch (EQ frequencies are the recording's).
- A clip longer than `MAX_STRETCH_SECONDS` (300 s) plays without its preset (as for speed and Reduce noise); a host without the module plays it plain.
- Amount 0 / NaN = the plain sound. Above 0 dBFS after makeup: the master limiter catches it in preview and export alike.

### Test plan
- Rust (`cargo test -p app-audio fx`): **EQ** measured with sines within **0.5 dB** of `magnitude_db` at 100 Hz, 300 Hz, 1 kHz, 3 kHz, 10 kHz for
  Voice clarity, Warm voice and Music bed, and the design matches the table (bands at their centres, shelf, rumble cut, half amount = half dB);
  **compressor** static curve within 0.5 dB at -40..-6 dB in (Podcast: -6 dB in -> -13.5 dB + 8 makeup); **gate** opens at -45, stays open
  between -51 and -45, holds, closes, does not reopen at -47; a -60 dB tone is turned down 40 dB (20 at half amount); **notch** 50 and 60 Hz
  **>= 30 dB** down, voice band within 0.5 dB, half amount about -6 dB; amount 0 / NaN is the input; stereo linked, silence stays silent.
  Model: range, written only when set, v14 -> v15 (`a_v14_file_opens_without_presets_and_the_v15_one_keeps_them`, fixture `project.v15.json`);
  the property test draws presets and amounts (some out of range); `evaluate` carries both presets.
- TypeScript: `tests/unit/audio-fx.test.ts` (which segments need processing, the chain order denoise -> presets -> stretch, cached per preset and
  amount, **preview and export identical samples**, the model keeps the preset across volume edits, clamps, clears; the mixer strip and its op).
- Smoke: `tests/smoke/audio-fx.spec.ts` (desktop and phone: the picker 44 px, Podcast, Amount 50 then 100, kept across a volume change; the
  production export of the 440 Hz tone at -18 dBFS measures **+3.30 dB** against the plain export (design +3.5 = -4.5 compression + 8 makeup);
  None clears it; screenshots at 1280x800 and 360x640).

### Cost (measured 2026-12-05 in the container, release build, 4-core Xeon)
- `app_audio::fx::process`, 60 s of stereo 48 kHz: Voice clarity 65 ms, Remove hum 65 ms, Music bed 146 ms, Podcast 150 ms, Warm voice 178 ms,
  Gate 431 ms, i.e. **0.22 / 0.22 / 0.49 / 0.50 / 0.59 / 1.44 ms per 0.2 s chunk** of sound. It runs once per clip and preset (cached), in the
  preview worker or the export worker, never per chunk and never on the UI thread. Memory: one more copy of the clip's window while it runs.
- Export of the 1 s smoke project with Podcast: about 0.5 s in all (the same as plain within noise); for a 60 s voice clip the preset adds the one
  pass above (~0.15 s for Podcast). Preview: the first chunk of a clip with a preset waits for that pass.

## Voice effects (M3 wave 7, T3-04, AU-09)
- **What**: one voice effect per clip, picked in Details > Audio > **Voice effect** (None by default, a 44 px picker) with an **Amount** 0-100% while one is set: Higher voice, Deeper voice (pitch, the speed and length stay; up to an octave at 100%, half way when picked), Robot (ring modulation at 50 Hz and a 10 ms resonant comb), Radio / phone (band-pass, 300-3400 Hz at 100%, and soft clipping), Echo (300 ms repeats, feedback up to 0.5), Small room and Big hall (Freeverb-style reverb). Amount 0 is the plain voice. A volume, fade, noise or preset edit keeps the effect. Each pick or amount edit is one undo step; picking announces "<effect> on".
- **Chain order** (one place, `ClipStretchCache`, used by the preview worker and by export alike): **noise reduction -> the clip's sound preset -> its track's preset -> the voice effect -> the speed stretch**. The effect is part of the same cached whole-clip pass as the presets (the wasm `audio_fx` takes presets and voice effects as steps), so nothing runs on the UI thread and editing during playback rebuilds only the touched clip.

### Data model (schema 16, ABI 13)
`ClipAudio.voice?: { effect: "pitch_up" | "pitch_down" | "robot" | "radio" | "echo" | "room" | "hall", amount: 0..=1 }` (absent = none, amount defaults to 1; out of range is refused like any clip audio). Evaluation carries it on the audio segment as `voice` (absent at amount 0). Migration 15 -> 16 only bumps the version (fixture `crates/model/fixtures/project.v16.json`); an older app refuses the file rather than dropping the effect.

### Engine (`app_audio::voice`)
Pitch: the WSOLA stretch to `len * ratio` (pitch kept), then a 4-point Hermite resample back to `len` (ratio `2^(±amount)`). Radio: two RBJ high-pass and two low-pass biquads (Butterworth Q) with edges log-interpolated from 20 Hz-20 kHz to 300-3400 Hz by amount, then `tanh(drive x) / drive`. Echo: one feedback delay line. Reverb: 8 damped combs (1116..1617 samples at 44.1 kHz, scaled to the rate) and 4 all-passes, room 0.55 / hall 0.88; the right channel's tunings are spread by 23 samples. Same length out, stereo kept.

### Edge cases
Amount 0 or NaN: the plain sound, bit for bit. A clip too long for the whole-clip cache (`MAX_STRETCH_SECONDS`) plays without its effect (the same rule as presets and noise reduction). Echo and reverb tails stop at the clip's end (the clip's length is kept).

### Test plan
Rust `voice.rs`: a 220 Hz sine pitched up/down (100%, 25%, 50%) within 1% of the target frequency and with its length and level; the radio band-pass (0 dB at 1 kHz, -6 dB at the edges, < -15 dB at 100 Hz and < -18 dB at 10 kHz, and through the effect); echo repeats exactly at 300 ms with the feedback ratio; room and hall tails decay and the hall rings longer; robot moves 440 Hz to 390/490 Hz; every effect at 0/NaN is the plain sound. `evaluate.rs` carries `voice`. Unit `audio-fx.test.ts` (the picker model keeps / clamps / clears it), `beats.test.ts` (chain order: presets, then voice). Smoke `voice-fx.spec.ts` (desktop and phone: pick Higher voice, 100%, the export's tone is 880 Hz +-1% at the same level; None clears it), `keyboard-audio.spec.ts` (picked by keyboard, Ctrl+Z takes it back).

### Cost (measured 2026-12-05 in the container, release build, 4-core Xeon)
DSP time per 0.2 s stereo chunk at 48 kHz: Higher voice 1.9 ms, Deeper voice 1.1 ms, Robot 0.21 ms, Radio 0.23 ms, Echo 0.02 ms, Small room / Big hall 0.40 ms (all under 1% of real time). The export of the 1 s test clip with Higher voice took about 1 s end to end in the smoke run (the same as without).

## M5 lane K (seeing and setting sound)
- A **thin lane** (26 px) draws the volume line and fade ramps of a changed clip squeezed into the lane, without handles. The Volume tool and Details set the values.
- **One volume for several sounds**: More > Volume 50% / 100% / 150% sets every selected sound (a picture's linked sound counts) in ONE undo step (`volumeOps`); fades and effects are kept.
