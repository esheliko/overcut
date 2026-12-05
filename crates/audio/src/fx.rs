//! Sound presets (M3 T2-03, `docs/features/clip-audio.md`): classic EQ and dynamics, own code, no third-party DSP.
//!
//! A preset is a fixed chain of stages, run over a clip's whole source window once (like `denoise` and the stretch), so preview and
//! export read the same samples:
//! - **EQ**: biquads from the RBJ "Audio EQ Cookbook" (high-pass, peaking, shelves), transposed direct form II with `f64` state. The
//!   amount scales every band's gain in dB, so the response at any amount is exactly the designed one ([`Chain::magnitude_db`]).
//! - **Notch**: `x - a * bandpass(x)` with the cookbook's constant 0 dB band-pass. At `a = 1` that is the cookbook notch (a zero on the
//!   unit circle: no 50 Hz left at all); in between the depth at the centre is `20 log10(1 - a)` and the phase matches the dry signal.
//! - **Compressor**: feed-forward, hard knee. The level is the mean square smoothed over `DETECT_MS`, plus 3 dB so that a sine reads its
//!   peak (a full-scale sine = 0 dBFS); stereo channels share the louder level (the image does not move). Above `threshold` the
//!   output level is `threshold + (level - threshold) / ratio`; the gain reduction follows with an attack and a release, and the
//!   makeup gain comes on top. The amount moves the ratio towards 1 and scales the makeup.
//! - **Gate**: the same level detector. It opens when the level rises above `open_db` and closes only after it falls below
//!   `open_db - hysteresis_db` and stays there for `hold_ms` (so a level between the two never chatters). Closed, the gain falls to
//!   `range_db * amount` over the release; it reopens over the attack.
//!
//! All gains are applied per sample; nothing allocates past the output buffers. Amount 0 (or NaN) returns the input unchanged.

use app_model::{AudioFx, AudioPreset};
use std::f64::consts::PI;

/// Mean-square smoothing of the dynamics detectors (ms).
const DETECT_MS: f64 = 5.0;
/// A level that means silence (dBFS).
const FLOOR_DB: f64 = -120.0;

/// One cookbook filter.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Filter {
    HighPass {
        hz: f64,
        q: f64,
    },
    Peak {
        hz: f64,
        q: f64,
        db: f64,
    },
    LowShelf {
        hz: f64,
        db: f64,
    },
    HighShelf {
        hz: f64,
        db: f64,
    },
    /// `depth` 0..=1: 1 = a full notch.
    Notch {
        hz: f64,
        q: f64,
        depth: f64,
    },
}

/// Feed-forward compressor settings.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Compressor {
    pub threshold_db: f64,
    pub ratio: f64,
    pub attack_ms: f64,
    pub release_ms: f64,
    pub makeup_db: f64,
}

/// Noise gate settings.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Gate {
    pub open_db: f64,
    pub hysteresis_db: f64,
    pub hold_ms: f64,
    pub attack_ms: f64,
    pub release_ms: f64,
    /// Attenuation while closed (negative dB).
    pub range_db: f64,
}

/// A preset at a given amount: EQ first, then the gate, then the compressor.
#[derive(Clone, Debug, PartialEq, Default)]
pub struct Chain {
    pub eq: Vec<Filter>,
    pub gate: Option<Gate>,
    pub compressor: Option<Compressor>,
}

const HUM: [f64; 6] = [50.0, 60.0, 100.0, 120.0, 150.0, 180.0];

