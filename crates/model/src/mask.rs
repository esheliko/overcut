//! Masks on a clip (M4 T2-02, schema 20, `docs/features/masks.md`).
//!
//! A mask is a shape in the clip's own picture (upright, cropped, before the clip is placed) that decides where the picture shows: inside
//! the shape the picture stays, outside it fades to nothing, `invert` swaps the two. A clip's masks combine by multiplying their coverage
//! (the picture shows only where every mask lets it through). Position, size, rotation, feather and opacity are [`Animated`] (ADR 0015,
//! clip-relative time). Positions and sizes are fractions of the picture (0..1 of its width / height), so the mask follows the picture
//! whatever the output size.

use crate::anim::{AnimError, Animated};
use crate::ids::MaskId;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// At most this many masks on one clip (each costs one full-picture pass).
pub const MAX_MASKS: usize = 8;
/// A polygon has 3 to this many corners (the effect format carries 16 parameters: ADR 0022).
pub const MAX_POLYGON_POINTS: usize = 10;
/// Coordinates of a polygon corner stay inside this box around the centre (units of the mask's size; the shape's own box is -0.5..0.5).
pub const MAX_POINT_RANGE: f64 = 4.0;

fn yes() -> bool {
    true
}
fn is_true(b: &bool) -> bool {
    *b
}
fn is_false(b: &bool) -> bool {
    !*b
}
fn half() -> Animated {
    Animated::constant(0.5)
}
fn zero() -> Animated {
    Animated::constant(0.0)
}
fn one() -> Animated {
    Animated::constant(1.0)
}
fn is_zero(a: &Animated) -> bool {
    *a == zero()
}
fn is_one(a: &Animated) -> bool {
    *a == one()
}

/// The outline of a mask, in the mask's own box (-0.5..0.5 on both axes, scaled by `width` / `height`, turned by `rotation`, moved to `x`, `y`).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum MaskShape {
    Rectangle,
    Ellipse,
    /// 3..=[`MAX_POLYGON_POINTS`] corners in order (a star preset or a freehand outline). Corners are not animated; the whole shape is.
    Polygon {
        points: Vec<[f64; 2]>,
    },
}

