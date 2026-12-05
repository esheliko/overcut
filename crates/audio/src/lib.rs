//! # app-audio
//!
//! **Owns**: the mixer and audio graph, resampling, gain/fade/pan, ducking, loudness (LUFS), EQ/dynamics/denoise DSP, beat detection, the audio clock
//! that drives playback.
//!
//! **Rules**: the audio callback is allocation-free and lock-free; audio is the master clock for playback; DSP has golden-signal tests.
//!
//! Status: waveform peaks (`peaks`, M1-013), pitch-keeping stretch (`stretch`), loudness and true peak (`loudness`, T1-09) and the master limiter
//! (`limiter`, T1-07), noise reduction (`denoise`, T1-08) and the EQ / dynamics presets (`fx`, T2-03). The mixer itself runs in the hosts (`docs/features/loudness.md`); ducking is a gain
//! envelope the timeline puts on each segment (`docs/features/mixer.md`).

pub mod beats;
pub mod denoise;
pub mod fx;
pub mod limiter;
pub mod loudness;
pub mod peaks;
pub mod stretch;
pub mod voice;