impl Chain {
    /// The stages of `preset` at `amount` (`0..=1`, clamped; NaN = 0).
    pub fn of(preset: AudioPreset, amount: f32) -> Chain {
        let a = if amount.is_nan() {
            0.0
        } else {
            f64::from(amount.clamp(0.0, 1.0))
        };
        let comp = |threshold_db, ratio: f64, attack_ms, release_ms, makeup_db: f64| Compressor {
            threshold_db,
            ratio: 1.0 + (ratio - 1.0) * a,
            attack_ms,
            release_ms,
            makeup_db: makeup_db * a,
        };
        match preset {
            AudioPreset::VoiceClarity => Chain {
                eq: vec![
                    Filter::HighPass { hz: 80.0, q: 0.707 },
                    Filter::Peak {
                        hz: 300.0,
                        q: 1.0,
                        db: -3.0 * a,
                    },
                    Filter::Peak {
                        hz: 3_000.0,
                        q: 1.0,
                        db: 4.0 * a,
                    },
                    Filter::HighShelf {
                        hz: 10_000.0,
                        db: 2.0 * a,
                    },
                ],
                ..Default::default()
            },
            AudioPreset::WarmVoice => Chain {
                eq: vec![
                    Filter::HighPass { hz: 60.0, q: 0.707 },
                    Filter::LowShelf {
                        hz: 200.0,
                        db: 3.0 * a,
                    },
                    Filter::HighShelf {
                        hz: 8_000.0,
                        db: -3.0 * a,
                    },
                ],
                compressor: Some(comp(-20.0, 2.0, 10.0, 150.0, 2.0)),
                ..Default::default()
            },
            AudioPreset::Podcast => Chain {
                eq: vec![
                    Filter::HighPass { hz: 80.0, q: 0.707 },
                    Filter::Peak {
                        hz: 3_000.0,
                        q: 1.0,
                        db: 3.0 * a,
                    },
                ],
                compressor: Some(comp(-24.0, 4.0, 5.0, 120.0, 8.0)),
                ..Default::default()
            },
            AudioPreset::MusicBed => Chain {
                eq: vec![
                    Filter::HighPass { hz: 35.0, q: 0.707 },
                    Filter::Peak {
                        hz: 2_500.0,
                        q: 0.8,
                        db: -4.0 * a,
                    },
                ],
                compressor: Some(comp(-18.0, 2.0, 20.0, 250.0, 1.0)),
                ..Default::default()
            },
            AudioPreset::RemoveHum => Chain {
                eq: HUM
                    .iter()
                    .map(|&hz| Filter::Notch {
                        hz,
                        q: 10.0,
                        depth: a,
                    })
                    .collect(),
                ..Default::default()
            },
            AudioPreset::Gate => Chain {
                gate: Some(Gate {
                    open_db: -45.0,
                    hysteresis_db: 6.0,
                    hold_ms: 50.0,
                    attack_ms: 2.0,
                    release_ms: 100.0,
                    range_db: -40.0 * a,
                }),
                ..Default::default()
            },
        }
    }

    /// The EQ's designed magnitude at `hz` (dB), from the filters' transfer functions at `rate`.
    pub fn magnitude_db(&self, hz: f64, rate: u32) -> f64 {
        self.eq
            .iter()
            .map(|f| Biquad::design(*f, rate).magnitude_db(hz, rate))
            .sum()
    }
}

/// Normalised biquad coefficients (`a0 = 1`) and the state of one channel.
#[derive(Clone, Copy, Debug, Default)]
struct Biquad {
    b0: f64,
    b1: f64,
    b2: f64,
    a1: f64,
    a2: f64,
    z1: f64,
    z2: f64,
}