impl MaskShape {
    /// Number the shader's shape switch uses for rectangle / ellipse (polygons have their own effect).
    pub fn code(&self) -> u32 {
        match self {
            MaskShape::Rectangle => 0,
            MaskShape::Ellipse => 1,
            MaskShape::Polygon { .. } => 2,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Mask {
    pub id: MaskId,
    pub shape: MaskShape,
    /// Off = kept but not applied. Not written when on.
    #[serde(default = "yes", skip_serializing_if = "is_true")]
    pub enabled: bool,
    /// Show the picture outside the shape instead of inside.
    #[serde(default, skip_serializing_if = "is_false")]
    pub invert: bool,
    /// Centre, as a fraction of the picture (0.5 = the middle).
    #[serde(default = "half")]
    pub x: Animated,
    #[serde(default = "half")]
    pub y: Animated,
    /// Size of the shape's box, as a fraction of the picture's width / height (1 = the whole picture).
    #[serde(default = "half")]
    pub width: Animated,
    #[serde(default = "half")]
    pub height: Animated,
    /// Degrees clockwise on screen.
    #[serde(default = "zero", skip_serializing_if = "is_zero")]
    pub rotation: Animated,
    /// Softness of the edge as a fraction of the picture's height; 0 = a hard (anti-aliased) edge.
    #[serde(default = "zero", skip_serializing_if = "is_zero")]
    pub feather: Animated,
    /// 0..1: how much of the mask applies (0 = none, 1 = all).
    #[serde(default = "one", skip_serializing_if = "is_one")]
    pub opacity: Animated,
}

impl Mask {
    /// A mask of `shape` over the middle half of the picture, feather 0, opacity 1.
    pub fn new(id: MaskId, shape: MaskShape) -> Mask {
        Mask {
            id,
            shape,
            enabled: true,
            invert: false,
            x: half(),
            y: half(),
            width: half(),
            height: half(),
            rotation: zero(),
            feather: zero(),
            opacity: one(),
        }
    }

    /// The animated numbers, in a fixed order (the order [`Mask::eval_into`] writes them).
    fn numbers(&self) -> [&Animated; 7] {
        [
            &self.x,
            &self.y,
            &self.width,
            &self.height,
            &self.rotation,
            &self.feather,
            &self.opacity,
        ]
    }

    pub fn validate(&self) -> Result<(), AnimError> {
        for a in self.numbers() {
            a.validate()?;
        }
        if let MaskShape::Polygon { points } = &self.shape {
            let ok = (3..=MAX_POLYGON_POINTS).contains(&points.len())
                && points.iter().all(|p| {
                    p.iter()
                        .all(|v| v.is_finite() && v.abs() <= MAX_POINT_RANGE)
                });
            if !ok {
                return Err(AnimError::NotFinite);
            }
        }
        Ok(())
    }

    /// Evaluates at clip-relative `t`: `[x, y, width, height, rotation, feather, opacity]` (sizes and feather kept non-negative, opacity in 0..1).
    pub fn eval_into(&self, t: crate::Time) -> [f64; 7] {
        let mut v = [0.0; 7];
        for (o, a) in v.iter_mut().zip(self.numbers()) {
            *o = a.eval(t);
        }
        v[2] = v[2].max(0.0);
        v[3] = v[3].max(0.0);
        v[5] = v[5].max(0.0);
        v[6] = v[6].clamp(0.0, 1.0);
        v
    }

    /// The same mask for the right-hand clip after a split at clip-relative `rel`.
    pub fn split_right(&self, rel: crate::Time) -> Mask {
        Mask {
            x: self.x.split_right(rel),
            y: self.y.split_right(rel),
            width: self.width.split_right(rel),
            height: self.height.split_right(rel),
            rotation: self.rotation.split_right(rel),
            feather: self.feather.split_right(rel),
            opacity: self.opacity.split_right(rel),
            ..self.clone()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::anim::{Easing, Keyframe};
    use crate::ids::Id;
    use crate::Time;

    fn m() -> Mask {
        Mask::new(MaskId(Id::from_u128(1)), MaskShape::Ellipse)
    }

    #[test]
    fn a_plain_mask_writes_only_what_differs_from_the_defaults() {
        let json = serde_json::to_string(&m()).unwrap();
        assert!(!json.contains("enabled") && !json.contains("invert"));
        assert!(
            !json.contains("rotation") && !json.contains("feather") && !json.contains("opacity")
        );
        assert_eq!(serde_json::from_str::<Mask>(&json).unwrap(), m());
    }

    #[test]
    fn validation_covers_numbers_and_polygon_corners() {
        assert!(m().validate().is_ok());
        let mut bad = m();
        bad.x.value = f64::NAN;
        assert!(bad.validate().is_err());
        let poly = |pts: Vec<[f64; 2]>| {
            Mask::new(MaskId(Id::from_u128(2)), MaskShape::Polygon { points: pts })
        };
        assert!(poly(vec![[0.0, -0.5], [0.5, 0.5], [-0.5, 0.5]])
            .validate()
            .is_ok());
        assert!(poly(vec![[0.0, 0.0], [1.0, 1.0]]).validate().is_err());
        assert!(poly(vec![[0.0, 0.0]; 11]).validate().is_err());
        assert!(poly(vec![[0.0, 0.0], [1.0, 1.0], [f64::INFINITY, 0.0]])
            .validate()
            .is_err());
    }

    #[test]
    fn numbers_follow_their_keys_and_are_clamped() {
        let mut a = m();
        a.feather.keys = vec![
            Keyframe {
                t: Time::from_ticks(0),
                v: 0.0,
                easing: Easing::Linear,
            },
            Keyframe {
                t: Time::from_ticks(100),
                v: 0.2,
                easing: Easing::Linear,
            },
        ];
        a.opacity.value = 3.0;
        a.width.value = -1.0;
        let v = a.eval_into(Time::from_ticks(50));
        assert_eq!(v[5], 0.1);
        assert_eq!(v[6], 1.0);
        assert_eq!(v[2], 0.0);
    }
}
