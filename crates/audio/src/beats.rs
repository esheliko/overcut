//! Beat detection (M3 T3-03, AU-08, `docs/features/markers.md` "Beat markers"): the classic onset / tempo / beat-phase pipeline.
//!
//! 1. **Onset strength**: log-compressed magnitude spectra (Hann window of ~46 ms, hop of 1/8 window), spectral flux (the sum of each bin's
//!    rise since the previous frame), the local mean taken away and the result half-wave rectified.
//! 2. **Tempo**: the autocorrelation of the onset strength, scored as a comb (the period and its multiples, so a steady pulse beats a
//!    one-off echo) with a mild preference for ~120 BPM; when twice that tempo is about as strong (every off-beat has an onset too: a click
//!    track at 174 also looks like 87) the faster one is taken. The period is then refined to a fraction of a frame.
//! 3. **Beat phase**: dynamic programming over the onset strength (Ellis 2007): each beat is placed on an onset while the gap to the
//!    previous beat stays close to the period, so the beats follow small drifts. Each beat is then moved to its onset peak (parabolic
//!    interpolation), and the tempo reported is the least-squares slope of the beat times.
//!
//! Pure, allocation per call only, mono in (the host downmixes, `BEAT_RATE` is enough). Golden tests: synthetic click tracks and a
//! rendered drum + bass + chords loop with a known tempo.

use crate::denoise::Fft;

/// Rate the hosts mix a clip down to before detection (Hz): onsets need no more, and it keeps a 3 min song at ~2 M samples.
pub const BEAT_RATE: u32 = 11_025;
/// Slowest and fastest tempo reported (BPM). A slower song reports its double time, a faster one its half time.
pub const MIN_BPM: f64 = 60.0;
pub const MAX_BPM: f64 = 200.0;
/// Fewer seconds than this of sound give no beats (no tempo can be trusted).
pub const MIN_SECONDS: f64 = 3.0;

/// What `detect` found: the tempo and every beat, in seconds from the start of the samples given. Empty when there is no steady pulse.
#[derive(Clone, Debug, PartialEq)]
pub struct BeatGrid {
    pub bpm: f64,
    pub beats: Vec<f64>,
}

impl BeatGrid {
    pub fn none() -> BeatGrid {
        BeatGrid {
            bpm: 0.0,
            beats: Vec::new(),
        }
    }
}

/// Window length (power of two near 46 ms) and hop (1/8 of it) at `rate`.
fn frame_sizes(rate: u32) -> (usize, usize) {
    let target = f64::from(rate.max(1)) * 0.046;
    let mut n = 64usize;
    while (n as f64) * 1.414 < target {
        n *= 2;
    }
    (n, n / 8)
}

/// The onset strength, one value per hop. Value `i` belongs to time `(i * hop + ONSET_LAG * n) / rate` (see `onset_time`).
fn onset_strength(mono: &[f32], rate: u32) -> (Vec<f32>, usize, usize) {
    let (n, hop) = frame_sizes(rate);
    if mono.len() < n {
        return (Vec::new(), n, hop);
    }
    let frames = (mono.len() - n) / hop + 1;
    let fft = Fft::new(n);
    let win: Vec<f32> = (0..n)
        .map(|i| (0.5 - 0.5 * (2.0 * std::f64::consts::PI * i as f64 / n as f64).cos()) as f32)
        .collect();
    let bins = n / 2;
    let scale = 4.0 / n as f32;
    let (mut re, mut im) = (vec![0f32; n], vec![0f32; n]);
    let mut prev = vec![0f32; bins];
    let mut cur = vec![0f32; bins];
    let mut flux = Vec::with_capacity(frames);
    for f in 0..frames {
        let s = &mono[f * hop..f * hop + n];
        for i in 0..n {
            re[i] = s[i] * win[i];
            im[i] = 0.0;
        }
        fft.run(&mut re, &mut im, false);
        let mut sum = 0f32;
        for k in 1..bins {
            let m = (re[k] * re[k] + im[k] * im[k]).sqrt() * scale;
            cur[k] = (1.0 + 100.0 * m).ln();
            if f > 0 {
                sum += (cur[k] - prev[k]).max(0.0);
            }
        }
        std::mem::swap(&mut prev, &mut cur);
        flux.push(sum);
    }
    // Take away the local mean (about 0.4 s around each frame) and keep the rises.
    let half = ((0.2 * f64::from(rate)) / hop as f64).round().max(1.0) as usize;
    let mut prefix = vec![0f64; flux.len() + 1];
    for (i, v) in flux.iter().enumerate() {
        prefix[i + 1] = prefix[i] + f64::from(*v);
    }
    let out: Vec<f32> = (0..flux.len())
        .map(|i| {
            let a = i.saturating_sub(half);
            let b = (i + half + 1).min(flux.len());
            let mean = (prefix[b] - prefix[a]) / (b - a) as f64;
            (f64::from(flux[i]) - mean).max(0.0) as f32
        })
        .collect();
    (out, n, hop)
}