impl Biquad {
    fn design(f: Filter, rate: u32) -> Biquad {
        let fs = f64::from(rate.max(1));
        let hz = match f {
            Filter::HighPass { hz, .. }
            | Filter::Peak { hz, .. }
            | Filter::LowShelf { hz, .. }
            | Filter::HighShelf { hz, .. }
            | Filter::Notch { hz, .. } => hz.min(fs * 0.49),
        };
        let w = 2.0 * PI * hz / fs;
        let (sin, cos) = w.sin_cos();
        let (b0, b1, b2, a0, a1, a2) = match f {
            Filter::HighPass { q, .. } => {
                let al = sin / (2.0 * q);
                (
                    (1.0 + cos) / 2.0,
                    -(1.0 + cos),
                    (1.0 + cos) / 2.0,
                    1.0 + al,
                    -2.0 * cos,
                    1.0 - al,
                )
            }
            Filter::Peak { q, db, .. } => {
                let g = 10f64.powf(db / 40.0);
                let al = sin / (2.0 * q);
                (
                    1.0 + al * g,
                    -2.0 * cos,
                    1.0 - al * g,
                    1.0 + al / g,
                    -2.0 * cos,
                    1.0 - al / g,
                )
            }
            Filter::LowShelf { db, .. } | Filter::HighShelf { db, .. } => {
                let g = 10f64.powf(db / 40.0);
                // Shelf slope S = 1.
                let al = sin / 2.0 * 2f64.sqrt();
                let sq = 2.0 * g.sqrt() * al;
                if matches!(f, Filter::LowShelf { .. }) {
                    (
                        g * ((g + 1.0) - (g - 1.0) * cos + sq),
                        2.0 * g * ((g - 1.0) - (g + 1.0) * cos),
                        g * ((g + 1.0) - (g - 1.0) * cos - sq),
                        (g + 1.0) + (g - 1.0) * cos + sq,
                        -2.0 * ((g - 1.0) + (g + 1.0) * cos),
                        (g + 1.0) + (g - 1.0) * cos - sq,
                    )
                } else {
                    (
                        g * ((g + 1.0) + (g - 1.0) * cos + sq),
                        -2.0 * g * ((g - 1.0) + (g + 1.0) * cos),
                        g * ((g + 1.0) + (g - 1.0) * cos - sq),
                        (g + 1.0) - (g - 1.0) * cos + sq,
                        2.0 * ((g - 1.0) - (g + 1.0) * cos),
                        (g + 1.0) - (g - 1.0) * cos - sq,
                    )
                }
            }
            Filter::Notch { q, depth, .. } => {
                // Denominator minus `depth` times the 0 dB band-pass numerator `[al, 0, -al]`.
                let al = sin / (2.0 * q);
                let d = depth.clamp(0.0, 1.0);
                (
                    1.0 + al - d * al,
                    -2.0 * cos,
                    1.0 - al + d * al,
                    1.0 + al,
                    -2.0 * cos,
                    1.0 - al,
                )
            }
        };
        Biquad {
            b0: b0 / a0,
            b1: b1 / a0,
            b2: b2 / a0,
            a1: a1 / a0,
            a2: a2 / a0,
            z1: 0.0,
            z2: 0.0,
        }
    }

    #[inline]
    fn run(&mut self, x: f64) -> f64 {
        let y = self.b0 * x + self.z1;
        self.z1 = self.b1 * x - self.a1 * y + self.z2;
        self.z2 = self.b2 * x - self.a2 * y;
        y
    }

    fn magnitude_db(&self, hz: f64, rate: u32) -> f64 {
        let w = 2.0 * PI * hz / f64::from(rate.max(1));
        // H(e^jw) = (b0 + b1 e^-jw + b2 e^-2jw) / (1 + a1 e^-jw + a2 e^-2jw)
        let (s1, c1) = (-w).sin_cos();
        let (s2, c2) = (-2.0 * w).sin_cos();
        let nr = self.b0 + self.b1 * c1 + self.b2 * c2;
        let ni = self.b1 * s1 + self.b2 * s2;
        let dr = 1.0 + self.a1 * c1 + self.a2 * c2;
        let di = self.a1 * s1 + self.a2 * s2;
        10.0 * ((nr * nr + ni * ni) / (dr * dr + di * di))
            .max(1e-30)
            .log10()
    }
}

/// One-pole smoothing coefficient for a time constant of `ms` at `fs`.
fn coeff(ms: f64, fs: f64) -> f64 {
    if ms <= 0.0 {
        0.0
    } else {
        (-1.0 / (ms * 0.001 * fs)).exp()
    }
}

/// The compressor's gain change (dB, makeup not included) for a steady input `level_db`: its static curve.
pub fn compressor_curve_db(c: &Compressor, level_db: f64) -> f64 {
    if level_db <= c.threshold_db || c.ratio <= 1.0 {
        0.0
    } else {
        (c.threshold_db + (level_db - c.threshold_db) / c.ratio) - level_db
    }
}

