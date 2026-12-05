//! Noise reduction for a clip's sound (M3 T1-08, `docs/features/clip-audio.md`): classic spectral gating, own code, no model and no
//! third-party DSP.
//!
//! The clip's whole source window is processed at once (like the pitch-keeping stretch), so the noise profile comes from the whole clip:
//! 1. **STFT**: frames of about 43 ms (a power of two: 2048 samples at 48 kHz), hop a quarter frame, square-root Hann window on analysis and
//!    synthesis (their product, a Hann window, overlap-adds to a constant; the edges are divided by the window sum actually laid down).
//!    A stereo pair goes through ONE complex FFT (left in the real part, right in the imaginary part); a real mask keeps them apart on the way back.
//! 2. **Noise profile**: per frequency bin, the 20th percentile of the power over the clip's frames (at most `PROFILE_FRAMES`, spread evenly),
//!    then a running median across `+-PROFILE_SPREAD` neighbouring bins, so a steady tone or a held note (a few bins wide) is not taken for noise.
//!    The 20th percentile of noise power is about 0.22 of its mean, hence `PERCENTILE_TO_MEAN`.
//! 3. **Gate**: per frame and bin, power spectral subtraction `1 - over * N / P` (both channels share one mask: the stereo image does not
//!    wander), floored at `-MAX_REDUCTION_DB * strength`. The mask falls slowly (a bin that was open closes over a few frames) and is smoothed
//!    over 3 bins, which keeps the "musical noise" of single-bin flicker down.
//!
//! Strength 0 returns the input unchanged; the output has exactly the input's length and is aligned with it sample for sample.

use std::f32::consts::PI;

/// The most the noise floor is turned down, at strength 1.
pub const MAX_REDUCTION_DB: f32 = 30.0;
/// Target frame length in seconds (rounded up to a power of two in samples).
const FRAME_SECONDS: f32 = 0.040;
/// Frames used to measure the noise profile at most (memory: frames x bins x 4 bytes, ~2 MB at 48 kHz).
const PROFILE_FRAMES: usize = 512;
/// The profile's percentile over time, and the factor from it to the mean noise power (exponential distribution: `-ln(0.8)`).
const PERCENTILE: f32 = 0.2;
const PERCENTILE_TO_MEAN: f32 = 1.0 / 0.223;
/// Half-width (bins) of the median across frequency.
const PROFILE_SPREAD: usize = 12;
/// How fast an open bin closes: per frame, the mask may fall to this fraction of its last value at most.
const MASK_FALL: f32 = 0.6;

/// Frame length in samples for `rate`.
pub fn frame_len(rate: u32) -> usize {
    ((rate.max(8_000) as f32 * FRAME_SECONDS) as usize).next_power_of_two()
}

/// Cleans planar `channels` (all the same length) at sample rate `rate` with `strength` in `0..=1` (clamped; NaN = 0).
/// Returns as many channels of the same length. Channels are processed in pairs sharing one mask (a mono clip on its own).
pub fn denoise(channels: &[&[f32]], rate: u32, strength: f32) -> Vec<Vec<f32>> {
    let strength = if strength.is_nan() {
        0.0
    } else {
        strength.clamp(0.0, 1.0)
    };
    let len = channels.first().map_or(0, |c| c.len());
    if strength == 0.0 || len == 0 {
        return channels.iter().map(|c| c.to_vec()).collect();
    }
    let mut out = Vec::with_capacity(channels.len());
    for pair in channels.chunks(2) {
        let (l, r) = process_pair(pair[0], pair.get(1).copied(), rate, strength);
        out.push(l);
        if let Some(r) = r {
            out.push(r);
        }
    }
    out
}

/// One complex FFT of size `n` (a power of two), in place, with precomputed twiddles.
pub(crate) struct Fft {
    n: usize,
    cos: Vec<f32>,
    sin: Vec<f32>,
    rev: Vec<u32>,
}

impl Fft {
    pub(crate) fn new(n: usize) -> Fft {
        let bits = n.trailing_zeros();
        let rev = (0..n as u32)
            .map(|i| i.reverse_bits() >> (32 - bits))
            .collect();
        let (cos, sin) = (0..n / 2)
            .map(|k| {
                let a = -2.0 * std::f64::consts::PI * k as f64 / n as f64;
                (a.cos() as f32, a.sin() as f32)
            })
            .unzip();
        Fft { n, cos, sin, rev }
    }

