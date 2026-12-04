//! The master limiter (T1-07 part, `docs/features/loudness.md`): a stereo-linked, true-peak, look-ahead brickwall limiter.
//!
//! Per sample: the detector takes the larger true peak of both channels (`TruePeak`, so the peaks between samples count too) and the gain that
//! would bring it to the ceiling; a sliding minimum over the look-ahead window holds that gain until the peak has passed; a one-pole release
//! lets it recover; a moving average over `lookahead` samples turns the steps into ramps. The audio is delayed so every peak meets the full gain
//! reduction: the output never goes over the ceiling (true peak, to within the interpolator's accuracy), and audio below it passes unchanged
//! (only delayed by `latency()`).
//!
//! Allocation-free after `new`. `packages/engine-client/src/audio-limiter.ts` is the twin preview and export both run ("same curve");
//! `tests/unit/audio-limiter.test.ts` pins it to the values the tests here check.

use crate::loudness::{from_db, TruePeak, TP_SPAN};

/// Default ceiling: -1 dBTP (EBU R128 s1, the usual streaming platforms' limit).
pub const DEFAULT_CEILING_DB: f64 = -1.0;
/// Look-ahead (and attack ramp) in seconds.
pub const LOOKAHEAD_SECONDS: f64 = 0.005;
/// Release time constant in seconds.
pub const RELEASE_SECONDS: f64 = 0.06;
/// Headroom kept under the ceiling for the interpolator's error and the gain ramp's own intersample overshoot (dB).
pub const SAFETY_DB: f64 = 0.1;

#[derive(Clone, Debug)]
pub struct Limiter {
    threshold: f64,
    lookahead: usize,
    delay: usize,
    window: usize,
    alpha: f64,
    tp: [TruePeak; 2],
    /// Delay lines (`delay` samples each) and their shared position.
    dl: [Vec<f32>; 2],
    dl_pos: usize,
    /// Monotonic deque of (sample index, gain) for the sliding minimum, as a ring of `window` entries.
    dq_idx: Vec<u64>,
    dq_val: Vec<f64>,
    dq_head: usize,
    dq_len: usize,
    n: u64,
    release: f64,
    /// Moving average of the released gain over `lookahead` samples.
    box_ring: Vec<f64>,
    box_pos: usize,
    box_sum: f64,
    /// Smallest gain applied since the last `take_reduction` (for a gain-reduction readout).
    min_gain: f64,
}

impl Limiter {
    pub fn new(rate: u32, ceiling_db: f64) -> Self {
        let lookahead = ((LOOKAHEAD_SECONDS * f64::from(rate)).round() as usize).max(1);
        // The detector's interpolated points lag by up to TP_SPAN samples: delay that much more so they are seen in time.
        let delay = lookahead + TP_SPAN;
        let window = delay + 1;
        Self {
            threshold: from_db(ceiling_db - SAFETY_DB),
            lookahead,
            delay,
            window,
            alpha: 1.0 - (-1.0 / (RELEASE_SECONDS * f64::from(rate))).exp(),
            tp: [TruePeak::new(), TruePeak::new()],
            dl: [vec![0.0; delay], vec![0.0; delay]],
            dl_pos: 0,
            dq_idx: vec![0; window],
            dq_val: vec![1.0; window],
            dq_head: 0,
            dq_len: 0,
            n: 0,
            release: 1.0,
            box_ring: vec![1.0; lookahead],
            box_pos: 0,
            box_sum: lookahead as f64,
            min_gain: 1.0,
        }
    }

    /// Samples the output lags the input by.
    pub fn latency(&self) -> usize {
        self.delay
    }

    /// Back to silence and unity gain.
    pub fn reset(&mut self) {
        for t in &mut self.tp {
            t.reset();
        }
        for d in &mut self.dl {
            d.fill(0.0);
        }
        self.dl_pos = 0;
        self.dq_len = 0;
        self.dq_head = 0;
        self.n = 0;
        self.release = 1.0;
        self.box_ring.fill(1.0);
        self.box_pos = 0;
        self.box_sum = self.lookahead as f64;
        self.min_gain = 1.0;
    }