/// Where in the window an onset shows up as the flux peak, as a fraction of the window (measured on clicks: the rise is steepest a
/// little after the window's first quarter). Subtracted so a beat time is the click's own time.
const ONSET_LAG: f64 = 0.70;

fn onset_time(frame: f64, n: usize, hop: usize, rate: u32) -> f64 {
    (frame * hop as f64 + ONSET_LAG * n as f64) / f64::from(rate)
}

/// The value of `x` at fractional index `at` (linear interpolation, 0 outside).
fn lerp(x: &[f64], at: f64) -> f64 {
    if at < 0.0 {
        return 0.0;
    }
    let i = at.floor() as usize;
    if i + 1 >= x.len() {
        return x.get(i).copied().unwrap_or(0.0);
    }
    let t = at - i as f64;
    x[i] * (1.0 - t) + x[i + 1] * t
}

/// The beat period in frames (fractional), or None when there is no pulse.
fn tempo_period(env: &[f32], hop: usize, rate: u32) -> Option<f64> {
    let fps = f64::from(rate) / hop as f64;
    let min_lag = (fps * 60.0 / MAX_BPM).floor().max(1.0) as usize;
    let max_lag = (fps * 60.0 / MIN_BPM).ceil() as usize;
    let combs = 4usize;
    let reach = max_lag * combs + 2;
    if env.len() < reach.min(env.len()) || env.len() < max_lag * 2 {
        return None;
    }
    let mean = env.iter().map(|v| f64::from(*v)).sum::<f64>() / env.len() as f64;
    let e: Vec<f64> = env.iter().map(|v| f64::from(*v) - mean).collect();
    let lags = reach.min(e.len() - 1);
    let mut ac = vec![0f64; lags + 1];
    for (lag, slot) in ac.iter_mut().enumerate() {
        let mut s = 0.0;
        for i in lag..e.len() {
            s += e[i] * e[i - lag];
        }
        // Unbiased, so the comb's far multiples count as much as the near ones.
        *slot = s / (e.len() - lag) as f64;
    }
    if ac[0] <= 0.0 {
        return None;
    }
    let comb = |p: f64| -> f64 {
        (1..=combs).map(|k| lerp(&ac, p * k as f64)).sum::<f64>() / combs as f64
    };
    let prior = |p: f64| -> f64 {
        let bpm = 60.0 * fps / p;
        let z = (bpm / 120.0).log2();
        (-0.5 * z * z).exp()
    };
    let mut best = (0.0f64, 0usize);
    for lag in min_lag..=max_lag {
        let s = comb(lag as f64) * prior(lag as f64);
        if s > best.0 {
            best = (s, lag);
        }
    }
    if best.0 <= 0.0 {
        return None;
    }
    let mut p = refine(&comb, best.1 as f64);
    // Double time when its pulse is about as strong (the off-beats carry onsets too) and still in range.
    let half = p / 2.0;
    if 60.0 * fps / half <= MAX_BPM && comb(half) >= 0.8 * comb(p) {
        p = refine(&comb, half);
    }
    // A pulse much weaker than the onsets' own energy is noise, not a beat.
    if comb(p) < 0.05 * ac[0] {
        return None;
    }
    Some(p)
}

/// The fractional period near `p` (±1 frame, 1/50 steps) with the strongest comb.
fn refine(comb: &impl Fn(f64) -> f64, p: f64) -> f64 {
    let mut best = (comb(p), p);
    for i in -50..=50 {
        let q = p + f64::from(i) / 50.0;
        if q < 1.0 {
            continue;
        }
        let s = comb(q);
        if s > best.0 {
            best = (s, q);
        }
    }
    best.1
}

