//! A clip's own sound: volume, fades and noise reduction (M2 round 16 AU-01, M3 T1-08, `docs/features/clip-audio.md`), and a track's
//! automatic ducking (M3 T2-02, `docs/features/mixer.md`).

use crate::time::Time;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// Loudest a clip can be set to: 200% (+6 dB).
pub const MAX_VOLUME: f32 = 2.0;

/// Linear gain, fade in and fade out of one clip. `Default` is the plain clip (full level, no fades) and is not written.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct ClipAudio {
    /// Linear gain, `0..=MAX_VOLUME` (shown as 0-200%). 1 = as recorded; 0 = muted. Not written when 1.
    #[serde(default = "unit", skip_serializing_if = "is_unit")]
    pub volume: f32,
    /// Length of the rise from silence at the clip's start, in ticks (`>= 0`). Not written when 0.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub fade_in: Time,
    /// Length of the fall to silence at the clip's end, in ticks (`>= 0`). Not written when 0.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub fade_out: Time,
    /// Noise reduction strength (M3 T1-08, schema 12): `0..=1`, 0 = off (the default, not written). Spectral gating over the clip's whole
    /// source window (`app_audio::denoise`); 1 turns the noise floor down by `app_audio::denoise::MAX_REDUCTION_DB`.
    #[serde(default, skip_serializing_if = "is_zero_f32")]
    pub denoise: f32,
    /// A named EQ / dynamics preset (M3 T2-03, schema 15, `docs/features/clip-audio.md`), applied to the clip's source after noise
    /// reduction (`app_audio::fx`). `None` = plain (not written).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fx: Option<AudioFx>,
    /// A voice effect (M3 T3-04, schema 17, `docs/features/clip-audio.md`): pitch, robot, radio, echo or reverb, applied after the sound
    /// presets and before the speed stretch (`app_audio::voice`). `None` = plain (not written).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub voice: Option<VoiceFx>,
}

fn is_zero_f32(v: &f32) -> bool {
    *v == 0.0
}

fn unit() -> f32 {
    1.0
}
fn is_unit(v: &f32) -> bool {
    *v == 1.0
}
fn is_zero(t: &Time) -> bool {
    *t == Time::ZERO
}

impl Default for ClipAudio {
    fn default() -> Self {
        ClipAudio {
            volume: 1.0,
            fade_in: Time::ZERO,
            fade_out: Time::ZERO,
            denoise: 0.0,
            fx: None,
            voice: None,
        }
    }
}

impl ClipAudio {
    pub fn is_default(&self) -> bool {
        *self == ClipAudio::default()
    }

    /// A finite volume in `0..=MAX_VOLUME`, a finite noise reduction in `0..=1` and fades `>= 0`. Fades longer than the clip are allowed (a trim can shorten a clip below its
    /// fades, and an undo must always be able to put them back): evaluation shortens them to fit, and the UI offers at most half the clip each.
    pub fn is_in_range(&self) -> bool {
        self.volume.is_finite()
            && (0.0..=MAX_VOLUME).contains(&self.volume)
            && self.fade_in >= Time::ZERO
            && self.fade_out >= Time::ZERO
            && self.denoise.is_finite()
            && (0.0..=1.0).contains(&self.denoise)
            && self.fx.is_none_or(|f| f.is_in_range())
            && self.voice.is_none_or(|v| v.is_in_range())
    }
}

/// The named sound presets (M3 T2-03, `docs/features/clip-audio.md`): classic EQ and dynamics chains defined in `app_audio::fx`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum AudioPreset {
    /// Rumble cut, less boxiness, more presence and air: speech that cuts through.
    VoiceClarity,
    /// Fuller lows, softer highs and gentle compression: a close, warm voice.
    WarmVoice,
    /// Rumble cut, presence and firm compression with makeup gain: an even, loud podcast voice.
    Podcast,
    /// Music that leaves room for a voice: a dip in the speech range and gentle compression.
    MusicBed,
    /// Narrow notches at 50 and 60 Hz and their first two harmonics: mains hum out, the rest untouched.
    RemoveHum,
    /// A noise gate: silence between phrases is turned down (with hysteresis, so it does not chatter).
    Gate,
}

impl AudioPreset {
    pub const ALL: [AudioPreset; 6] = [
        AudioPreset::VoiceClarity,
        AudioPreset::WarmVoice,
        AudioPreset::Podcast,
        AudioPreset::MusicBed,
        AudioPreset::RemoveHum,
        AudioPreset::Gate,
    ];
}

