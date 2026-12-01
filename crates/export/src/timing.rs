//! Export timing (ADR 0017): every output frame and every audio sample has an exact integer-tick start, so the file cannot drift.
//!
//! Video frame `n` starts at `n * TICKS_PER_SECOND * fps.den / fps.num` (rounded to the nearest tick); the audio written up to that frame is
//! `n * rate * fps.den / fps.num` samples rounded to nearest. Both are computed from `n` directly, never accumulated, so the gap between the picture and
//! the sound at any frame is at most half an audio sample (21 us at 48 kHz) after 2 h exactly as after 2 s. The web exporter (`engine-client`
//! `export/plan.ts`) and the native one follow the same arithmetic; `tests/smoke/vfr-step.spec.ts` checks a real file with ffprobe.

use app_model::{Rational, Time, TICKS_PER_SECOND};

/// Start of output frame `n`.
pub fn frame_start(n: i64, fps: Rational) -> Option<Time> {
    Time::from_frame_index(n, fps)
}

/// Audio samples written before output frame `n` starts (all channels count once): `n * rate / fps` rounded to nearest, ties up, exactly the
/// web exporter's `totalSamples` / per-frame target (`engine-client` `export/plan.ts`, `export/pipeline.ts`).
pub fn samples_before_frame(n: i64, fps: Rational, rate: u32) -> Option<i64> {
    if fps.num <= 0 {
        return None;
    }
    let num = i128::from(n) * i128::from(rate) * i128::from(fps.den) * 2 + i128::from(fps.num);
    i64::try_from(num.div_euclid(i128::from(fps.num) * 2)).ok()
}

/// Samples to write together with frame `n` (the slice from its start to the next frame's start): sums exactly to `samples_before_frame`.
pub fn samples_for_frame(n: i64, fps: Rational, rate: u32) -> Option<i64> {
    Some(samples_before_frame(n + 1, fps, rate)? - samples_before_frame(n, fps, rate)?)
}

/// Picture-to-sound offset at the start of frame `n`, in ticks: the start of the first sample of the frame's slice minus the frame's start.
/// Always within half a sample.
pub fn av_offset(n: i64, fps: Rational, rate: u32) -> Option<i64> {
    let start = frame_start(n, fps)?;
    let sample = Time::from_sample_index(samples_before_frame(n, fps, rate)?, rate)?;
    Some(sample.ticks() - start.ticks())
}

/// Output frames for a duration (ceil: the last partial frame is written).
pub fn frame_count(duration: Time, fps: Rational) -> Option<i64> {
    let num = i128::from(duration.ticks()) * i128::from(fps.num);
    let den = i128::from(TICKS_PER_SECOND) * i128::from(fps.den);
    (fps.num > 0 && duration.ticks() >= 0).then(|| i64::try_from((num + den - 1) / den).ok())?
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATES: [Rational; 6] = [
        Rational::FPS_23_976,
        Rational::FPS_24,
        Rational::FPS_25,
        Rational::FPS_29_97,
        Rational::FPS_30,
        Rational::FPS_60,
    ];

    /// E4, export side: over a 2 h export every frame's sound starts within one sample of its picture, and the per-frame slices add up to the
    /// exact sample count (no accumulated rounding), for every standard frame rate at 48 kHz and 44.1 kHz.
    #[test]
    fn two_hours_of_frames_and_samples_never_drift() {
        let two_h = Time::from_seconds(7200).unwrap();
        for fps in RATES {
            let frames = frame_count(two_h, fps).unwrap();
            for rate in [48_000u32, 44_100] {
                let one_sample = TICKS_PER_SECOND / i64::from(rate);
                let mut written = 0i64;
                let mut worst = 0i64;
                for n in 0..frames {
                    assert_eq!(Some(written), samples_before_frame(n, fps, rate));
                    let off = av_offset(n, fps, rate).unwrap();
                    assert!(
                        2 * off.abs() <= one_sample + 1,
                        "{fps:?} {rate} frame {n}: {off}"
                    );
                    worst = worst.max(off.abs());
                    written += samples_for_frame(n, fps, rate).unwrap();
                }
                // The file's audio length equals its video length to within one sample.
                let video_end = frame_start(frames, fps).unwrap().ticks();
                let audio_end = Time::from_sample_index(written, rate).unwrap().ticks();
                assert!(
                    (video_end - audio_end).abs() <= one_sample,
                    "{fps:?} {rate}"
                );
                let frame = fps
                    .frame_duration()
                    .map_or(TICKS_PER_SECOND * fps.den / fps.num, |d| d.ticks());
                assert!(
                    worst * 1000 < frame,
                    "drift is far under one frame: {worst} ticks"
                );
            }
        }
    }

    /// The same check catches a drift: an exporter that accumulates the per-frame slice rounded to whole samples (`rate / fps`, the
    /// classic bug) is a frame off long before 2 h at 29.97 fps / 44.1 kHz.
    #[test]
    fn the_check_detects_an_accumulating_exporter() {
        let fps = Rational::FPS_29_97;
        let rate = 44_100u32;
        let naive = (i64::from(rate) * fps.den + fps.num / 2) / fps.num; // 1471 samples per frame, rounded once
        let frame_ticks = TICKS_PER_SECOND * fps.den / fps.num;
        let frames = frame_count(Time::from_seconds(7200).unwrap(), fps).unwrap();
        let first_bad = (0..frames).find(|&n| {
            let audio = Time::from_sample_index(naive * n, rate).unwrap().ticks();
            (audio - frame_start(n, fps).unwrap().ticks()).abs() >= frame_ticks
        });
        assert!(
            first_bad.is_some_and(|n| n < frames),
            "a naive exporter drifts a whole frame within 2 h"
        );
    }

    #[test]
    fn frame_count_is_ceil() {
        assert_eq!(
            frame_count(Time::from_seconds(10).unwrap(), Rational::FPS_30),
            Some(300)
        );
        assert_eq!(frame_count(Time::from_ticks(1), Rational::FPS_30), Some(1));
        assert_eq!(frame_count(Time::ZERO, Rational::FPS_30), Some(0));
    }
}