/// Runs `chain` over planar `channels` (all the same length) at `rate`. Returns as many channels of the same length.
pub fn process_chain(channels: &[&[f32]], rate: u32, chain: &Chain) -> Vec<Vec<f32>> {
    let len = channels.first().map_or(0, |c| c.len());
    let fs = f64::from(rate.max(1));
    let mut out: Vec<Vec<f32>> = channels.iter().map(|c| c.to_vec()).collect();
    if len == 0 {
        return out;
    }
    // EQ, per channel.
    if !chain.eq.is_empty() {
        let design: Vec<Biquad> = chain.eq.iter().map(|f| Biquad::design(*f, rate)).collect();
        for ch in &mut out {
            let mut bank = design.clone();
            for s in ch.iter_mut() {
                let mut x = f64::from(*s);
                for b in &mut bank {
                    x = b.run(x);
                }
                *s = x as f32;
            }
        }
    }
    if chain.gate.is_none() && chain.compressor.is_none() {
        return out;
    }
    // Dynamics: one linked detector, the same gain on every channel.
    let det = coeff(DETECT_MS, fs);
    let mut ms = 0.0f64;
    let mut gate_state = chain.gate.map(|g| GateState {
        open: false,
        hold_left: 0,
        gain_db: g.range_db,
        hold: (g.hold_ms * 0.001 * fs) as u64,
        att: coeff(g.attack_ms, fs),
        rel: coeff(g.release_ms, fs),
    });
    let mut comp_gr = 0.0f64;
    let (c_att, c_rel) = chain.compressor.map_or((0.0, 0.0), |c| {
        (coeff(c.attack_ms, fs), coeff(c.release_ms, fs))
    });
    for i in 0..len {
        let peak_sq = out
            .iter()
            .map(|c| {
                let v = f64::from(c[i]);
                v * v
            })
            .fold(0.0, f64::max);
        ms = det * ms + (1.0 - det) * peak_sq;
        let level = if ms > 1e-12 {
            10.0 * ms.log10() + 3.0103
        } else {
            FLOOR_DB
        };
        let mut gain_db = 0.0;
        if let (Some(g), Some(st)) = (chain.gate, gate_state.as_mut()) {
            gain_db += st.step(&g, level);
        }
        if let Some(c) = chain.compressor {
            let target = compressor_curve_db(&c, level);
            let k = if target < comp_gr { c_att } else { c_rel };
            comp_gr = k * comp_gr + (1.0 - k) * target;
            gain_db += comp_gr + c.makeup_db;
        }
        if gain_db != 0.0 {
            let g = 10f64.powf(gain_db / 20.0);
            for c in &mut out {
                c[i] = (f64::from(c[i]) * g) as f32;
            }
        }
    }
    out
}

struct GateState {
    open: bool,
    hold_left: u64,
    gain_db: f64,
    hold: u64,
    att: f64,
    rel: f64,
}

impl GateState {
    /// Advances one sample at detector `level`; returns the gate's gain (dB).
    fn step(&mut self, g: &Gate, level: f64) -> f64 {
        if level >= g.open_db {
            self.open = true;
            self.hold_left = self.hold;
        } else if self.open && level < g.open_db - g.hysteresis_db {
            if self.hold_left == 0 {
                self.open = false;
            } else {
                self.hold_left -= 1;
            }
        } else if self.open {
            self.hold_left = self.hold;
        }
        let target = if self.open { 0.0 } else { g.range_db };
        let k = if target > self.gain_db {
            self.att
        } else {
            self.rel
        };
        self.gain_db = k * self.gain_db + (1.0 - k) * target;
        self.gain_db
    }

    #[cfg(test)]
    fn is_open(&self) -> bool {
        self.open
    }
}

/// Runs the presets in `fx` one after the other (a clip's own preset, then its track's) over planar `channels` at `rate`.
pub fn process(channels: &[&[f32]], rate: u32, fx: &[AudioFx]) -> Vec<Vec<f32>> {
    let mut cur: Vec<Vec<f32>> = channels.iter().map(|c| c.to_vec()).collect();
    for f in fx {
        if f.amount.is_nan() || f.amount <= 0.0 {
            continue;
        }
        let chain = Chain::of(f.preset, f.amount);
        let refs: Vec<&[f32]> = cur.iter().map(|c| c.as_slice()).collect();
        cur = process_chain(&refs, rate, &chain);
    }
    cur
}

#[cfg(test)]
mod tests {
    use super::*;

