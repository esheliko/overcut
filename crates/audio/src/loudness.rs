//! Loudness and true peak after ITU-R BS.1770-4 / EBU R128 (T1-09, `docs/features/loudness.md`).
//!
//! - K-weighting: the two biquads of BS.1770 (high shelf + high pass), recomputed for any sample rate from their analogue prototypes.
//! - Momentary (400 ms), short-term (3 s) and integrated loudness (400 ms blocks every 100 ms, absolute gate -70 LUFS, relative gate -10 LU).
//! - True peak: 4x oversampling with a 48-tap windowed-sinc interpolator (12 taps per phase, as in BS.1770-4 Annex 2).
//!
//! Everything runs in f64 with no allocation per sample. `packages/engine-client/src/audio-loudness.ts` is the twin the preview meters and the
//! exporter run; `tests/unit/audio-loudness.test.ts` pins it to the values the tests here print.

/// Channel weights for stereo (BS.1770: 1.0 for left and right).
pub const ABSOLUTE_GATE_LUFS: f64 = -70.0;
pub const RELATIVE_GATE_LU: f64 = -10.0;

/// Loudness of a mean-square power summed over channels (`-inf` for silence).
pub fn power_to_lufs(power: f64) -> f64 {
    if power <= 0.0 {
        f64::NEG_INFINITY
    } else {
        -0.691 + 10.0 * power.log10()
    }
}

fn lufs_to_power(lufs: f64) -> f64 {
    10f64.powf((lufs + 0.691) / 10.0)
}

/// dB of a linear amplitude (`-inf` for 0).
pub fn to_db(amp: f64) -> f64 {
    if amp <= 0.0 {
        f64::NEG_INFINITY
    } else {
        20.0 * amp.log10()
    }
}

/// Linear amplitude of a dB value.
pub fn from_db(db: f64) -> f64 {
    10f64.powf(db / 20.0)
}

/// A biquad in transposed direct form II.
#[derive(Clone, Copy, Debug, Default)]
pub struct Biquad {
    b0: f64,
    b1: f64,
    b2: f64,
    a1: f64,
    a2: f64,
    z1: f64,
    z2: f64,
}

impl Biquad {
    #[inline]
    pub fn run(&mut self, x: f64) -> f64 {
        let y = self.b0 * x + self.z1;
        self.z1 = self.b1 * x - self.a1 * y + self.z2;
        self.z2 = self.b2 * x - self.a2 * y;
        y
    }

    pub fn reset(&mut self) {
        self.z1 = 0.0;
        self.z2 = 0.0;
    }
}

/// The two K-weighting stages for `rate` Hz (the pre-filter shelf, then the RLB high pass).
pub fn k_weighting(rate: f64) -> [Biquad; 2] {
    let pi = std::f64::consts::PI;
    // Stage 1: high shelf, +4 dB above ~1.7 kHz.
    let (f0, gain, q) = (
        1_681.974_450_955_533,
        3.999_843_853_973_347,
        0.707_175_236_955_419_6,
    );
    let k = (pi * f0 / rate).tan();
    let vh = 10f64.powf(gain / 20.0);
    let vb = vh.powf(0.499_666_774_154_541_6);
    let a0 = 1.0 + k / q + k * k;
    let shelf = Biquad {
        b0: (vh + vb * k / q + k * k) / a0,
        b1: 2.0 * (k * k - vh) / a0,
        b2: (vh - vb * k / q + k * k) / a0,
        a1: 2.0 * (k * k - 1.0) / a0,
        a2: (1.0 - k / q + k * k) / a0,
        ..Biquad::default()
    };
    // Stage 2: high pass at ~38 Hz.
    let (f0, q) = (38.135_470_876_024_44, 0.500_327_037_323_877_3);
    let k = (pi * f0 / rate).tan();
    let a0 = 1.0 + k / q + k * k;
    let hp = Biquad {
        b0: 1.0,
        b1: -2.0,
        b2: 1.0,
        a1: 2.0 * (k * k - 1.0) / a0,
        a2: (1.0 - k / q + k * k) / a0,
        ..Biquad::default()
    };
    [shelf, hp]
}

/// Taps of the 4x true-peak interpolator.
pub const TP_TAPS: usize = 48;
/// Oversampling factor.
pub const TP_PHASES: usize = 4;
/// Input samples each phase reads.
pub const TP_SPAN: usize = TP_TAPS / TP_PHASES;