/// Beat frames by dynamic programming (Ellis 2007): the best path of onsets whose gaps stay near `period`.
fn track(env: &[f32], period: f64) -> Vec<usize> {
    const TIGHTNESS: f64 = 100.0;
    let n = env.len();
    let peak = env.iter().copied().fold(0f32, f32::max);
    if n == 0 || peak <= 0.0 {
        return Vec::new();
    }
    let local: Vec<f64> = env.iter().map(|v| f64::from(*v / peak)).collect();
    let mut score = vec![0f64; n];
    let mut back = vec![usize::MAX; n];
    let lo = (period * 2.0).round() as usize;
    let hi = (period / 2.0).round().max(1.0) as usize;
    for t in 0..n {
        let mut best = f64::NEG_INFINITY;
        let mut from = usize::MAX;
        if t >= hi {
            let start = t.saturating_sub(lo);
            for (tau, prev) in score.iter().enumerate().take(t - hi + 1).skip(start) {
                let gap = (t - tau) as f64 / period;
                let s = prev - TIGHTNESS * gap.ln().powi(2);
                if s > best {
                    best = s;
                    from = tau;
                }
            }
        }
        if from != usize::MAX && best > 0.0 {
            score[t] = local[t] + best;
            back[t] = from;
        } else {
            score[t] = local[t];
        }
    }
    // End on the best score in the last period, then walk back.
    let tail = n.saturating_sub(period.ceil() as usize);
    let mut t = (tail..n)
        .max_by(|a, b| score[*a].total_cmp(&score[*b]))
        .unwrap_or(n - 1);
    let mut beats = vec![t];
    while back[t] != usize::MAX {
        t = back[t];
        beats.push(t);
    }
    beats.reverse();
    // Leading and trailing beats placed in silence are not beats.
    let floor = 0.1;
    let first = local.iter().position(|v| *v > floor).unwrap_or(0);
    let last = local.iter().rposition(|v| *v > floor).unwrap_or(n - 1);
    let slack = (period / 2.0) as usize;
    beats.retain(|b| *b + slack >= first && *b <= last + slack);
    beats
}

/// `frame` moved to the onset peak within ±2 frames, with a parabolic fit for the fraction.
fn peak_of(env: &[f32], frame: usize) -> f64 {
    let a = frame.saturating_sub(2);
    let b = (frame + 2).min(env.len() - 1);
    let mut m = frame;
    for i in a..=b {
        if env[i] > env[m] {
            m = i;
        }
    }
    if m == 0 || m + 1 >= env.len() {
        return m as f64;
    }
    let (y0, y1, y2) = (
        f64::from(env[m - 1]),
        f64::from(env[m]),
        f64::from(env[m + 1]),
    );
    let d = y0 - 2.0 * y1 + y2;
    if d.abs() < 1e-12 {
        return m as f64;
    }
    m as f64 + (0.5 * (y0 - y2) / d).clamp(-0.5, 0.5)
}

/// The tempo and beats of `mono` at `rate` (any rate; `BEAT_RATE` is plenty). Fewer than `MIN_SECONDS`, silence or no steady pulse give
/// `BeatGrid::none()`.
pub fn detect(mono: &[f32], rate: u32) -> BeatGrid {
    if rate == 0 || (mono.len() as f64) < MIN_SECONDS * f64::from(rate) {
        return BeatGrid::none();
    }
    let (env, n, hop) = onset_strength(mono, rate);
    let Some(period) = tempo_period(&env, hop, rate) else {
        return BeatGrid::none();
    };
    let frames = track(&env, period);
    if frames.len() < 2 {
        return BeatGrid::none();
    }
    let beats: Vec<f64> = frames
        .iter()
        .map(|f| onset_time(peak_of(&env, *f), n, hop, rate).max(0.0))
        .collect();
    let fps = f64::from(rate) / hop as f64;
    let bpm = slope_bpm(&beats).unwrap_or(60.0 * fps / period);
    BeatGrid { bpm, beats }
}

