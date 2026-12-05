//! Voice effects (M3 T3-04, AU-09, `docs/features/clip-audio.md` "Voice effects"): one per clip, with an amount.
//!
//! - **Pitch up / down**: the pitch-keeping stretch (`stretch`, WSOLA) makes the clip longer (up) or shorter (down) by the pitch ratio,
//!   then a resample (4-point Hermite) brings it back to its length, so the tempo is kept and the pitch moves by up to an octave.
//! - **Robot**: ring modulation at 50 Hz mixed with a short resonant comb (a 10 ms feedback delay, a metallic buzz).
//! - **Radio**: a band-pass (two 12 dB/oct high-pass and low-pass cookbook filters each; 300-3400 Hz at full amount, like a phone line)
//!   and soft clipping (tanh) for a small, slightly overdriven speaker.
//! - **Echo**: a 300 ms feedback delay; amount sets the feedback (up to 0.5) and the level of the repeats.
//! - **Room / Hall**: Freeverb (8 damped feedback combs in parallel, 4 all-passes in series, the classic tunings), a small room or a
//!   large hall; amount is the wet level.
//!
//! Amount 0 (or NaN) leaves the sound alone. Same length out, planar in and out; stereo channels get the same treatment (the reverb
//! spreads the right channel's tunings by 23 samples, as Freeverb does). Order in the clip chain: noise reduction, presets, this, speed.

use crate::stretch;
use app_model::{VoiceEffect, VoiceFx};
use std::f64::consts::PI;

/// Largest pitch move (semitones) at amount 1.
pub const MAX_SEMITONES: f64 = 12.0;
/// Echo delay (seconds).
pub const ECHO_SECONDS: f64 = 0.3;
/// Robot ring-modulator frequency (Hz).
pub const ROBOT_HZ: f64 = 50.0;
/// Radio band edges at full amount (Hz).
pub const RADIO_LOW_HZ: f64 = 300.0;
pub const RADIO_HIGH_HZ: f64 = 3400.0;

/// The pitch ratio of `fx` (1 for any other effect): `2^(±amount * MAX_SEMITONES / 12)`.
pub fn pitch_ratio(fx: VoiceFx) -> f64 {
    let a = f64::from(fx.amount).clamp(0.0, 1.0);
    match fx.effect {
        VoiceEffect::PitchUp => 2f64.powf(a * MAX_SEMITONES / 12.0),
        VoiceEffect::PitchDown => 2f64.powf(-a * MAX_SEMITONES / 12.0),
        _ => 1.0,
    }
}

/// Runs `fx` over planar `channels` (equal length) at `rate`. Same layout and length out.
pub fn process(channels: &[&[f32]], rate: u32, fx: VoiceFx) -> Vec<Vec<f32>> {
    let amount = if fx.amount.is_nan() {
        0.0
    } else {
        f64::from(fx.amount).clamp(0.0, 1.0)
    };
    if amount <= 0.0 || rate == 0 || channels.first().is_none_or(|c| c.is_empty()) {
        return channels.iter().map(|c| c.to_vec()).collect();
    }
    match fx.effect {
        VoiceEffect::PitchUp | VoiceEffect::PitchDown => pitch(channels, rate, pitch_ratio(fx)),
        VoiceEffect::Robot => channels.iter().map(|c| robot(c, rate, amount)).collect(),
        VoiceEffect::Radio => channels.iter().map(|c| radio(c, rate, amount)).collect(),
        VoiceEffect::Echo => channels.iter().map(|c| echo(c, rate, amount)).collect(),
        VoiceEffect::Room | VoiceEffect::Hall => {
            let hall = fx.effect == VoiceEffect::Hall;
            channels
                .iter()
                .enumerate()
                .map(|(i, c)| reverb(c, rate, amount, hall, if i % 2 == 1 { 23 } else { 0 }))
                .collect()
        }
    }
}

