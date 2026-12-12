//! Effects and transitions on a clip (M4 T1-01 / T1-02, ADR 0022, `docs/features/effects.md`).
//!
//! The project stores *which* effect (catalogue `id` + `version`) and *its values*, never the shader: the catalogue (`app-fx`) turns them
//! into pixels. Values are the effect's flat list in UI units, in manifest order (a colour is 4 numbers, a point 2, the rest 1), each one an
//! [`Animated`] so any single number can carry keyframes (ADR 0015, clip-relative time). A stale file with fewer values still renders: the
//! missing ones take the manifest defaults.

use crate::anim::{AnimError, Animated, Easing};
use crate::ids::EffectId;
use crate::time::Time;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// At most this many effects on one clip (a stack deeper than the renderer's budget helps nobody).
pub const MAX_EFFECTS: usize = 32;
/// The manifest allows 16 parameters, the widest takes 4 numbers: `app_fx::PARAM_FLOATS`.
pub const MAX_EFFECT_VALUES: usize = 64;
/// Longest id or version string accepted.
const MAX_NAME: usize = 64;

fn yes() -> bool {
    true
}

fn is_true(b: &bool) -> bool {
    *b
}

fn is_linear(e: &Easing) -> bool {
    *e == Easing::Linear
}

fn linear() -> Easing {
    Easing::Linear
}

fn name_ok(s: &str) -> bool {
    !s.is_empty() && s.len() <= MAX_NAME && s.is_ascii() && s.bytes().all(|b| b.is_ascii_graphic())
}

fn values_ok(values: &[Animated]) -> Result<(), AnimError> {
    if values.len() > MAX_EFFECT_VALUES {
        return Err(AnimError::NotFinite);
    }
    values.iter().try_for_each(Animated::validate)
}

/// One effect on a clip's picture. A clip's `effects` run in order, on the upright cropped picture, before the clip is placed.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct EffectInstance {
    pub id: EffectId,
    /// Catalogue id, e.g. `overcut.vignette`. An unknown id (a newer app's effect) is kept and skipped when drawing.
    pub effect: String,
    /// Catalogue version (semver) the values were made for.
    pub version: String,
    /// Off = kept with its values but not drawn. Not written when on.
    #[serde(default = "yes", skip_serializing_if = "is_true")]
    pub enabled: bool,
    /// The flat value list in UI units (see the module docs). May be shorter than the manifest's.
    #[serde(default)]
    pub values: Vec<Animated>,
    /// The LUT a `lut`-typed parameter reads (M4 T1-08, schema 19): not part of `values`. None = identity (or the effect has no LUT).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lut: Option<LutRef>,
}

/// A colour lookup table the project refers to (M4 T1-08). The data is not in the project: like media, it is found by `key` (a hash of the
/// imported file's bytes) in the device's LUT library, so a project on a device without it shows the effect as missing its LUT and draws identity.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct LutRef {
    /// Content hash of the imported file; the library's key.
    pub key: String,
    /// The file's name, shown when the data is missing.
    pub name: String,
}

impl LutRef {
    pub fn validate(&self) -> Result<(), AnimError> {
        if !name_ok(&self.key) || self.name.len() > 256 {
            return Err(AnimError::NotFinite);
        }
        Ok(())
    }
}

impl EffectInstance {
    /// A new effect with plain (not keyframed) values.
    pub fn new(id: EffectId, effect: &str, version: &str, values: &[f64]) -> EffectInstance {
        EffectInstance {
            id,
            effect: effect.to_owned(),
            version: version.to_owned(),
            enabled: true,
            values: values.iter().map(|v| Animated::constant(*v)).collect(),
            lut: None,
        }
    }

    /// What an op or a file must hold: names, finite values and ordered keys.
    pub fn validate(&self) -> Result<(), AnimError> {
        if !name_ok(&self.effect) || !name_ok(&self.version) {
            return Err(AnimError::NotFinite);
        }
        if let Some(l) = &self.lut {
            l.validate()?;
        }
        values_ok(&self.values)
    }

    /// The values at clip-relative time `t` (allocation-free into `out`, which is cleared first).
    pub fn eval_into(&self, t: Time, out: &mut Vec<f64>) {
        out.clear();
        out.extend(self.values.iter().map(|v| v.eval(t)));
    }
}

/// How a clip's picture combines with what is already drawn below it (M4 T1-07, schema 19). All modes work in linear light on the
/// premultiplied result, with the standard compositing formula (W3C Compositing 1): `Normal` is plain "over".
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum BlendMode {
    #[default]
    Normal,
    Multiply,
    Screen,
    Overlay,
    Darken,
    Lighten,
    /// Linear dodge: adds the colours.
    Add,
    SoftLight,
    Difference,
}

impl BlendMode {
    pub fn is_normal(&self) -> bool {
        *self == BlendMode::Normal
    }