/// The interpolator: a Blackman-windowed sinc with its cut-off at the input Nyquist, scaled so each phase passes DC at unity (on average).
pub fn tp_coefficients() -> [f64; TP_TAPS] {
    let mut h = [0.0; TP_TAPS];
    let centre = (TP_TAPS as f64 - 1.0) / 2.0;
    let n = TP_TAPS as f64 - 1.0;
    let tau = 2.0 * std::f64::consts::PI;
    let mut sum = 0.0;
    for (k, v) in h.iter_mut().enumerate() {
        let x = (k as f64 - centre) / TP_PHASES as f64;
        let sinc = if x == 0.0 {
            1.0
        } else {
            (std::f64::consts::PI * x).sin() / (std::f64::consts::PI * x)
        };
        let w = 0.42 - 0.5 * (tau * k as f64 / n).cos() + 0.08 * (2.0 * tau * k as f64 / n).cos();
        *v = sinc * w;
        sum += *v;
    }
    let scale = TP_PHASES as f64 / sum;
    for v in h.iter_mut() {
        *v *= scale;
    }
    h
}

/// True-peak detector for one channel: `run` takes the next sample and returns the largest magnitude among it and the four interpolated
/// points the newest samples define. Its interpolated points lag the input by about `TP_SPAN / 2` samples.
#[derive(Clone, Debug)]
pub struct TruePeak {
    h: [f64; TP_TAPS],
    hist: [f64; TP_SPAN],
    pos: usize,
}

impl Default for TruePeak {
    fn default() -> Self {
        Self::new()
    }
}

impl TruePeak {
    pub fn new() -> Self {
        Self {
            h: tp_coefficients(),
            hist: [0.0; TP_SPAN],
            pos: 0,
        }
    }

    #[inline]
    pub fn run(&mut self, x: f64) -> f64 {
        self.hist[self.pos] = x;
        let mut peak = x.abs();
        for p in 0..TP_PHASES {
            let mut acc = 0.0;
            for j in 0..TP_SPAN {
                // hist[n - j]
                let idx = (self.pos + TP_SPAN - j) % TP_SPAN;
                acc += self.h[TP_PHASES * j + p] * self.hist[idx];
            }
            let a = acc.abs();
            if a > peak {
                peak = a;
            }
        }
        self.pos = (self.pos + 1) % TP_SPAN;
        peak
    }

    pub fn reset(&mut self) {
        self.hist = [0.0; TP_SPAN];
        self.pos = 0;
    }
}

/// Short-term window in 100 ms sub-blocks.
pub const SHORT_TERM_SUBS: usize = 30;
/// Momentary (and gating block) window in 100 ms sub-blocks.
pub const MOMENTARY_SUBS: usize = 4;

/// A stereo loudness meter. Feed it with `push`; read `momentary`, `short_term`, `integrated`, `true_peak` and `sample_peak` at any time.
#[derive(Clone, Debug)]
pub struct LoudnessMeter {
    filters: [[Biquad; 2]; 2],
    tp: [TruePeak; 2],
    sub_len: usize,
    sub_fill: usize,
    sub_acc: f64,
    /// The last `SHORT_TERM_SUBS` sub-block powers (ring).
    subs: [f64; SHORT_TERM_SUBS],
    subs_seen: usize,
    /// Power of every complete 400 ms block (75 % overlap): the integrated measure gates these.
    blocks: Vec<f64>,
    true_peak: f64,
    sample_peak: f64,
}

impl LoudnessMeter {
    pub fn new(rate: u32) -> Self {
        let k = k_weighting(f64::from(rate));
        Self {
            filters: [k, k],
            tp: [TruePeak::new(), TruePeak::new()],
            sub_len: ((f64::from(rate) / 10.0).round() as usize).max(1),
            sub_fill: 0,
            sub_acc: 0.0,
            subs: [0.0; SHORT_TERM_SUBS],
            subs_seen: 0,
            blocks: Vec::new(),
            true_peak: 0.0,
            sample_peak: 0.0,
        }
    }

    /// Adds stereo samples (equal lengths; pass the same slice twice for mono).
    pub fn push(&mut self, left: &[f32], right: &[f32]) {
        for (l, r) in left.iter().zip(right) {
            let (l, r) = (f64::from(*l), f64::from(*r));
            self.sample_peak = self.sample_peak.max(l.abs()).max(r.abs());
            let tl = self.tp[0].run(l);
            let tr = self.tp[1].run(r);
            self.true_peak = self.true_peak.max(tl).max(tr);
            let [a, b] = &mut self.filters[0];
            let yl = b.run(a.run(l));
            let [a, b] = &mut self.filters[1];
            let yr = b.run(a.run(r));
            self.sub_acc += yl * yl + yr * yr;
            self.sub_fill += 1;
            if self.sub_fill == self.sub_len {
                self.end_sub();
            }
        }
    }

