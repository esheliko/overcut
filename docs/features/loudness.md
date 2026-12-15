# Loudness: master limiter, export normalization, audio meters (M3 wave 1: T1-07 part, T1-09, T2-04)

What you hear while editing is what you export, at a level that does not clip, and the export can land at the loudness the platform plays at.
Three pieces share one bus: the **master limiter** (preview and export), **Normalize loudness** (export) and the **audio meters** (preview).

## Behaviour
- **Master limiter** (T1-07 part, AU-02): every mix, preview and export, goes through one stereo-linked, true-peak, look-ahead brickwall limiter
  with a ceiling of **-1 dBTP**. Audio under the ceiling passes untouched (bit for bit, only delayed); peaks over it are turned down smoothly
  (5 ms look-ahead ramp, 60 ms release). It replaces the old per-chunk `tanh` soft clip in the preview and the hard clip at full scale in export,
  so a project whose clips sum over 0 dB no longer distorts, and preview and export now follow the same curve.
  On by default; `ExportSettings.limiter: false` brings back the hard clip (for measuring; the dialog has no switch).
- **Normalize loudness** (T1-09, AU-07): Export dialog, Advanced, "Normalize loudness": **-14 LUFS · Web** (default: YouTube, TikTok, Instagram,
  Spotify), **-16 · Podcast**, **-23 · TV** (EBU R128), **Off**. When on, the export first measures the whole mix (progress says "Measuring
  loudness... n%"), applies the gain that brings the integrated loudness to the target, then the limiter keeps the true peak at or under -1 dBTP.
  When that gain pushes peaks over the ceiling, a second measuring pass runs the gain through the limiter and adds back the loudness the
  limiter took (one correction is within a few tenths of a LU). The choice is remembered per device (`overcut.export.loudness`), never written to
  the project, and changing it does not turn a preset into "custom".
- **Audio meters** (T2-04, PV-05): a 16 px row between the picture and the transport: left and right peak bars (-60 to 0 dBFS, green to -18,
  amber to -6, red above) with a peak hold (1.5 s, then it falls at 24 dB/s), and a readout **S** (short-term, last 3 s) and **I** (integrated since
  Play) in LUFS. It shows what is heard: the levels come from the master bus after the limiter, at the time they reach the speakers (not when the
  sound was mixed ahead). The readouts stay after a pause; the integrated value starts over with the next Play. In a preview column narrower than
  300 px (phone landscape with Edit open) only the bars show. Read-only: nothing to tap, so no touch-target rule applies.

## Data model
- `ExportSettings.loudness?: { target: number }` (LUFS) and `ExportSettings.limiter?: boolean` (`packages/engine-client/src/export/types.ts`).
  Not in the project file (no schema or ABI change).
- `ExportStats.loudness?: LoudnessReport { target, measured, truePeakDb, gainDb, passes }`: what was measured and applied.
- `ExportProgress.phase` gains `"measuring"` with `measured` (0..1); it comes before the first `"encoding"` progress.

## Engine and twins
- `crates/audio/src/loudness.rs` (`app_audio::loudness`): BS.1770-4 K-weighting (both biquads derived for any rate; the 48 kHz coefficients match
  the published table), 100 ms sub-blocks, momentary 400 ms, short-term 3 s, integrated (400 ms blocks every 100 ms, absolute gate -70 LUFS,
  relative gate -10 LU), true peak by 4x oversampling (48-tap Blackman-windowed sinc, 12 taps per phase), `normalize_gain_db` (clamped to +-20 dB,
  0 for silence) and `correct_gain_db` (the second pass).
- `crates/audio/src/limiter.rs` (`app_audio::limiter`): detector = larger true peak of both channels; gain needed = threshold / peak (threshold =
  ceiling - 0.1 dB of safety for the interpolator); sliding minimum over `delay + 1` samples (monotonic deque); one-pole release; a moving average
  over the 5 ms look-ahead turns steps into ramps; audio delayed by `look-ahead + 12` samples (252 at 48 kHz, 5.25 ms) so every peak meets the
  full reduction. Allocation-free after `new`.
- The hosts mix in TypeScript (the mixer is `export/audio-mix.ts` and `preview/audioMix.ts`), so the DSP runs as **twins** in
  `packages/engine-client/src/audio-loudness.ts` and `audio-limiter.ts`, same algorithm in f64, pinned to the Rust values by
  `tests/unit/audio-loudness.test.ts` and `audio-limiter.test.ts` (to 1e-6; regenerate the reference with
  `cargo test -p app-audio twin -- --nocapture`). Same pattern as `segmentGain` / `AudioSegment::gain_at` (`clip-audio.md`). Running the Rust code
  through the wasm module instead would need a binding plus a PCM copy across the wasm boundary per 0.2 s chunk on the main thread, for the same
  numbers; the desktop shell's webview runs the same TypeScript.
- **Export** (`export/pipeline.ts`, `export/loudness.ts` `MasterStage`): the mixer no longer clamps; each block is mixed, scaled by the
  normalization gain and limited. The limiter is primed with its delay (the first 252 samples of the mix go in before the first block is
  encoded), so exported sample 0 is mix sample 0: no A/V offset. Segmented (resumable) exports mix the sound in one pass after the picture, as before;
  normalization measures then.
- **Preview** (`preview/audio.ts` `PreviewMaster`): every chunk the player schedules goes through the limiter in order and is scheduled 5.25 ms
  early, so the limiter's delay does not move the sound against the picture. The limiter state is saved at each chunk start; an edit while playing
  (`cut` at a chunk boundary, PV-06) rewinds it to the state the old sound had there, so the swap stays seamless. A gap of more than 50 ms (a late,
  trimmed chunk) resets it. `MeterTap` (`apps/web/src/audio/meterTap.ts`) keeps the limited chunks with their output-clock times and feeds the
  samples up to "now" to the loudness meter each animation frame; `cut` drops what was not heard.

## Edge cases
- Silence or a mix entirely under the absolute gate: integrated is "-" (no value), normalization adds no gain (report `measured: null`).
- A very quiet mix gets at most +20 dB (the rest stays quiet rather than turning the limiter into a distortion box); a very loud one at most -20 dB.
- Short exports (under 400 ms of sound) have no gating block: treated as silence (no gain).
- Normalization with heavy limiting may land a few tenths under the target; the acceptance range is +-1 LU.
- The encoder (AAC/Opus) can add a little intersample overshoot after the limiter; the 0.1 dB safety plus -1 dBTP keeps decoded files under -1 dBTP
  in the smoke test, but a lossy codec gives no hard guarantee (that is why platforms ask for -1, not 0).
  **Lane AP (wave 9) measured it on the built app:** a peaky mix (1 kHz beeps over a quiet bed) exported as WAV peaked at -1.1 dBTP, as Opus at -0.9 (and an
  MP4 with Opus the same). So when the sound goes into AAC or Opus (every video preset, Sound only AAC / Opus) the limiter and the normalizer use a
  **-1.5 dBTP ceiling** (`LOSSY_CEILING_DB`, `export/loudness.ts`; the `ceilingDb` of `ExportEnv.master`): the decoded files then peak at -1.4 / -1.5 and
  integrated loudness moves by at most 0.1 LU. WAV and FLAC keep -1 dBTP. The preview limiter is unchanged (-1).
- Meters while scrubbing or stepping: no sound is scheduled, so they fall to zero; the readouts keep the last playback's values.

## Test plan
- Rust (`cargo test -p app-audio`): a 997 Hz sine reads its level in LUFS at 48 and 44.1 kHz; gating ignores silence and drops parts 25 LU down;
  true peak finds the peak between samples (fs/4 sine at 45 degrees); **+6 dB overshoot fixture** comes out at or under -1 dBTP, quiet audio is
  unchanged sample for sample and the release returns to the input; single-sample spikes and square waves stay under; block-by-block equals
  all-at-once; **fixture mix normalized to -14 LUFS +-1, true peak <= -1 dBTP** (engine side of the M3 "Loudness" exit).
- Unit (`tests/unit/audio-*.test.ts`): the twins equal the Rust values; the real export loop (`runExport`) over the fixture mix with Normalize
  loudness lands at -14 +-1 LUFS, <= -1 dBTP, measures first (`measuring` before `encoding`), two passes; -16 and -23 targets; limiter on without
  normalization, off = hard clip; silence gets no gain; preview `PreviewMaster` chunk by chunk equals the exporter's limiter output sample for
  sample (**preview/export parity**) and is scheduled exactly its delay early; a cut rewinds to the identical state; `MeterTap` reads only what was
  heard, holds and drops peaks, integrates, restarts after a stop and forgets cut sound.
- Smoke: `tests/smoke/audio-meters.spec.ts` (desktop and phone: the meter reads a non-zero level under the -1 dB ceiling while playing, the
  readout fills, the row does not overlap the transport or overflow, the measured cost per frame is under 1 ms);
  `tests/smoke/audio-loudness.spec.ts` (the dialog row, default -14, 44 px chips, remembered, does not drop a preset's cap; desktop: the production
  pipeline exports with Normalize loudness, the decoded file measures -14 +-1 LUFS and <= -1 dBTP).

## Cost (measured 2026-12-04 in the container, node 22 / headless Chromium, 4-core Xeon)
- Limiter: about 7 ms of CPU per second of stereo 48 kHz audio (0.7 %); loudness meter with true peak about 6 ms per second.
- Preview: the limiter runs on the main thread once per 0.2 s chunk (about 1.4 ms per chunk); the meters read and paint in well under a
  millisecond per animation frame (the smoke test prints the figure, `data-cost-us`) and their loop stops when there is no sound.
- Export: the limiter adds about 0.7 % CPU per second of sound to the audio part; Normalize loudness adds one or two audio-only passes before the
  first frame (mix + meter: roughly 1-2 % of real time per pass for a plain project; decode of the sources is cached by the media layer).