/// Pitch by `ratio` with the tempo kept: stretch to `len * ratio` (pitch kept), then read it back `ratio` times faster.
fn pitch(channels: &[&[f32]], rate: u32, ratio: f64) -> Vec<Vec<f32>> {
    let len = channels[0].len();
    // speed = num/den = 1/ratio (a longer clip for a higher voice), as a rational over 10 000.
    let den = (10_000.0 * ratio).round() as u32;
    let stretched = stretch::stretch(channels, rate, 10_000, den);
    let exact = f64::from(den) / 10_000.0;
    stretched.iter().map(|s| resample(s, exact, len)).collect()
}

/// `len` samples of `x` read at `step` samples per output sample (4-point Hermite interpolation).
fn resample(x: &[f32], step: f64, len: usize) -> Vec<f32> {
    let at = |i: isize| -> f64 {
        if i < 0 || i as usize >= x.len() {
            0.0
        } else {
            f64::from(x[i as usize])
        }
    };
    (0..len)
        .map(|k| {
            let pos = k as f64 * step;
            let i = pos.floor() as isize;
            let t = pos - i as f64;
            let (y0, y1, y2, y3) = (at(i - 1), at(i), at(i + 1), at(i + 2));
            let c1 = 0.5 * (y2 - y0);
            let c2 = y0 - 2.5 * y1 + 2.0 * y2 - 0.5 * y3;
            let c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
            (((c3 * t + c2) * t + c1) * t + y1) as f32
        })
        .collect()
}

fn robot(x: &[f32], rate: u32, amount: f64) -> Vec<f32> {
    let fs = f64::from(rate);
    let d = ((0.010 * fs).round() as usize).max(1);
    let mut line = vec![0f64; d];
    let mut w = 0usize;
    x.iter()
        .enumerate()
        .map(|(n, s)| {
            let s = f64::from(*s);
            let ring = s * (2.0 * PI * ROBOT_HZ * n as f64 / fs).sin();
            let y = ring + 0.6 * line[w];
            line[w] = y;
            w = (w + 1) % d;
            let wet = 0.7 * y;
            (s * (1.0 - amount) + wet * amount) as f32
        })
        .collect()
}

/// A second-order cookbook (RBJ) low-pass or high-pass, Butterworth Q.
#[derive(Clone, Copy)]
struct Biquad {
    b: [f64; 3],
    a: [f64; 2],
    z: [f64; 2],
}

impl Biquad {
    fn new(hz: f64, rate: u32, high: bool) -> Biquad {
        let w = 2.0 * PI * (hz / f64::from(rate)).clamp(1e-5, 0.49);
        let (cw, sw) = (w.cos(), w.sin());
        let alpha = sw / (2.0 * std::f64::consts::FRAC_1_SQRT_2);
        let a0 = 1.0 + alpha;
        let b = if high {
            [(1.0 + cw) / 2.0, -(1.0 + cw), (1.0 + cw) / 2.0]
        } else {
            [(1.0 - cw) / 2.0, 1.0 - cw, (1.0 - cw) / 2.0]
        };
        Biquad {
            b: [b[0] / a0, b[1] / a0, b[2] / a0],
            a: [-2.0 * cw / a0, (1.0 - alpha) / a0],
            z: [0.0; 2],
        }
    }

    fn run(&mut self, x: f64) -> f64 {
        let y = self.b[0] * x + self.z[0];
        self.z[0] = self.b[1] * x - self.a[0] * y + self.z[1];
        self.z[1] = self.b[2] * x - self.a[1] * y;
        y
    }

    #[cfg(test)]
    fn magnitude(&self, hz: f64, rate: u32) -> f64 {
        let w = 2.0 * PI * hz / f64::from(rate);
        let (c1, s1, c2, s2) = (w.cos(), w.sin(), (2.0 * w).cos(), (2.0 * w).sin());
        let nr = self.b[0] + self.b[1] * c1 + self.b[2] * c2;
        let ni = -(self.b[1] * s1 + self.b[2] * s2);
        let dr = 1.0 + self.a[0] * c1 + self.a[1] * c2;
        let di = -(self.a[0] * s1 + self.a[1] * s2);
        ((nr * nr + ni * ni) / (dr * dr + di * di)).sqrt()
    }
}