    fn end_sub(&mut self) {
        let power = self.sub_acc / self.sub_len as f64;
        self.subs[self.subs_seen % SHORT_TERM_SUBS] = power;
        self.subs_seen += 1;
        self.sub_acc = 0.0;
        self.sub_fill = 0;
        if self.subs_seen >= MOMENTARY_SUBS {
            self.blocks.push(self.mean_of_last(MOMENTARY_SUBS));
        }
    }

    fn mean_of_last(&self, n: usize) -> f64 {
        let n = n.min(self.subs_seen);
        if n == 0 {
            return 0.0;
        }
        let mut sum = 0.0;
        for i in 0..n {
            sum += self.subs[(self.subs_seen - 1 - i) % SHORT_TERM_SUBS];
        }
        sum / n as f64
    }

    /// Loudness of the last 400 ms (`-inf` before the first 400 ms).
    pub fn momentary(&self) -> f64 {
        if self.subs_seen < MOMENTARY_SUBS {
            return f64::NEG_INFINITY;
        }
        power_to_lufs(self.mean_of_last(MOMENTARY_SUBS))
    }

    /// Loudness of the last 3 s (of what there is once 400 ms are in; `-inf` before).
    pub fn short_term(&self) -> f64 {
        if self.subs_seen < MOMENTARY_SUBS {
            return f64::NEG_INFINITY;
        }
        power_to_lufs(self.mean_of_last(SHORT_TERM_SUBS))
    }

    /// Gated integrated loudness of everything pushed (`-inf` when nothing is above the absolute gate).
    pub fn integrated(&self) -> f64 {
        gated_loudness(&self.blocks)
    }

    /// Largest true peak so far (linear).
    pub fn true_peak(&self) -> f64 {
        self.true_peak
    }

    /// Largest sample magnitude so far (linear).
    pub fn sample_peak(&self) -> f64 {
        self.sample_peak
    }

    /// Number of complete 400 ms blocks.
    pub fn blocks(&self) -> usize {
        self.blocks.len()
    }
}

/// BS.1770 two-stage gating over block powers.
pub fn gated_loudness(blocks: &[f64]) -> f64 {
    let abs = lufs_to_power(ABSOLUTE_GATE_LUFS);
    let (mut sum, mut n) = (0.0, 0usize);
    for &b in blocks {
        if b > abs {
            sum += b;
            n += 1;
        }
    }
    if n == 0 {
        return f64::NEG_INFINITY;
    }
    let rel = lufs_to_power(power_to_lufs(sum / n as f64) + RELATIVE_GATE_LU);
    let gate = abs.max(rel);
    let (mut sum, mut n) = (0.0, 0usize);
    for &b in blocks {
        if b > gate {
            sum += b;
            n += 1;
        }
    }
    if n == 0 {
        f64::NEG_INFINITY
    } else {
        power_to_lufs(sum / n as f64)
    }
}

/// One-shot measure of planar stereo audio.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Measurement {
    pub integrated: f64,
    pub true_peak_db: f64,
    pub sample_peak_db: f64,
}

pub fn measure(left: &[f32], right: &[f32], rate: u32) -> Measurement {
    let mut m = LoudnessMeter::new(rate);
    m.push(left, right);
    Measurement {
        integrated: m.integrated(),
        true_peak_db: to_db(m.true_peak()),
        sample_peak_db: to_db(m.sample_peak()),
    }
}

/// Most gain normalization may add (a near-silent mix is not pushed into the limiter by 40 dB).
pub const MAX_NORMALIZE_GAIN_DB: f64 = 20.0;

/// The gain (dB) that brings `integrated` to `target`, clamped to +-`MAX_NORMALIZE_GAIN_DB`; 0 for a silent mix.
pub fn normalize_gain_db(integrated: f64, target: f64) -> f64 {
    if !integrated.is_finite() {
        return 0.0;
    }
    (target - integrated).clamp(-MAX_NORMALIZE_GAIN_DB, MAX_NORMALIZE_GAIN_DB)
}