    /// The smallest gain applied since the last call (1.0 = no reduction), then starts over.
    pub fn take_reduction(&mut self) -> f64 {
        std::mem::replace(&mut self.min_gain, 1.0)
    }

    /// Limits stereo audio in place (equal lengths). The output is the input delayed by `latency()` samples.
    pub fn process(&mut self, left: &mut [f32], right: &mut [f32]) {
        let w = self.window;
        for (l, r) in left.iter_mut().zip(right.iter_mut()) {
            let (xl, xr) = (f64::from(*l), f64::from(*r));
            let d = self.tp[0].run(xl).max(self.tp[1].run(xr));
            let need = if d > self.threshold {
                self.threshold / d
            } else {
                1.0
            };
            // Sliding minimum over the last `window` samples.
            while self.dq_len > 0 {
                let back = (self.dq_head + self.dq_len - 1) % w;
                if self.dq_val[back] >= need {
                    self.dq_len -= 1;
                } else {
                    break;
                }
            }
            let slot = (self.dq_head + self.dq_len) % w;
            self.dq_idx[slot] = self.n;
            self.dq_val[slot] = need;
            self.dq_len += 1;
            while self.dq_idx[self.dq_head] + (w as u64) <= self.n {
                self.dq_head = (self.dq_head + 1) % w;
                self.dq_len -= 1;
            }
            let held = self.dq_val[self.dq_head];
            // Release: falls at once, recovers with a one-pole curve (never above `held`, so no peak is missed).
            self.release = if held < self.release {
                held
            } else {
                self.release + (held - self.release) * self.alpha
            };
            // Attack ramp: the average of the last `lookahead` released gains.
            self.box_sum += self.release - self.box_ring[self.box_pos];
            self.box_ring[self.box_pos] = self.release;
            self.box_pos += 1;
            if self.box_pos == self.lookahead {
                self.box_pos = 0;
                self.box_sum = self.box_ring.iter().sum(); // no drift in the running sum
            }
            let g = (self.box_sum / self.lookahead as f64).min(1.0);
            if g < self.min_gain {
                self.min_gain = g;
            }
            let ol = self.dl[0][self.dl_pos];
            let or = self.dl[1][self.dl_pos];
            self.dl[0][self.dl_pos] = *l;
            self.dl[1][self.dl_pos] = *r;
            self.dl_pos = (self.dl_pos + 1) % self.delay;
            *l = (f64::from(ol) * g) as f32;
            *r = (f64::from(or) * g) as f32;
            self.n += 1;
        }
    }
}