    /// Forward transform (`inverse = false`) or the unscaled inverse.
    pub(crate) fn run(&self, re: &mut [f32], im: &mut [f32], inverse: bool) {
        let n = self.n;
        for (i, &j) in self.rev.iter().enumerate() {
            let j = j as usize;
            if j > i {
                re.swap(i, j);
                im.swap(i, j);
            }
        }
        let sign = if inverse { -1.0 } else { 1.0 };
        let mut size = 2;
        while size <= n {
            let half = size / 2;
            let step = n / size;
            for start in (0..n).step_by(size) {
                for k in 0..half {
                    let (wr, wi) = (self.cos[k * step], sign * self.sin[k * step]);
                    let (a, b) = (start + k, start + k + half);
                    let tr = re[b] * wr - im[b] * wi;
                    let ti = re[b] * wi + im[b] * wr;
                    re[b] = re[a] - tr;
                    im[b] = im[a] - ti;
                    re[a] += tr;
                    im[a] += ti;
                }
            }
            size *= 2;
        }
    }
}

/// Average power per channel of bin `k` of a packed pair spectrum: `(|Z[k]|^2 + |Z[n-k]|^2) / 4` (mono: imaginary input 0, the same formula
/// gives half the power, which the profile scales away since it is measured the same way).
fn bin_power(re: &[f32], im: &[f32], k: usize) -> f32 {
    let n = re.len();
    let m = (n - k) % n;
    (re[k] * re[k] + im[k] * im[k] + re[m] * re[m] + im[m] * im[m]) * 0.25
}