/// A preset and how much of it (`amount` `0..=1`; 1 = as designed, the default). Amount scales the EQ gains, the compression ratio and
/// makeup, the notch depth and the gate's range, so 0 is the plain sound.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct AudioFx {
    pub preset: AudioPreset,
    #[serde(default = "unit")]
    pub amount: f32,
}

impl AudioFx {
    pub fn is_in_range(&self) -> bool {
        self.amount.is_finite() && (0.0..=1.0).contains(&self.amount)
    }
}

/// The voice effects (M3 T3-04, `docs/features/clip-audio.md`), defined in `app_audio::voice`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum VoiceEffect {
    /// Higher voice, same tempo (up to an octave at amount 1).
    PitchUp,
    /// Lower voice, same tempo (down to an octave at amount 1).
    PitchDown,
    /// A metallic robot: ring modulation plus a coarse vocoder-like comb.
    Robot,
    /// A small speaker: band-pass (300-3400 Hz at full amount) and light distortion.
    Radio,
    /// Repeats of the voice that die away.
    Echo,
    /// A small room (Freeverb-style).
    Room,
    /// A large hall (Freeverb-style, long tail).
    Hall,
}

impl VoiceEffect {
    pub const ALL: [VoiceEffect; 7] = [
        VoiceEffect::PitchUp,
        VoiceEffect::PitchDown,
        VoiceEffect::Robot,
        VoiceEffect::Radio,
        VoiceEffect::Echo,
        VoiceEffect::Room,
        VoiceEffect::Hall,
    ];
}

/// A voice effect and how much of it (`amount` `0..=1`, 1 = full, the default; 0 = the plain voice).
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct VoiceFx {
    pub effect: VoiceEffect,
    #[serde(default = "unit")]
    pub amount: f32,
}

impl VoiceFx {
    pub fn is_in_range(&self) -> bool {
        self.amount.is_finite() && (0.0..=1.0).contains(&self.amount)
    }
}

/// Default duck depth of a music track (`TrackDuck::amount_db`).
pub const DEFAULT_DUCK_DB: f32 = -12.0;
/// Deepest duck a music track can be set to.
pub const MIN_DUCK_DB: f32 = -40.0;
/// Default fall before the voice starts (0.15 s) and rise after it stops (0.4 s), in ticks.
pub const DEFAULT_DUCK_ATTACK: Time = Time::from_ticks(crate::time::TICKS_PER_SECOND * 3 / 20);
pub const DEFAULT_DUCK_RELEASE: Time = Time::from_ticks(crate::time::TICKS_PER_SECOND * 2 / 5);
/// Longest attack or release (5 s).
pub const MAX_DUCK_RAMP: Time = Time::from_ticks(crate::time::TICKS_PER_SECOND * 5);

/// Automatic ducking of a **music** track (M3 T2-02, schema 12, `docs/features/mixer.md`): while any clip on an audible audio track that is
/// not itself music plays (the voice), this track is turned down by `amount_db`. It starts falling `attack` before the voice starts and is
/// fully down when it does; it rises back over `release` after the voice stops. The ramp is linear in dB.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct TrackDuck {
    /// How far the music goes down, in dB: `MIN_DUCK_DB..0` (negative).
    #[serde(default = "default_duck_db")]
    pub amount_db: f32,
    /// Ticks, `0..=MAX_DUCK_RAMP`.
    #[serde(default = "default_duck_attack")]
    pub attack: Time,
    /// Ticks, `0..=MAX_DUCK_RAMP`.
    #[serde(default = "default_duck_release")]
    pub release: Time,
}

fn default_duck_db() -> f32 {
    DEFAULT_DUCK_DB
}
fn default_duck_attack() -> Time {
    DEFAULT_DUCK_ATTACK
}
fn default_duck_release() -> Time {
    DEFAULT_DUCK_RELEASE
}

impl Default for TrackDuck {
    fn default() -> Self {
        TrackDuck {
            amount_db: DEFAULT_DUCK_DB,
            attack: DEFAULT_DUCK_ATTACK,
            release: DEFAULT_DUCK_RELEASE,
        }
    }
}