    const FS: u32 = 48_000;

    fn sine(hz: f64, db: f64, secs: f64) -> Vec<f32> {
        let a = 10f64.powf(db / 20.0);
        (0..(secs * f64::from(FS)) as usize)
            .map(|i| (a * (2.0 * PI * hz * i as f64 / f64::from(FS)).sin()) as f32)
            .collect()
    }

    /// RMS of the tail half, in dB, plus 3 dB (a sine reads its peak level).
    fn level_db(x: &[f32]) -> f64 {
        let t = &x[x.len() / 2..];
        let ms = t.iter().map(|v| f64::from(*v).powi(2)).sum::<f64>() / t.len() as f64;
        10.0 * ms.max(1e-30).log10() + 3.0103
    }

    fn run(preset: AudioPreset, amount: f32, input: &[f32]) -> Vec<f32> {
        process_chain(&[input], FS, &Chain::of(preset, amount)).remove(0)
    }

    #[test]
    fn eq_matches_its_design_within_half_a_db_at_five_frequencies() {
        for preset in [
            AudioPreset::VoiceClarity,
            AudioPreset::WarmVoice,
            AudioPreset::MusicBed,
        ] {
            let mut chain = Chain::of(preset, 1.0);
            chain.compressor = None;
            for hz in [100.0, 300.0, 1_000.0, 3_000.0, 10_000.0] {
                let x = sine(hz, -20.0, 0.5);
                let y = process_chain(&[&x], FS, &chain).remove(0);
                let measured = level_db(&y) - level_db(&x);
                let design = chain.magnitude_db(hz, FS);
                assert!(
                    (measured - design).abs() < 0.5,
                    "{preset:?} at {hz} Hz: measured {measured:.2} dB, design {design:.2} dB"
                );
            }
        }
        // The design is what the preset says: the bands' gains at their centres, the shelf far into its shelf.
        let c = Chain::of(AudioPreset::VoiceClarity, 1.0);
        assert!((c.magnitude_db(3_000.0, FS) - 4.0).abs() < 0.5);
        assert!((c.magnitude_db(300.0, FS) + 3.0).abs() < 0.5);
        assert!(c.magnitude_db(30.0, FS) < -12.0, "rumble is cut");
        let w = Chain::of(AudioPreset::WarmVoice, 1.0);
        assert!((w.magnitude_db(16_000.0, FS) + 3.0).abs() < 0.5);
        // Amount scales the gains: half the amount, half the dB.
        let h = Chain::of(AudioPreset::VoiceClarity, 0.5);
        assert!((h.magnitude_db(3_000.0, FS) - 0.5 * c.magnitude_db(3_000.0, FS)).abs() < 0.3);
    }

    #[test]
    fn compressor_follows_its_static_curve() {
        let chain = Chain::of(AudioPreset::Podcast, 1.0);
        let c = chain.compressor.unwrap();
        assert_eq!((c.threshold_db, c.ratio, c.makeup_db), (-24.0, 4.0, 8.0));
        let dyn_only = Chain {
            compressor: Some(c),
            ..Default::default()
        };
        for db in [-40.0, -30.0, -24.0, -18.0, -12.0, -6.0] {
            let x = sine(1_000.0, db, 1.0);
            let y = process_chain(&[&x], FS, &dyn_only).remove(0);
            let got = level_db(&y) - db;
            let want = compressor_curve_db(&c, db) + c.makeup_db;
            assert!(
                (got - want).abs() < 0.5,
                "{db} dB in: gain {got:.2} dB, curve {want:.2} dB"
            );
        }
        // -6 dB in: 18 dB over the threshold, 4:1 -> 4.5 dB over, so -13.5 dB reduction.
        assert!((compressor_curve_db(&c, -6.0) + 13.5).abs() < 1e-9);
        // Amount 0: ratio 1, no makeup.
        let off = Chain::of(AudioPreset::Podcast, 0.0).compressor.unwrap();
        assert_eq!((off.ratio, off.makeup_db), (1.0, 0.0));
    }