fn process_pair(
    l: &[f32],
    r: Option<&[f32]>,
    rate: u32,
    strength: f32,
) -> (Vec<f32>, Option<Vec<f32>>) {
    let len = l.len();
    let n = frame_len(rate);
    let hop = n / 4;
    let bins = n / 2 + 1;
    let fft = Fft::new(n);
    // sqrt-Hann (periodic): analysis x synthesis = Hann
    let win: Vec<f32> = (0..n)
        .map(|i| (0.5 - 0.5 * (2.0 * PI * i as f32 / n as f32).cos()).sqrt())
        .collect();
    // Frame f covers input [f * hop - (n - hop), ... + n): the first and last samples are covered by a full set of frames.
    let lead = n - hop;
    let frames = (len + lead).div_ceil(hop);
    let (mut re, mut im) = (vec![0.0f32; n], vec![0.0f32; n]);
    let load = |f: usize, re: &mut [f32], im: &mut [f32]| {
        let s = (f * hop) as i64 - lead as i64;
        for i in 0..n {
            let j = s + i as i64;
            let (a, b) = if j >= 0 && (j as usize) < len {
                let j = j as usize;
                (l[j], r.map_or(0.0, |r| r[j]))
            } else {
                (0.0, 0.0)
            };
            re[i] = a * win[i];
            im[i] = b * win[i];
        }
    };

    // 1. Noise profile from up to PROFILE_FRAMES frames spread over the clip.
    let take = frames.min(PROFILE_FRAMES);
    let mut col = vec![0.0f32; take * bins];
    for t in 0..take {
        let f = t * frames / take;
        load(f, &mut re, &mut im);
        fft.run(&mut re, &mut im, false);
        for k in 0..bins {
            col[k * take + t] = bin_power(&re, &im, k);
        }
    }
    let nth = ((take as f32 * PERCENTILE) as usize).min(take - 1);
    let pct: Vec<f32> = (0..bins)
        .map(|k| {
            let c = &mut col[k * take..(k + 1) * take];
            *c.select_nth_unstable_by(nth, |a, b| a.total_cmp(b)).1
        })
        .collect();
    drop(col);
    let mut scratch = Vec::with_capacity(2 * PROFILE_SPREAD + 1);
    let noise: Vec<f32> = (0..bins)
        .map(|k| {
            scratch.clear();
            scratch.extend_from_slice(
                &pct[k.saturating_sub(PROFILE_SPREAD)..(k + PROFILE_SPREAD + 1).min(bins)],
            );
            let mid = scratch.len() / 2;
            *scratch.select_nth_unstable_by(mid, |a, b| a.total_cmp(b)).1 * PERCENTILE_TO_MEAN
        })
        .collect();

    // 2. Gate every frame and overlap-add.
    let floor = 10f32.powf(-MAX_REDUCTION_DB * strength / 20.0);
    let over = 1.0 + 1.5 * strength;
    let mut acc_l = vec![0.0f32; len];
    let mut acc_r = vec![0.0f32; if r.is_some() { len } else { 0 }];
    let mut norm = vec![0.0f32; len];
    let mut mask = vec![1.0f32; bins];
    let mut raw = vec![0.0f32; bins];
    for f in 0..frames {
        load(f, &mut re, &mut im);
        fft.run(&mut re, &mut im, false);
        for k in 0..bins {
            let p = bin_power(&re, &im, k);
            let g = if p > 0.0 {
                (1.0 - over * noise[k] / p).max(0.0).sqrt()
            } else {
                0.0
            };
            raw[k] = g.max(floor);
        }
        for k in 0..bins {
            let lo = raw[k.saturating_sub(1)];
            let hi = raw[(k + 1).min(bins - 1)];
            let g = 0.25 * lo + 0.5 * raw[k] + 0.25 * hi;
            mask[k] = g.max(mask[k] * MASK_FALL).clamp(floor, 1.0);
        }
        for k in 0..n {
            let g = mask[if k < bins { k } else { n - k }];
            re[k] *= g;
            im[k] *= g;
        }
        fft.run(&mut re, &mut im, true);
        let s = (f * hop) as i64 - lead as i64;
        let scale = 1.0 / n as f32;
        for i in 0..n {
            let j = s + i as i64;
            if j < 0 || j as usize >= len {
                continue;
            }
            let j = j as usize;
            acc_l[j] += re[i] * scale * win[i];
            if r.is_some() {
                acc_r[j] += im[i] * scale * win[i];
            }
            norm[j] += win[i] * win[i];
        }
    }
    for j in 0..len {
        let w = norm[j];
        let inv = if w > 1e-6 { 1.0 / w } else { 0.0 };
        acc_l[j] *= inv;
        if r.is_some() {
            acc_r[j] *= inv;
        }
    }
    (acc_l, r.map(|_| acc_r))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Deterministic white noise (xorshift + Box-Muller), RMS `rms`.
    fn noise(len: usize, rms: f32, seed: u64) -> Vec<f32> {
        let mut x = seed.max(1);
        let mut next = || {
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            ((x >> 11) as f64 + 0.5) / (1u64 << 53) as f64
        };
        (0..len)
            .map(|_| {
                let (u, v) = (next(), next());
                ((-2.0 * u.ln()).sqrt() * (2.0 * std::f64::consts::PI * v).cos()) as f32 * rms
            })
            .collect()
    }

    fn tone(len: usize, rate: u32, hz: f32, amp: f32) -> Vec<f32> {
        (0..len)
            .map(|i| amp * (2.0 * PI * hz * i as f32 / rate as f32).sin())
            .collect()
    }

    /// Least-squares fit of a sine at `hz` over `x`: (amplitude, RMS of what is left).
    fn fit(x: &[f32], rate: u32, hz: f32) -> (f32, f32) {
        let w = 2.0 * std::f64::consts::PI * f64::from(hz) / f64::from(rate);
        let (mut ss, mut sc, mut cc, mut xs, mut xc) = (0.0, 0.0, 0.0, 0.0, 0.0);
        for (i, &v) in x.iter().enumerate() {
            let (s, c) = ((w * i as f64).sin(), (w * i as f64).cos());
            ss += s * s;
            sc += s * c;
            cc += c * c;
            xs += f64::from(v) * s;
            xc += f64::from(v) * c;
        }
        let det = ss * cc - sc * sc;
        let a = (xs * cc - xc * sc) / det;
        let b = (xc * ss - xs * sc) / det;
        let mut res = 0.0;
        for (i, &v) in x.iter().enumerate() {
            let (s, c) = ((w * i as f64).sin(), (w * i as f64).cos());
            let e = f64::from(v) - a * s - b * c;
            res += e * e;
        }
        (
            (a * a + b * b).sqrt() as f32,
            (res / x.len() as f64).sqrt() as f32,
        )
    }

    fn db(x: f32) -> f32 {
        20.0 * x.log10()
    }

    /// The acceptance fixture: a 1 kHz tone at -12 dBFS under white noise at -40 dBFS RMS, 4 s of stereo at 48 kHz.
    fn fixture() -> (Vec<f32>, Vec<f32>) {
        let (len, rate) = (4 * 48_000, 48_000);
        let t = tone(len, rate, 1_000.0, 0.25);
        let l: Vec<f32> = t
            .iter()
            .zip(noise(len, 0.01, 1))
            .map(|(a, b)| a + b)
            .collect();
        let r: Vec<f32> = t
            .iter()
            .zip(noise(len, 0.01, 2))
            .map(|(a, b)| a + b)
            .collect();
        (l, r)
    }

    #[test]
    fn full_strength_drops_the_noise_floor_by_10_db_and_keeps_the_tone_within_1_db() {
        let (l, r) = fixture();
        let out = denoise(&[&l, &r], 48_000, 1.0);
        assert_eq!(out.len(), 2);
        for (inp, o) in [(&l, &out[0]), (&r, &out[1])] {
            assert_eq!(o.len(), inp.len());
            // the middle (no edge effects): 0.5 s .. 3.5 s
            let span = 24_000..168_000;
            let (a_in, n_in) = fit(&inp[span.clone()], 48_000, 1_000.0);
            let (a_out, n_out) = fit(&o[span], 48_000, 1_000.0);
            let drop = db(n_in) - db(n_out);
            let tone = db(a_out) - db(a_in);
            eprintln!(
                "noise floor {:.1} -> {:.1} dBFS (drop {drop:.1} dB), tone {tone:+.2} dB",
                db(n_in),
                db(n_out)
            );
            assert!(drop >= 10.0, "noise floor drop {drop} dB");
            assert!(tone.abs() <= 1.0, "tone moved {tone} dB");
        }
    }

    #[test]
    fn strength_scales_the_reduction_and_zero_is_the_input() {
        let (l, r) = fixture();
        assert_eq!(denoise(&[&l, &r], 48_000, 0.0), vec![l.clone(), r.clone()]);
        assert_eq!(
            denoise(&[&l, &r], 48_000, f32::NAN),
            vec![l.clone(), r.clone()]
        );
        let floor = |s: f32| {
            let o = denoise(&[&l, &r], 48_000, s);
            db(fit(&o[0][24_000..168_000], 48_000, 1_000.0).1)
        };
        let (half, full) = (floor(0.5), floor(1.0));
        let raw = db(fit(&l[24_000..168_000], 48_000, 1_000.0).1);
        assert!(
            raw - half > 3.0,
            "half strength does something: {raw} -> {half}"
        );
        assert!(
            half - full > 3.0,
            "full strength does more: {half} -> {full}"
        );
    }

    #[test]
    fn mono_and_44_1_khz_work_and_silence_stays_silent() {
        let len = 3 * 44_100;
        let t = tone(len, 44_100, 440.0, 0.3);
        let x: Vec<f32> = t
            .iter()
            .zip(noise(len, 0.01, 3))
            .map(|(a, b)| a + b)
            .collect();
        let out = denoise(&[&x], 44_100, 1.0);
        assert_eq!(out.len(), 1);
        let span = 22_050..110_250;
        let (a_in, n_in) = fit(&x[span.clone()], 44_100, 440.0);
        let (a_out, n_out) = fit(&out[0][span], 44_100, 440.0);
        assert!(db(n_in) - db(n_out) >= 10.0);
        assert!((db(a_out) - db(a_in)).abs() <= 1.0);
        let quiet = vec![0.0f32; 10_000];
        assert!(denoise(&[&quiet, &quiet], 48_000, 1.0)
            .iter()
            .all(|c| c.iter().all(|&v| v == 0.0)));
        // shorter than one frame and empty
        let short = noise(300, 0.1, 4);
        assert_eq!(denoise(&[&short], 48_000, 1.0)[0].len(), 300);
        assert_eq!(denoise(&[&[][..]], 48_000, 1.0), vec![Vec::<f32>::new()]);
    }

    #[test]
    fn a_loud_voice_like_signal_passes_where_the_noise_is_gated() {
        // bursts of a 220 Hz tone with harmonics (on 0.5 s, off 0.5 s) over noise: during the bursts the level stays, between them it drops
        let (len, rate) = (4 * 48_000, 48_000);
        let n = noise(len, 0.01, 5);
        let x: Vec<f32> = (0..len)
            .map(|i| {
                let on = (i / 24_000) % 2 == 0;
                let t = i as f32 / rate as f32;
                let v = if on {
                    0.2 * (2.0 * PI * 220.0 * t).sin() + 0.1 * (2.0 * PI * 440.0 * t).sin()
                } else {
                    0.0
                };
                v + n[i]
            })
            .collect();
        let out = denoise(&[&x], rate, 1.0);
        let rms = |s: &[f32]| (s.iter().map(|v| v * v).sum::<f32>() / s.len() as f32).sqrt();
        // a burst (skip its edges) keeps its level; a pause loses the noise
        let burst = 48_000 + 4_000..72_000 - 4_000;
        let pause = 72_000 + 6_000..96_000 - 4_000;
        assert!((db(rms(&out[0][burst.clone()])) - db(rms(&x[burst]))).abs() < 1.0);
        assert!(db(rms(&x[pause.clone()])) - db(rms(&out[0][pause])) >= 10.0);
    }

    #[test]
    fn the_fft_round_trips() {
        let fft = Fft::new(64);
        let x: Vec<f32> = noise(64, 1.0, 9);
        let (mut re, mut im) = (x.clone(), vec![0.0; 64]);
        fft.run(&mut re, &mut im, false);
        // bin 0 is the sum
        assert!((re[0] - x.iter().sum::<f32>()).abs() < 1e-3);
        fft.run(&mut re, &mut im, true);
        for (a, b) in re.iter().zip(&x) {
            assert!((a / 64.0 - b).abs() < 1e-5);
        }
        assert!(im.iter().all(|v| (v / 64.0).abs() < 1e-5));
    }
}