impl TrackDuck {
    /// A finite depth in `MIN_DUCK_DB..0` and ramps in `0..=MAX_DUCK_RAMP`.
    pub fn is_in_range(&self) -> bool {
        self.amount_db.is_finite()
            && (MIN_DUCK_DB..0.0).contains(&self.amount_db)
            && (Time::ZERO..=MAX_DUCK_RAMP).contains(&self.attack)
            && (Time::ZERO..=MAX_DUCK_RAMP).contains(&self.release)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_is_not_written_and_reads_back() {
        let a = ClipAudio::default();
        assert_eq!(serde_json::to_string(&a).unwrap(), "{}");
        assert_eq!(serde_json::from_str::<ClipAudio>("{}").unwrap(), a);
    }

    #[test]
    fn only_what_differs_is_written() {
        let a = ClipAudio {
            volume: 0.5,
            fade_out: Time::from_ticks(100),
            ..Default::default()
        };
        let s = serde_json::to_string(&a).unwrap();
        assert_eq!(s, r#"{"volume":0.5,"fade_out":100}"#);
        assert_eq!(serde_json::from_str::<ClipAudio>(&s).unwrap(), a);
    }

    #[test]
    fn range_checks() {
        let ok = |a: ClipAudio| a.is_in_range();
        assert!(ok(ClipAudio::default()));
        assert!(ok(ClipAudio {
            volume: 2.0,
            ..Default::default()
        }));
        assert!(!ok(ClipAudio {
            volume: 2.01,
            ..Default::default()
        }));
        assert!(!ok(ClipAudio {
            volume: -0.1,
            ..Default::default()
        }));
        assert!(!ok(ClipAudio {
            volume: f32::NAN,
            ..Default::default()
        }));
        assert!(!ok(ClipAudio {
            fade_in: Time::from_ticks(-1),
            ..Default::default()
        }));
        assert!(ok(ClipAudio {
            denoise: 1.0,
            ..Default::default()
        }));
        for bad in [1.01, -0.1, f32::NAN, f32::INFINITY] {
            assert!(!ok(ClipAudio {
                denoise: bad,
                ..Default::default()
            }));
        }
    }

    #[test]
    fn denoise_is_written_only_when_on() {
        let a = ClipAudio {
            denoise: 0.5,
            ..Default::default()
        };
        let s = serde_json::to_string(&a).unwrap();
        assert_eq!(s, r#"{"denoise":0.5}"#);
        assert_eq!(serde_json::from_str::<ClipAudio>(&s).unwrap(), a);
    }

    #[test]
    fn fx_is_written_only_when_set_and_checked() {
        let a = ClipAudio {
            fx: Some(AudioFx {
                preset: AudioPreset::RemoveHum,
                amount: 0.5,
            }),
            ..Default::default()
        };
        let s = serde_json::to_string(&a).unwrap();
        assert_eq!(s, r#"{"fx":{"preset":"remove_hum","amount":0.5}}"#);
        assert_eq!(serde_json::from_str::<ClipAudio>(&s).unwrap(), a);
        let d: AudioFx = serde_json::from_str(r#"{"preset":"podcast"}"#).unwrap();
        assert_eq!(d.amount, 1.0);
        for bad in [1.01, -0.1, f32::NAN] {
            let mut b = a;
            b.fx = Some(AudioFx {
                preset: AudioPreset::Gate,
                amount: bad,
            });
            assert!(!b.is_in_range());
        }
        assert!(a.is_in_range());
    }

    #[test]
    fn duck_defaults_and_ranges() {
        let d = TrackDuck::default();
        assert_eq!(d.amount_db, -12.0);
        assert!(d.is_in_range());
        assert_eq!(serde_json::from_str::<TrackDuck>("{}").unwrap(), d);
        let ok = |amount_db: f32, attack: i64, release: i64| {
            TrackDuck {
                amount_db,
                attack: Time::from_ticks(attack),
                release: Time::from_ticks(release),
            }
            .is_in_range()
        };
        assert!(ok(-40.0, 0, 0));
        assert!(ok(-0.5, MAX_DUCK_RAMP.ticks(), MAX_DUCK_RAMP.ticks()));
        assert!(!ok(0.0, 0, 0));
        assert!(!ok(-40.5, 0, 0));
        assert!(!ok(f32::NAN, 0, 0));
        assert!(!ok(-12.0, -1, 0));
        assert!(!ok(-12.0, 0, MAX_DUCK_RAMP.ticks() + 1));
    }
}