    /// The number the renderer's shader switches on (0 = normal). Part of the ABI: append, never reorder.
    pub fn code(self) -> u32 {
        match self {
            BlendMode::Normal => 0,
            BlendMode::Multiply => 1,
            BlendMode::Screen => 2,
            BlendMode::Overlay => 3,
            BlendMode::Darken => 4,
            BlendMode::Lighten => 5,
            BlendMode::Add => 6,
            BlendMode::SoftLight => 7,
            BlendMode::Difference => 8,
        }
    }
}

/// A transition into a clip: it plays over the first `duration` of the clip, blending the layer directly below (the outgoing picture) into
/// this clip's (the incoming one). `easing` shapes the 0..1 progress. With nothing below it at that time (the first clip, or one after a
/// gap) it runs from an empty picture, so the clip comes in over the background (a dissolve fades in from black).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct ClipTransition {
    /// Catalogue id of a `transition` manifest, e.g. `overcut.wipe`.
    pub effect: String,
    pub version: String,
    /// Timeline ticks from the clip's start, at least 1; a transition longer than the clip is cut at the clip's end.
    pub duration: Time,
    #[serde(default = "linear", skip_serializing_if = "is_linear")]
    pub easing: Easing,
    #[serde(default)]
    pub values: Vec<Animated>,
}

impl ClipTransition {
    pub fn validate(&self) -> Result<(), AnimError> {
        if !name_ok(&self.effect)
            || !name_ok(&self.version)
            || self.duration.ticks() <= 0
            || !self.easing.valid()
        {
            return Err(AnimError::NotFinite);
        }
        values_ok(&self.values)
    }

    /// Eased progress 0..1 at clip-relative `t`; `None` once the transition is over.
    pub fn progress_at(&self, t: Time) -> Option<f64> {
        let (t, d) = (t.ticks(), self.duration.ticks());
        if t < 0 || t >= d {
            return None;
        }
        let x = t as f64 / d as f64;
        Some(match self.easing {
            Easing::Hold => x,
            e => e.apply(x),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::anim::Keyframe;
    use crate::ids::Id;

    fn fx() -> EffectInstance {
        EffectInstance::new(
            EffectId(Id::from_u128(1)),
            "overcut.vignette",
            "1.0.0",
            &[0.5, 2.0],
        )
    }

    #[test]
    fn round_trips_and_omits_defaults() {
        let e = fx();
        let json = serde_json::to_string(&e).unwrap();
        assert!(!json.contains("enabled"));
        assert_eq!(serde_json::from_str::<EffectInstance>(&json).unwrap(), e);
        let off = EffectInstance {
            enabled: false,
            ..e
        };
        assert!(serde_json::to_string(&off)
            .unwrap()
            .contains("\"enabled\":false"));
    }

    #[test]
    fn validation_names_and_values() {
        assert!(fx().validate().is_ok());
        let mut bad = fx();
        bad.effect = "has space".into();
        assert!(bad.validate().is_err());
        let mut bad = fx();
        bad.values[0].value = f64::NAN;
        assert!(bad.validate().is_err());
        let mut keyed = fx();
        keyed.values[0].keys = vec![
            Keyframe {
                t: Time::from_ticks(10),
                v: 1.0,
                easing: Easing::Linear,
            },
            Keyframe {
                t: Time::from_ticks(5),
                v: 0.0,
                easing: Easing::Linear,
            },
        ];
        assert!(keyed.validate().is_err());
    }

    #[test]
    fn keyed_values_evaluate_per_clip_time() {
        let mut e = fx();
        e.values[0].keys = vec![
            Keyframe {
                t: Time::from_ticks(0),
                v: 0.0,
                easing: Easing::Linear,
            },
            Keyframe {
                t: Time::from_ticks(100),
                v: 1.0,
                easing: Easing::Linear,
            },
        ];
        let mut out = Vec::new();
        e.eval_into(Time::from_ticks(50), &mut out);
        assert_eq!(out, vec![0.5, 2.0]);
        e.eval_into(Time::from_ticks(500), &mut out);
        assert_eq!(out, vec![1.0, 2.0]);
    }

    #[test]
    fn transition_progress_runs_over_its_duration_only() {
        let t = ClipTransition {
            effect: "overcut.wipe".into(),
            version: "1.0.0".into(),
            duration: Time::from_ticks(100),
            easing: Easing::Linear,
            values: vec![],
        };
        assert!(t.validate().is_ok());
        assert_eq!(t.progress_at(Time::from_ticks(0)), Some(0.0));
        assert_eq!(t.progress_at(Time::from_ticks(25)), Some(0.25));
        assert_eq!(t.progress_at(Time::from_ticks(100)), None);
        let zero = ClipTransition {
            duration: Time::from_ticks(0),
            ..t
        };
        assert!(zero.validate().is_err());
    }
}