/// The radio band edges at `amount` (log-interpolated from the whole range to 300-3400 Hz).
fn radio_band(amount: f64) -> (f64, f64) {
    let lo = 20f64 * (RADIO_LOW_HZ / 20.0).powf(amount);
    let hi = 20_000f64 * (RADIO_HIGH_HZ / 20_000.0).powf(amount);
    (lo, hi)
}

fn radio_filters(rate: u32, amount: f64) -> [Biquad; 4] {
    let (lo, hi) = radio_band(amount);
    [
        Biquad::new(lo, rate, true),
        Biquad::new(lo, rate, true),
        Biquad::new(hi, rate, false),
        Biquad::new(hi, rate, false),
    ]
}

fn radio(x: &[f32], rate: u32, amount: f64) -> Vec<f32> {
    let mut f = radio_filters(rate, amount);
    let drive = 1.0 + 3.0 * amount;
    // tanh(drive * x) / drive keeps quiet sound at its level and squashes peaks; makeup for the lost band.
    let makeup = 1.0 + 0.4 * amount;
    x.iter()
        .map(|s| {
            let mut y = f64::from(*s);
            for b in &mut f {
                y = b.run(y);
            }
            ((drive * y).tanh() / drive * makeup) as f32
        })
        .collect()
}

/// Echo feedback at `amount`.
pub fn echo_feedback(amount: f64) -> f64 {
    0.5 * amount
}

fn echo(x: &[f32], rate: u32, amount: f64) -> Vec<f32> {
    let d = ((ECHO_SECONDS * f64::from(rate)).round() as usize).max(1);
    let fb = echo_feedback(amount);
    let mut line = vec![0f64; d];
    let mut w = 0usize;
    x.iter()
        .map(|s| {
            let s = f64::from(*s);
            let delayed = line[w];
            line[w] = s + fb * delayed;
            w = (w + 1) % d;
            (s + amount * 0.6 * delayed) as f32
        })
        .collect()
}

/// Freeverb's tunings at 44.1 kHz (samples), scaled to the rate.
const COMBS: [usize; 8] = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
const ALLPASSES: [usize; 4] = [556, 441, 341, 225];