/// The least-squares tempo of `beats` (one beat apart each), or None for fewer than 4.
fn slope_bpm(beats: &[f64]) -> Option<f64> {
    let n = beats.len();
    if n < 4 {
        return None;
    }
    let mx = (n - 1) as f64 / 2.0;
    let my = beats.iter().sum::<f64>() / n as f64;
    let (mut sxy, mut sxx) = (0.0, 0.0);
    for (i, y) in beats.iter().enumerate() {
        let dx = i as f64 - mx;
        sxy += dx * (y - my);
        sxx += dx * dx;
    }
    let slope = sxy / sxx;
    (slope > 0.0).then_some(60.0 / slope)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A click track: a 5 ms decaying 2 kHz burst on every beat from `start`, with a little noise under it.
    fn clicks(bpm: f64, secs: f64, start: f64, rate: u32) -> Vec<f32> {
        let len = (secs * f64::from(rate)) as usize;
        let mut out = vec![0f32; len];
        let mut seed = 12345u32;
        for v in out.iter_mut() {
            seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            *v = ((seed >> 9) as f32 / (1u32 << 23) as f32 - 0.5) * 0.002;
        }
        let period = 60.0 / bpm;
        let mut t = start;
        while t < secs {
            let at = (t * f64::from(rate)).round() as usize;
            for i in 0..(0.03 * f64::from(rate)) as usize {
                if at + i >= len {
                    break;
                }
                let x = i as f64 / f64::from(rate);
                out[at + i] +=
                    (0.8 * (-x / 0.005).exp() * (2.0 * std::f64::consts::PI * 2000.0 * x).sin())
                        as f32;
            }
            t += period;
        }
        out
    }

    fn check_clicks(bpm: f64, rate: u32) {
        let start = 0.137;
        let g = detect(&clicks(bpm, 30.0, start, rate), rate);
        assert!(
            (g.bpm - bpm).abs() < 1.0,
            "{bpm} BPM at {rate} Hz: found {}",
            g.bpm
        );
        let period = 60.0 / bpm;
        let expected = ((30.0 - start) / period).floor() as usize;
        assert!(
            g.beats.len() + 2 >= expected,
            "{bpm}: {} beats, expected about {expected}",
            g.beats.len()
        );
        for b in &g.beats {
            let k = ((b - start) / period).round();
            let err = (b - (start + k * period)).abs();
            assert!(
                err < 0.020,
                "{bpm} BPM: beat at {b:.4} is {:.1} ms off the grid",
                err * 1000.0
            );
        }
    }

    #[test]
    fn click_tracks_give_their_tempo_and_beats() {
        for bpm in [90.0, 120.0, 128.0, 174.0] {
            check_clicks(bpm, BEAT_RATE);
        }
    }

    /// A rendered band loop: kick on 1 and 3, snare on 2 and 4, closed hats on every eighth, a bass note per beat and a sustained chord
    /// per bar, each hit up to 6 ms early or late (a drummer, not a sequencer), with room noise under it.
    pub(crate) fn band(bpm: f64, secs: f64, rate: u32) -> Vec<f32> {
        use std::f64::consts::PI;
        let r = f64::from(rate);
        let len = (secs * r) as usize;
        let mut out = vec![0f64; len];
        let mut seed = 99u32;
        let mut rnd = move || {
            seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            f64::from(seed >> 8) / f64::from(1u32 << 24) - 0.5
        };
        let beat = 60.0 / bpm;
        let bass = [55.0, 55.0, 65.4, 73.4, 49.0, 49.0, 61.7, 65.4];
        let chords = [[220.0, 261.6, 329.6], [196.0, 246.9, 293.7]];
        let mut b = 0usize;
        while (b as f64) * beat < secs {
            let t0 = b as f64 * beat;
            let hit = |at: f64, dur: f64, f: &mut dyn FnMut(f64) -> f64, out: &mut Vec<f64>| {
                let s = (at * r).max(0.0) as usize;
                for i in 0..(dur * r) as usize {
                    if s + i < len {
                        out[s + i] += f(i as f64 / r);
                    }
                }
            };
            let j = rnd() * 0.012;
            if b % 2 == 0 {
                hit(
                    t0 + j,
                    0.3,
                    &mut |x| {
                        0.9 * (-x / 0.08).exp()
                            * (2.0 * PI * (50.0 + 90.0 * (-x / 0.02).exp()) * x).sin()
                    },
                    &mut out,
                );
            } else {
                let mut n = 4242u32;
                hit(
                    t0 + j,
                    0.2,
                    &mut |x| {
                        n = n.wrapping_mul(1_103_515_245).wrapping_add(12_345);
                        0.5 * (-x / 0.05).exp() * (f64::from(n >> 9) / f64::from(1u32 << 22) - 1.0)
                            + 0.3 * (-x / 0.04).exp() * (2.0 * PI * 190.0 * x).sin()
                    },
                    &mut out,
                );
            }
            for e in 0..2 {
                let mut n = 777u32 + e;
                hit(
                    t0 + e as f64 * beat / 2.0 + rnd() * 0.012,
                    0.04,
                    &mut |x| {
                        n = n.wrapping_mul(1_103_515_245).wrapping_add(12_345);
                        let w = f64::from(n >> 9) / f64::from(1u32 << 22) - 1.0;
                        0.12 * (-x / 0.01).exp() * w
                    },
                    &mut out,
                );
            }
            let hz = bass[b % bass.len()];
            hit(
                t0 + rnd() * 0.012,
                beat * 0.9,
                &mut |x| 0.35 * (-x / 0.4).exp() * (2.0 * PI * hz * x).sin(),
                &mut out,
            );
            if b % 4 == 0 {
                let ch = chords[(b / 4) % 2];
                hit(
                    t0,
                    beat * 4.0,
                    &mut |x| {
                        ch.iter()
                            .map(|h| 0.06 * (2.0 * PI * h * x).sin())
                            .sum::<f64>()
                            * (1.0 - (-x / 0.05).exp())
                    },
                    &mut out,
                );
            }
            b += 1;
        }
        out.iter()
            .map(|v| (v * 0.6 + rnd() * 0.004) as f32)
            .collect()
    }

    #[test]
    fn a_band_loop_gives_its_tempo_and_beats() {
        for bpm in [96.0, 140.0] {
            let g = detect(&band(bpm, 40.0, BEAT_RATE), BEAT_RATE);
            assert!((g.bpm - bpm).abs() < 1.0, "band at {bpm}: found {}", g.bpm);
            let period = 60.0 / bpm;
            let off: Vec<f64> = g
                .beats
                .iter()
                .map(|b| (b - (b / period).round() * period).abs())
                .collect();
            let worst = off.iter().copied().fold(0.0, f64::max);
            assert!(
                worst < 0.030,
                "band at {bpm}: a beat {:.1} ms off",
                worst * 1000.0
            );
            assert!(
                g.beats.len() as f64 >= 40.0 / period - 3.0,
                "band at {bpm}: {} beats",
                g.beats.len()
            );
        }
    }

    #[test]
    fn three_minutes_is_quick() {
        let s = band(120.0, 180.0, BEAT_RATE);
        let t = std::time::Instant::now();
        let g = detect(&s, BEAT_RATE);
        let ms = t.elapsed().as_secs_f64() * 1000.0;
        eprintln!(
            "beat detection, 3 min at {BEAT_RATE} Hz: {ms:.0} ms, {:.2} BPM, {} beats",
            g.bpm,
            g.beats.len()
        );
        assert!((g.bpm - 120.0).abs() < 1.0);
    }

    #[test]
    fn the_rate_does_not_matter() {
        check_clicks(120.0, 48_000);
        check_clicks(174.0, 22_050);
    }

    #[test]
    fn silence_noise_and_short_input_give_no_beats() {
        assert_eq!(detect(&[], BEAT_RATE), BeatGrid::none());
        assert_eq!(
            detect(&vec![0.0; BEAT_RATE as usize * 10], BEAT_RATE),
            BeatGrid::none()
        );
        assert_eq!(
            detect(&clicks(120.0, 2.0, 0.0, BEAT_RATE), BEAT_RATE),
            BeatGrid::none()
        );
        let mut seed = 7u32;
        let noise: Vec<f32> = (0..BEAT_RATE as usize * 10)
            .map(|_| {
                seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                (seed >> 9) as f32 / (1u32 << 23) as f32 - 0.5
            })
            .collect();
        assert!(
            detect(&noise, BEAT_RATE).beats.len() < 4,
            "steady noise has no pulse"
        );
    }

    #[test]
    fn a_clip_that_starts_late_has_no_beats_in_its_silence() {
        let mut s = vec![0f32; BEAT_RATE as usize * 5];
        s.extend(clicks(120.0, 20.0, 0.0, BEAT_RATE));
        let g = detect(&s, BEAT_RATE);
        assert!(g.beats[0] > 4.7, "first beat at {}", g.beats[0]);
        assert!((g.bpm - 120.0).abs() < 1.0);
    }
}
