//! M4 T2-02 (`docs/features/masks.md`): a clip's masks are edited by ops, undo exactly, split with the clip and evaluate into the layer's
//! effect chain after its own effects, with their keyframed values.

use super::*;
use crate::evaluate::{MASK_POLYGON_EFFECT, MASK_SHAPE_EFFECT};
use app_model::{Easing, Keyframe, Mask, MaskId, MaskShape, MAX_MASKS, MAX_POLYGON_POINTS};

fn mask(n: u128, shape: MaskShape) -> Mask {
    Mask::new(MaskId(app_model::Id::from_u128(0xa00 + n)), shape)
}

fn clip_of(p: &Project, id: ClipId) -> &Clip {
    p.sequences[0]
        .tracks
        .iter()
        .flat_map(|t| &t.clips)
        .find(|c| c.id == id)
        .unwrap()
}

fn add(clip: ClipId, at: usize, m: Mask) -> Op {
    Op::AddMask {
        clip,
        at,
        mask: Box::new(m),
    }
}

fn tri() -> MaskShape {
    MaskShape::Polygon {
        points: vec![[0.0, -0.5], [0.5, 0.5], [-0.5, 0.5]],
    }
}

#[test]
fn add_edit_move_remove_each_undo_exactly() {
    let (mut p, _tr, a, _b) = two_clips();
    let (m1, m2) = (mask(1, MaskShape::Rectangle), mask(2, tri()));
    let (id1, id2) = (m1.id, m2.id);
    let mut edited = m1.clone();
    edited.invert = true;
    edited.feather = Animated::constant(0.1);
    let ops = [
        add(a, 0, m1),
        add(a, 99, m2),
        Op::MoveMask {
            clip: a,
            mask: id2,
            to: 0,
        },
        Op::SetMask {
            clip: a,
            mask: Box::new(edited.clone()),
        },
        Op::RemoveMask { clip: a, mask: id2 },
    ];
    let mut states = vec![p.clone()];
    let mut inverses = Vec::new();
    for op in ops {
        inverses.push(apply(&mut p, op).unwrap());
        p.validate().unwrap();
        states.push(p.clone());
    }
    assert_eq!(clip_of(&p, a).masks, vec![edited]);
    // the order after the move: polygon first
    assert_eq!(
        states[3].sequences[0].tracks[0]
            .clips
            .iter()
            .find(|c| c.id == a)
            .map(|c| c.masks.iter().map(|m| m.id).collect::<Vec<_>>()),
        Some(vec![id2, id1])
    );
    for (i, inv) in inverses.into_iter().enumerate().rev() {
        for op in inv.0 {
            apply(&mut p, op).unwrap();
        }
        assert_eq!(p, states[i], "undo of op {i}");
    }
}

#[test]
fn bad_masks_and_unknown_ids_are_refused_without_changing_anything() {
    let (mut p, _tr, a, _b) = two_clips();
    let before = p.clone();
    let m = mask(1, MaskShape::Ellipse);
    apply(&mut p, add(a, 0, m.clone())).unwrap();
    let after_add = p.clone();
    // duplicate id
    assert_eq!(apply(&mut p, add(a, 0, m.clone())), Err(OpError::BadMask));
    // a polygon needs 3..=10 corners inside the allowed range
    let two = MaskShape::Polygon {
        points: vec![[0.0, 0.0], [0.5, 0.5]],
    };
    assert_eq!(
        apply(&mut p, add(a, 0, mask(2, two))),
        Err(OpError::BadMask)
    );
    let eleven = MaskShape::Polygon {
        points: vec![[0.1, 0.1]; MAX_POLYGON_POINTS + 1],
    };
    assert_eq!(
        apply(&mut p, add(a, 0, mask(3, eleven))),
        Err(OpError::BadMask)
    );
    let mut nan = mask(4, MaskShape::Rectangle);
    nan.x.value = f64::NAN;
    assert_eq!(apply(&mut p, add(a, 0, nan)), Err(OpError::BadMask));
    // unknown ids
    let ghost = MaskId(app_model::Id::from_u128(0xdead));
    assert_eq!(
        apply(
            &mut p,
            Op::RemoveMask {
                clip: a,
                mask: ghost
            }
        ),
        Err(OpError::NoMask)
    );
    assert_eq!(
        apply(
            &mut p,
            Op::MoveMask {
                clip: a,
                mask: ghost,
                to: 0
            }
        ),
        Err(OpError::NoMask)
    );
    assert_eq!(
        apply(
            &mut p,
            Op::SetMask {
                clip: a,
                mask: Box::new(mask(9, MaskShape::Rectangle))
            }
        ),
        Err(OpError::NoMask)
    );
    assert_eq!(p, after_add);
    assert_ne!(p, before);
    // the list is capped
    for n in 10..10 + MAX_MASKS as u128 - 1 {
        apply(&mut p, add(a, 0, mask(n, MaskShape::Rectangle))).unwrap();
    }
    assert_eq!(
        apply(&mut p, add(a, 0, mask(99, MaskShape::Rectangle))),
        Err(OpError::BadMask)
    );
}