/// Limits whole planar stereo buffers with the delay removed (the tail is flushed): output sample `i` lines up with input sample `i`.
pub fn limit_aligned(
    left: &[f32],
    right: &[f32],
    rate: u32,
    ceiling_db: f64,
) -> (Vec<f32>, Vec<f32>) {
    let mut lim = Limiter::new(rate, ceiling_db);
    let lat = lim.latency();
    let mut l: Vec<f32> = left
        .iter()
        .copied()
        .chain(std::iter::repeat_n(0.0, lat))
        .collect();
    let mut r: Vec<f32> = right
        .iter()
        .copied()
        .chain(std::iter::repeat_n(0.0, lat))
        .collect();
    lim.process(&mut l, &mut r);
    (l.split_off(lat), r.split_off(lat))
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::loudness::{correct_gain_db, measure, normalize_gain_db, tests::sine, to_db};

    #[test]
    fn a_6db_overshoot_comes_out_under_the_ceiling_and_quiet_audio_is_untouched() {
        let rate = 48_000;
        // 1 s at -12 dBFS, then 1 s at +6 dBFS (a 7 dB-over-ceiling burst), then 1 s at -12 dBFS again.
        let mut l = sine(997.0, from_db(-12.0), rate, 1.0);
        l.extend(sine(997.0, from_db(6.0), rate, 1.0));
        l.extend(sine(997.0, from_db(-12.0), rate, 1.0));
        let r: Vec<f32> = l.iter().map(|v| v * 0.5).collect();
        let before = measure(&l, &r, rate);
        assert!(before.true_peak_db > 5.9, "{}", before.true_peak_db);
        let (ol, or) = limit_aligned(&l, &r, rate, DEFAULT_CEILING_DB);
        let after = measure(&ol, &or, rate);
        assert!(
            after.true_peak_db <= DEFAULT_CEILING_DB,
            "true peak {}",
            after.true_peak_db
        );
        assert!(
            after.true_peak_db > DEFAULT_CEILING_DB - 0.5,
            "limited too hard: {}",
            after.true_peak_db
        );
        // The first half second is far under the ceiling: bit for bit the input.
        for i in 0..24_000 {
            assert_eq!(ol[i], l[i], "sample {i}");
            assert_eq!(or[i], r[i]);
        }
        // The burst is held at the ceiling (sample peak within 0.5 dB of it), and the quiet part after the release is back to the input.
        let burst = &ol[60_000..90_000];
        let peak = burst.iter().fold(0f32, |m, v| m.max(v.abs()));
        assert!(
            to_db(f64::from(peak)) > DEFAULT_CEILING_DB - 0.6,
            "{}",
            to_db(f64::from(peak))
        );
        for i in 130_000..144_000 {
            assert!(
                (ol[i] - l[i]).abs() < 1e-4 * l[i].abs().max(1e-3),
                "sample {i}: {} vs {}",
                ol[i],
                l[i]
            );
        }
    }

    #[test]
    fn single_sample_spikes_and_square_waves_stay_under_the_ceiling() {
        let rate = 44_100;
        let mut l = vec![0.0f32; 44_100];
        for i in (1000..44_000).step_by(997) {
            l[i] = if i % 2 == 0 { 3.0 } else { -3.0 };
        }
        for (i, v) in l.iter_mut().enumerate().skip(20_000).take(10_000) {
            *v += if (i / 50) % 2 == 0 { 1.5 } else { -1.5 };
        }
        let (ol, or) = limit_aligned(&l, &l, rate, DEFAULT_CEILING_DB);
        let m = measure(&ol, &or, rate);
        assert!(m.true_peak_db <= DEFAULT_CEILING_DB, "{}", m.true_peak_db);
    }

    #[test]
    fn processing_in_blocks_equals_processing_at_once() {
        let rate = 48_000;
        let mut l = sine(440.0, 1.6, rate, 0.5);
        let mut r = sine(660.0, 0.4, rate, 0.5);
        let (mut l2, mut r2) = (l.clone(), r.clone());
        Limiter::new(rate, -1.0).process(&mut l, &mut r);
        let mut lim = Limiter::new(rate, -1.0);
        for (a, b) in l2.chunks_mut(777).zip(r2.chunks_mut(777)) {
            lim.process(a, b);
        }
        assert_eq!(l, l2);
        assert_eq!(r, r2);
    }

    /// T1-09 acceptance (engine side): a fixture mix normalized to -14 LUFS through the limiter lands at -14 +-1 LUFS, true peak <= -1 dBTP.
    #[test]
    fn a_fixture_mix_normalizes_to_minus_14_lufs_under_minus_1_dbtp() {
        let rate = 48_000;
        let mix = fixture_mix(rate);
        let m = measure(&mix.0, &mix.1, rate);
        // Pass 1 measures the mix; pass 2 measures it through the limiter at that gain and corrects for what the limiter took (the exporter does the same).
        let first = normalize_gain_db(m.integrated, -14.0);
        let trial = render(&mix, rate, first);
        let gain = correct_gain_db(first, measure(&trial.0, &trial.1, rate).integrated, -14.0);
        let (ol, or) = render(&mix, rate, gain);
        let out = measure(&ol, &or, rate);
        assert!(
            (out.integrated + 14.0).abs() <= 1.0,
            "{} LUFS (from {}, gain {first} then {gain})",
            out.integrated,
            m.integrated
        );
        assert!(out.true_peak_db <= -1.0, "{} dBTP", out.true_peak_db);
    }

    fn render(mix: &(Vec<f32>, Vec<f32>), rate: u32, gain_db: f64) -> (Vec<f32>, Vec<f32>) {
        let g = from_db(gain_db);
        let gl: Vec<f32> = mix.0.iter().map(|v| (f64::from(*v) * g) as f32).collect();
        let gr: Vec<f32> = mix.1.iter().map(|v| (f64::from(*v) * g) as f32).collect();
        limit_aligned(&gl, &gr, rate, DEFAULT_CEILING_DB)
    }

    /// A quiet, peaky mix: a -30 dBFS tone bed, a drum-like click every 0.5 s at -6 dBFS, a 3 s noise-like swell. Needs ~+15 dB to reach -14 LUFS,
    /// so the clicks go far over the ceiling.
    pub fn fixture_mix(rate: u32) -> (Vec<f32>, Vec<f32>) {
        let n = rate as usize * 8;
        let mut l = vec![0.0f32; n];
        let mut r = vec![0.0f32; n];
        let mut seed: u32 = 1;
        for i in 0..n {
            let t = i as f64 / f64::from(rate);
            let bed = from_db(-30.0) * (2.0 * std::f64::consts::PI * 220.0 * t).sin();
            let k = i % (rate as usize / 2);
            let click = if k < 480 {
                from_db(-6.0)
                    * (1.0 - k as f64 / 480.0)
                    * (2.0 * std::f64::consts::PI * 80.0 * t).sin()
            } else {
                0.0
            };
            seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            let noise = (f64::from(seed >> 8) / f64::from(1u32 << 24) - 0.5) * 2.0;
            let swell = if (2.0..5.0).contains(&t) {
                from_db(-26.0) * noise * ((t - 2.0) * std::f64::consts::PI / 3.0).sin()
            } else {
                0.0
            };
            l[i] = (bed + click + swell) as f32;
            r[i] = (bed * 0.8 + click + swell * 0.5) as f32;
        }
        (l, r)
    }
}