/// Second-pass correction: `gain_db` was tried and the limited result measured `measured`; add the shortfall (the limiter takes some loudness
/// off when it works hard), clamped like `normalize_gain_db`. One correction lands within a few tenths of a LU for normal mixes.
pub fn correct_gain_db(gain_db: f64, measured: f64, target: f64) -> f64 {
    if !measured.is_finite() {
        return gain_db;
    }
    (gain_db + target - measured).clamp(-MAX_NORMALIZE_GAIN_DB, MAX_NORMALIZE_GAIN_DB)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub fn sine(freq: f64, amp: f64, rate: u32, seconds: f64) -> Vec<f32> {
        let n = (seconds * f64::from(rate)) as usize;
        (0..n)
            .map(|i| {
                (amp * (2.0 * std::f64::consts::PI * freq * i as f64 / f64::from(rate)).sin())
                    as f32
            })
            .collect()
    }

    #[test]
    fn a_1khz_sine_reads_its_level_in_lufs() {
        // BS.1770: a 997 Hz sine at A on both channels reads about 20 log10(A) LUFS (the K-weighting is ~+0.7 dB at 1 kHz, the -0.691 offsets it).
        for (amp_db, rate) in [(-20.0, 48_000), (-6.0, 44_100), (-30.0, 48_000)] {
            let s = sine(997.0, from_db(amp_db), rate, 5.0);
            let m = measure(&s, &s, rate);
            assert!(
                (m.integrated - amp_db).abs() < 0.1,
                "{amp_db} dB at {rate}: {}",
                m.integrated
            );
        }
    }

    #[test]
    fn gating_ignores_silence_and_the_relative_gate_drops_quiet_parts() {
        let rate = 48_000;
        let mut l = sine(997.0, from_db(-20.0), rate, 4.0);
        l.extend(std::iter::repeat_n(0.0, 48_000 * 10)); // 10 s silence: below the absolute gate
        let m = measure(&l, &l, rate);
        assert!((m.integrated + 20.0).abs() < 0.25, "{}", m.integrated); // the blocks that straddle the edge count, a little quieter
        let mut l = sine(997.0, from_db(-20.0), rate, 4.0);
        l.extend(sine(997.0, from_db(-45.0), rate, 4.0)); // 25 LU quieter: under the relative gate
        let m = measure(&l, &l, rate);
        assert!((m.integrated + 20.0).abs() < 0.3, "{}", m.integrated);
    }

    #[test]
    fn true_peak_sees_the_peak_between_samples() {
        // fs/4 sine sampled at 45 degrees: every sample is 0.707 of the real peak (-3 dB), the true peak meter must see ~0 dB.
        let rate = 48_000;
        let s: Vec<f32> = (0..4800)
            .map(|i| (std::f64::consts::PI * (i as f64 / 2.0 + 0.25)).sin() as f32)
            .collect();
        let m = measure(&s, &s, rate);
        assert!(
            (m.sample_peak_db + 3.01).abs() < 0.05,
            "{}",
            m.sample_peak_db
        );
        assert!(
            m.true_peak_db > -0.3 && m.true_peak_db < 0.3,
            "{}",
            m.true_peak_db
        );
    }

    #[test]
    fn silence_is_minus_infinity_and_gets_no_gain() {
        let z = vec![0.0f32; 48_000];
        let m = measure(&z, &z, 48_000);
        assert_eq!(m.integrated, f64::NEG_INFINITY);
        assert_eq!(normalize_gain_db(m.integrated, -14.0), 0.0);
        assert_eq!(normalize_gain_db(-60.0, -14.0), MAX_NORMALIZE_GAIN_DB);
        assert_eq!(normalize_gain_db(-20.0, -14.0), 6.0);
    }

    /// The values `tests/unit/audio-loudness.test.ts` pins the TypeScript twin to.
    #[test]
    fn twin_reference_values() {
        let s = sine(1000.0, 0.5, 48_000, 2.0);
        let mut m = LoudnessMeter::new(48_000);
        m.push(&s, &s);
        let i = m.integrated();
        let st: Vec<f32> = (0..4800)
            .map(|i| (std::f64::consts::PI * (i as f64 / 2.0 + 0.25)).sin() as f32)
            .collect();
        let tp = measure(&st, &st, 48_000).true_peak_db;
        eprintln!(
            "TWIN loudness i={i} m={} s={} tp={tp} h0={:e} h23={:e}",
            m.momentary(),
            m.short_term(),
            tp_coefficients()[0],
            tp_coefficients()[23]
        );
        assert!((i - (-6.0206)).abs() < 0.08, "{i}");
        let h = tp_coefficients();
        assert!((h[23] - h[24]).abs() < 1e-12);
        let k = k_weighting(48_000.0);
        // The published 48 kHz coefficients (BS.1770-4 table 1 and 2).
        assert!((k[0].b0 - 1.535_124_859_586_97).abs() < 1e-9);
        assert!((k[0].a1 - -1.690_659_293_182_41).abs() < 1e-9);
        assert!((k[1].a1 - -1.990_047_454_833_98).abs() < 1e-9);
        assert!((k[1].a2 - 0.990_072_250_366_21).abs() < 1e-9);
    }
}