#[test]
fn a_split_carries_the_masks_on_with_their_curves() {
    let (mut p, _tr, a, _b) = two_clips();
    let mut m = mask(1, MaskShape::Ellipse);
    let len = clip_of(&p, a).duration.ticks();
    m.x.keys = vec![
        Keyframe {
            t: Time::from_ticks(0),
            v: 0.2,
            easing: Easing::Linear,
        },
        Keyframe {
            t: Time::from_ticks(len),
            v: 0.8,
            easing: Easing::Linear,
        },
    ];
    apply(&mut p, add(a, 0, m)).unwrap();
    let new_id = ClipId(app_model::Id::from_u128(0xb1e1));
    let at = Time::from_ticks(clip_of(&p, a).start.ticks() + len / 2);
    apply(
        &mut p,
        Op::Split {
            clip: a,
            at,
            new_id,
            new_link: None,
        },
    )
    .unwrap();
    p.validate().unwrap();
    let right = &clip_of(&p, new_id).masks;
    assert_eq!(right.len(), 1);
    // the right piece starts where the left one's curve had reached
    assert!((right[0].x.eval(Time::ZERO) - 0.5).abs() < 1e-9);
    assert!((right[0].x.eval(Time::from_ticks(len - len / 2)) - 0.8).abs() < 1e-9);
}

#[test]
fn masks_evaluate_after_the_effects_with_their_keyed_values() {
    let (mut p, _tr, a, _b) = two_clips();
    let start = clip_of(&p, a).start;
    let dur = clip_of(&p, a).duration;
    let mut ellipse = mask(1, MaskShape::Ellipse);
    ellipse.feather.keys = vec![
        Keyframe {
            t: Time::from_ticks(0),
            v: 0.0,
            easing: Easing::Linear,
        },
        Keyframe {
            t: dur,
            v: 0.1,
            easing: Easing::Linear,
        },
    ];
    ellipse.invert = true;
    let mut off = mask(2, MaskShape::Rectangle);
    off.enabled = false;
    let star = mask(3, tri());
    apply(
        &mut p,
        Op::AddEffect {
            clip: a,
            at: 0,
            effect: Box::new(app_model::EffectInstance::new(
                app_model::EffectId(app_model::Id::from_u128(0xf01)),
                "overcut.vignette",
                "1.0.0",
                &[0.5],
            )),
        },
    )
    .unwrap();
    for m in [ellipse, off, star] {
        apply(&mut p, add(a, 99, m)).unwrap();
    }
    let d = evaluate(
        &p.sequences[0],
        Time::from_ticks(start.ticks() + dur.ticks() / 2),
        0,
    );
    let l = d.layers.iter().position(|l| l.clip == a).unwrap();
    let fx = &d.fx.iter().find(|f| f.layer as usize == l).unwrap().effects;
    let names: Vec<_> = fx.iter().map(|f| f.effect.as_str()).collect();
    assert_eq!(
        names,
        ["overcut.vignette", MASK_SHAPE_EFFECT, MASK_POLYGON_EFFECT]
    );
    // [shape(1 = ellipse), x, y, width, height, rotation, feather, invert, opacity]
    assert_eq!(
        fx[1].values,
        vec![1.0, 0.5, 0.5, 0.5, 0.5, 0.0, 0.0, 1.0, 1.0]
    );
    // polygon: eight numbers, then ten corners (padded with the last)
    assert_eq!(fx[2].values.len(), 8 + 2 * MAX_POLYGON_POINTS);
    assert_eq!(&fx[2].values[8..14], &[0.0, -0.5, 0.5, 0.5, -0.5, 0.5]);
    assert_eq!(&fx[2].values[14..18], &[-0.5, 0.5, -0.5, 0.5]);
    // a clip with only masks still gets an fx entry, and a clip without any does not
    let (mut q, _tr, a2, _b2) = two_clips();
    apply(&mut q, add(a2, 0, mask(1, MaskShape::Rectangle))).unwrap();
    let d = evaluate(&q.sequences[0], clip_of(&q, a2).start, 0);
    assert_eq!(d.fx.len(), 1);
    let (plain, _tr, _a, _b) = two_clips();
    assert!(evaluate(&plain.sequences[0], Time::ZERO, 0).fx.is_empty());
}