#[cfg(test)]
mod twin {
    use super::*;
    use crate::loudness::{measure, tests::sine};

    /// Prints the values `tests/unit/audio-limiter.test.ts` pins the TypeScript twin to (`cargo test -p app-audio twin -- --nocapture`).
    #[test]
    fn twin_reference_values() {
        let rate = 48_000;
        let mut l = sine(997.0, from_db(-12.0), rate, 0.25);
        l.extend(sine(997.0, from_db(6.0), rate, 0.25));
        let r: Vec<f32> = l.iter().map(|v| v * 0.5).collect();
        let (ol, or) = limit_aligned(&l, &r, rate, DEFAULT_CEILING_DB);
        let m = measure(&ol, &or, rate);
        eprintln!("TWIN limiter latency {} out[12000]={:e} out[12100]={:e} out[13000]={:e} out[20000]={:e} r[20000]={:e} tp={} i={}", Limiter::new(rate, -1.0).latency(), ol[12_000], ol[12_100], ol[13_000], ol[20_000], or[20_000], m.true_peak_db, m.integrated);
        let mix = tests::fixture_mix(rate);
        let mm = measure(&mix.0, &mix.1, rate);
        eprintln!(
            "TWIN fixture i={} tp={} sp={}",
            mm.integrated, mm.true_peak_db, mm.sample_peak_db
        );
        assert_eq!(ol.len(), l.len());
    }
}