    #[test]
    fn gate_opens_and_closes_at_its_thresholds_with_hysteresis() {
        let g = Chain::of(AudioPreset::Gate, 1.0).gate.unwrap();
        let fs = f64::from(FS);
        let mut st = GateState {
            open: false,
            hold_left: 0,
            gain_db: g.range_db,
            hold: (g.hold_ms * 0.001 * fs) as u64,
            att: coeff(g.attack_ms, fs),
            rel: coeff(g.release_ms, fs),
        };
        let hold = st.hold as usize;
        // Below the open threshold: stays closed.
        for _ in 0..1000 {
            st.step(&g, -45.5);
        }
        assert!(!st.is_open());
        st.step(&g, -45.0);
        assert!(st.is_open(), "opens at -45 dBFS");
        // Between close (-51) and open (-45): stays open, however long.
        for _ in 0..(hold * 4) {
            st.step(&g, -50.5);
        }
        assert!(st.is_open(), "hysteresis keeps it open above -51 dBFS");
        // Below -51: closes only after the hold.
        for _ in 0..hold {
            st.step(&g, -52.0);
        }
        assert!(st.is_open(), "held open for the hold time");
        st.step(&g, -52.0);
        assert!(!st.is_open());
        // Rising again to between the thresholds does not reopen.
        for _ in 0..1000 {
            st.step(&g, -47.0);
        }
        assert!(!st.is_open());

        // On signals: a -30 dB tone passes, -60 dB hiss is turned down by the range (-40 dB).
        let loud = sine(1_000.0, -30.0, 0.5);
        assert!((level_db(&run(AudioPreset::Gate, 1.0, &loud)) + 30.0).abs() < 0.1);
        let quiet = sine(1_000.0, -60.0, 0.5);
        let q = level_db(&run(AudioPreset::Gate, 1.0, &quiet));
        assert!((q + 100.0).abs() < 0.5, "closed gate: {q:.2}");
        let half = level_db(&run(AudioPreset::Gate, 0.5, &quiet));
        assert!((half + 80.0).abs() < 0.5, "half the range: {half:.2}");
    }

    #[test]
    fn hum_notch_is_at_least_30_db_deep_and_leaves_the_voice_alone() {
        let x = sine(50.0, -12.0, 2.0);
        let y = run(AudioPreset::RemoveHum, 1.0, &x);
        let drop = level_db(&x) - level_db(&y);
        assert!(drop >= 30.0, "50 Hz drop {drop:.1} dB");
        let y60 = run(AudioPreset::RemoveHum, 1.0, &sine(60.0, -12.0, 2.0));
        assert!(-12.0 - level_db(&y60) >= 30.0);
        for hz in [300.0, 1_000.0, 3_000.0] {
            let v = sine(hz, -12.0, 0.5);
            let d = level_db(&v) - level_db(&run(AudioPreset::RemoveHum, 1.0, &v));
            assert!(d.abs() < 0.5, "{hz} Hz changed by {d:.2} dB");
        }
        // Half the amount: about -6 dB at the centre (20 log10(1 - 0.5)).
        let half = level_db(&x) - level_db(&run(AudioPreset::RemoveHum, 0.5, &x));
        assert!((half - 6.02).abs() < 0.7, "half: {half:.2}");
    }

    #[test]
    fn amount_zero_and_nan_leave_the_sound_alone_and_stereo_stays_linked() {
        let x = sine(1_000.0, -6.0, 0.1);
        for a in [0.0, f32::NAN] {
            let f = AudioFx {
                preset: AudioPreset::Podcast,
                amount: a,
            };
            assert_eq!(process(&[&x, &x], FS, &[f]), vec![x.clone(), x.clone()]);
        }
        let silent = vec![0.0f32; 4800];
        let y = process(
            &[&x, &silent],
            FS,
            &[AudioFx {
                preset: AudioPreset::Podcast,
                amount: 1.0,
            }],
        );
        assert_eq!(y.len(), 2);
        assert!(y[1].iter().all(|v| *v == 0.0));
        assert_eq!(y[0].len(), x.len());
        assert!(process(&[], FS, &[]).is_empty());
        for p in AudioPreset::ALL {
            let out = run(p, 1.0, &x);
            assert!(out.iter().all(|v| v.is_finite()), "{p:?}");
        }
    }
}