fn reverb(x: &[f32], rate: u32, amount: f64, hall: bool, spread: usize) -> Vec<f32> {
    let k = f64::from(rate) / 44_100.0;
    let scaled = |n: usize| (((n + spread) as f64 * k).round() as usize).max(1);
    let (room, damp) = if hall { (0.88, 0.25) } else { (0.55, 0.5) };
    let feedback = 0.28 * room + 0.7;
    let mut combs: Vec<(Vec<f64>, usize, f64)> = COMBS
        .iter()
        .map(|n| (vec![0.0; scaled(*n)], 0, 0.0))
        .collect();
    let mut alls: Vec<(Vec<f64>, usize)> = ALLPASSES
        .iter()
        .map(|n| (vec![0.0; scaled(*n)], 0))
        .collect();
    let gain = 0.015;
    let wet = 3.0 * amount * if hall { 1.0 } else { 0.8 };
    x.iter()
        .map(|s| {
            let s = f64::from(*s);
            let input = s * gain;
            let mut out = 0.0;
            for (buf, i, store) in &mut combs {
                let y = buf[*i];
                *store = y * (1.0 - damp) + *store * damp;
                buf[*i] = input + *store * feedback;
                *i = (*i + 1) % buf.len();
                out += y;
            }
            for (buf, i) in &mut alls {
                let b = buf[*i];
                buf[*i] = out + b * 0.5;
                *i = (*i + 1) % buf.len();
                out = b - out;
            }
            (s * (1.0 - 0.3 * amount) + out * wet) as f32
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const FS: u32 = 48_000;

    fn fx(effect: VoiceEffect, amount: f32) -> VoiceFx {
        VoiceFx { effect, amount }
    }

    fn sine(hz: f64, secs: f64) -> Vec<f32> {
        (0..(secs * f64::from(FS)) as usize)
            .map(|i| (0.5 * (2.0 * PI * hz * i as f64 / f64::from(FS)).sin()) as f32)
            .collect()
    }

    /// The frequency of a steady tone from its zero crossings (rising, interpolated), over the middle of the signal.
    fn frequency(x: &[f32]) -> f64 {
        let (a, b) = (x.len() / 4, 3 * x.len() / 4);
        let mut first = None;
        let mut last = 0.0;
        let mut n = 0;
        for i in a..b {
            if x[i - 1] < 0.0 && x[i] >= 0.0 {
                let t = (i - 1) as f64 + f64::from(-x[i - 1]) / f64::from(x[i] - x[i - 1]);
                if first.is_none() {
                    first = Some(t);
                } else {
                    n += 1;
                }
                last = t;
            }
        }
        f64::from(n) * f64::from(FS) / (last - first.unwrap())
    }

    fn rms(x: &[f32]) -> f64 {
        (x.iter().map(|v| f64::from(*v).powi(2)).sum::<f64>() / x.len().max(1) as f64).sqrt()
    }

    #[test]
    fn pitch_shift_moves_a_sine_within_one_percent_and_keeps_the_length() {
        let x = sine(220.0, 1.0);
        for (effect, amount, want) in [
            (VoiceEffect::PitchUp, 1.0, 440.0),
            (VoiceEffect::PitchDown, 1.0, 110.0),
            (VoiceEffect::PitchUp, 0.25, 220.0 * 2f64.powf(3.0 / 12.0)),
            (VoiceEffect::PitchDown, 0.5, 220.0 / 2f64.powf(0.5)),
        ] {
            let y = process(&[&x], FS, fx(effect, amount));
            assert_eq!(y[0].len(), x.len());
            let f = frequency(&y[0]);
            assert!(
                (f / want - 1.0).abs() < 0.01,
                "{effect:?} {amount}: {f:.2} Hz, want {want:.2}"
            );
            assert!(
                rms(&y[0][FS as usize / 4..3 * FS as usize / 4]) > 0.25,
                "{effect:?} keeps the level"
            );
        }
    }

    #[test]
    fn radio_is_a_band_pass() {
        let f = radio_filters(FS, 1.0);
        let mag = |hz: f64| {
            20.0 * f
                .iter()
                .map(|b| b.magnitude(hz, FS))
                .product::<f64>()
                .log10()
        };
        assert!(
            mag(1000.0).abs() < 1.0,
            "1 kHz passes: {:.2} dB",
            mag(1000.0)
        );
        assert!(mag(100.0) < -15.0, "100 Hz is cut: {:.2} dB", mag(100.0));
        assert!(
            mag(10_000.0) < -18.0,
            "10 kHz is cut: {:.2} dB",
            mag(10_000.0)
        );
        assert!(
            (mag(RADIO_LOW_HZ) + 6.0).abs() < 0.5 && (mag(RADIO_HIGH_HZ) + 6.0).abs() < 0.5,
            "-6 dB at the edges"
        );
        // Through the effect: a 1 kHz tone keeps its level, a 100 Hz one loses most of it.
        let level = |hz: f64| {
            rms(&process(&[&sine(hz, 0.5)], FS, fx(VoiceEffect::Radio, 1.0))[0][FS as usize / 10..])
        };
        assert!(level(1000.0) > 0.25, "{}", level(1000.0));
        assert!(level(100.0) < 0.06, "{}", level(100.0));
    }

    #[test]
    fn echo_repeats_after_its_delay_and_dies_away() {
        let mut x = vec![0f32; FS as usize * 2];
        x[0] = 1.0;
        let y = &process(&[&x], FS, fx(VoiceEffect::Echo, 1.0))[0];
        let d = (ECHO_SECONDS * f64::from(FS)).round() as usize;
        assert_eq!(y[0], 1.0);
        assert!(
            y[1..d].iter().all(|v| *v == 0.0),
            "nothing before the delay"
        );
        let (e1, e2, e3) = (f64::from(y[d]), f64::from(y[2 * d]), f64::from(y[3 * d]));
        assert!((e1 - 0.6).abs() < 1e-6, "first repeat {e1}");
        assert!(
            (e2 / e1 - echo_feedback(1.0)).abs() < 1e-6
                && (e3 / e2 - echo_feedback(1.0)).abs() < 1e-6,
            "decay {e1} {e2} {e3}"
        );
    }

    #[test]
    fn reverb_tails_decay_and_the_hall_lasts_longer() {
        let mut x = vec![0f32; FS as usize * 3];
        x[0] = 1.0;
        let tail = |effect| {
            let y = &process(&[&x], FS, fx(effect, 1.0))[0];
            let win = FS as usize / 10;
            (1..25)
                .map(|k| {
                    y[k * win..(k + 1) * win]
                        .iter()
                        .map(|v| f64::from(*v).powi(2))
                        .sum::<f64>()
                })
                .collect::<Vec<_>>()
        };
        for effect in [VoiceEffect::Room, VoiceEffect::Hall] {
            let e = tail(effect);
            assert!(e[0] > 1e-5, "{effect:?} has a tail");
            for w in e.windows(3).step_by(3) {
                assert!(w[2] < w[0], "{effect:?} tail energy falls: {e:?}");
            }
        }
        let (room, hall) = (tail(VoiceEffect::Room), tail(VoiceEffect::Hall));
        assert!(
            hall[10] / hall[0] > room[10] / room[0],
            "the hall rings longer"
        );
    }

    #[test]
    fn robot_rings_and_amount_zero_or_nan_is_the_plain_sound() {
        let x = sine(440.0, 0.5);
        for effect in VoiceEffect::ALL {
            for a in [0.0, f32::NAN] {
                assert_eq!(
                    process(&[&x, &x], FS, fx(effect, a)),
                    vec![x.clone(), x.clone()],
                    "{effect:?} {a}"
                );
            }
            let y = process(&[&x, &x], FS, fx(effect, 1.0));
            assert_eq!(y[0].len(), x.len(), "{effect:?} keeps the length");
            assert!(y[0] != x, "{effect:?} changes the sound");
            assert!(
                y[0].iter().all(|v| v.is_finite() && v.abs() < 4.0),
                "{effect:?} stays bounded"
            );
        }
        // Ring modulation of 440 Hz by 50 Hz: the 440 Hz line is gone, 390 and 490 are there.
        let y = &process(&[&x], FS, fx(VoiceEffect::Robot, 1.0))[0];
        let line = |hz: f64| {
            let (mut re, mut im) = (0.0, 0.0);
            for (n, v) in y.iter().enumerate() {
                let a = 2.0 * PI * hz * n as f64 / f64::from(FS);
                re += f64::from(*v) * a.cos();
                im += f64::from(*v) * a.sin();
            }
            (re * re + im * im).sqrt() / y.len() as f64
        };
        assert!(line(390.0) > 4.0 * line(440.0) && line(490.0) > 4.0 * line(440.0));
    }

    #[test]
    fn cost_per_fifth_of_a_second() {
        let x = sine(220.0, 0.2);
        for effect in VoiceEffect::ALL {
            let t = std::time::Instant::now();
            let runs = 20;
            for _ in 0..runs {
                std::hint::black_box(process(&[&x, &x], FS, fx(effect, 1.0)));
            }
            eprintln!(
                "voice {effect:?}: {:.2} ms per 0.2 s stereo chunk at 48 kHz",
                t.elapsed().as_secs_f64() * 1000.0 / f64::from(runs)
            );
        }
    }
}
