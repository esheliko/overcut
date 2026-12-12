//! M4 T1-01 / T1-02 (`docs/features/effects.md`): a clip's effect stack and transition are edited by ops, undo exactly, split with the clip,
//! and evaluate into the frame description with their keyframed values.

use super::*;
use app_model::{
    ClipTransition, Easing, EffectId, EffectInstance, Keyframe, MAX_EFFECTS, TICKS_PER_SECOND,
};

fn fx(n: u128, effect: &str, values: &[f64]) -> EffectInstance {
    EffectInstance::new(
        EffectId(app_model::Id::from_u128(0xf00 + n)),
        effect,
        "1.0.0",
        values,
    )
}

fn clip_of(p: &Project, id: ClipId) -> &Clip {
    p.sequences[0]
        .tracks
        .iter()
        .flat_map(|t| &t.clips)
        .find(|c| c.id == id)
        .unwrap()
}

fn add(clip: ClipId, at: usize, e: EffectInstance) -> Op {
    Op::AddEffect {
        clip,
        at,
        effect: Box::new(e),
    }
}

#[test]
fn add_move_edit_remove_each_undo_exactly() {
    let (mut p, _tr, a, _b) = two_clips();
    let (v, s) = (
        fx(1, "overcut.vignette", &[0.5, 2.0]),
        fx(2, "overcut.rgb-split", &[0.1]),
    );
    let (vid, sid) = (v.id, s.id);
    let ops = [
        add(a, 0, v),
        add(a, 99, s),
        Op::MoveEffect {
            clip: a,
            effect: sid,
            to: 0,
        },
        Op::SetEffectValue {
            clip: a,
            effect: vid,
            value: 1,
            to: Animated::constant(3.0),
        },
        Op::SetEffectEnabled {
            clip: a,
            effect: vid,
            enabled: false,
        },
        Op::RemoveEffect {
            clip: a,
            effect: sid,
        },
    ];
    let mut states = vec![p.clone()];
    let mut inverses = Vec::new();
    for op in ops {
        inverses.push(apply(&mut p, op).unwrap());
        p.validate().unwrap();
        states.push(p.clone());
    }
    let c = clip_of(&p, a);
    assert_eq!(c.effects.len(), 1);
    assert!(!c.effects[0].enabled);
    assert_eq!(c.effects[0].values[1].value, 3.0);
    // Undo walks back through every state, newest first.
    for i in (0..inverses.len()).rev() {
        apply_all(&mut p, &inverses[i].0).unwrap();
        assert_eq!(p, states[i], "undo of step {i}");
    }
}

#[test]
fn bad_effect_edits_are_refused_and_change_nothing() {
    let (mut p, _tr, a, _b) = two_clips();
    let e = fx(1, "overcut.vignette", &[0.5]);
    let eid = e.id;
    apply(&mut p, add(a, 0, e.clone())).unwrap();
    let before = p.clone();
    let mut nan = fx(2, "overcut.vignette", &[0.5]);
    nan.values[0].value = f64::NAN;
    let mut unnamed = fx(3, "overcut.vignette", &[]);
    unnamed.effect = "not a name".into();
    let cases = [
        ("duplicate id", add(a, 0, e), OpError::BadEffect),
        ("non-finite", add(a, 0, nan), OpError::BadEffect),
        ("bad name", add(a, 0, unnamed), OpError::BadEffect),
        (
            "value past the list",
            Op::SetEffectValue {
                clip: a,
                effect: eid,
                value: 1,
                to: Animated::constant(0.0),
            },
            OpError::BadEffect,
        ),
        (
            "unknown effect",
            Op::RemoveEffect {
                clip: a,
                effect: EffectId(app_model::Id::from_u128(9)),
            },
            OpError::NoEffect,
        ),
    ];
    for (what, op, want) in cases {
        assert_eq!(apply(&mut p, op).unwrap_err(), want, "{what}");
        assert_eq!(p, before, "{what} leaves the project alone");
    }
    // The stack is bounded.
    for n in 0..MAX_EFFECTS as u128 - 1 {
        apply(&mut p, add(a, 0, fx(100 + n, "overcut.vignette", &[]))).unwrap();
    }
    assert_eq!(
        apply(&mut p, add(a, 0, fx(999, "overcut.vignette", &[]))).unwrap_err(),
        OpError::BadEffect
    );
}

fn wipe(duration: i64) -> ClipTransition {
    ClipTransition {
        effect: "overcut.wipe".into(),
        version: "1.0.0".into(),
        duration: t(duration),
        easing: Easing::Linear,
        values: vec![Animated::constant(45.0)],
    }
}

#[test]
fn a_transition_is_set_cleared_checked_and_undone() {
    let (mut p, _tr, a, _b) = two_clips();
    let before = p.clone();
    let inv = apply(
        &mut p,
        Op::SetClipTransition {
            clip: a,
            transition: Some(Box::new(wipe(4))),
        },
    )
    .unwrap();
    assert_eq!(clip_of(&p, a).transition.as_ref().unwrap().duration, t(4));
    apply_all(&mut p, &inv.0).unwrap();
    assert_eq!(p, before);
    let mut bad = wipe(4);
    bad.duration = Time::from_ticks(0);
    assert_eq!(
        apply(
            &mut p,
            Op::SetClipTransition {
                clip: a,
                transition: Some(Box::new(bad))
            }
        )
        .unwrap_err(),
        OpError::BadEffect
    );
}

#[test]
fn a_split_continues_the_effects_on_the_right_piece_and_leaves_the_transition_on_the_left() {
    let (mut p, mut ids) = base();
    let m = p.media[0].id;
    let c = clip(&mut ids, m, 0, 0, 10);
    let id = c.id;
    p.sequences[0].tracks[0].clips = vec![c];
    let mut e = fx(1, "overcut.vignette", &[0.0]);
    e.values[0].keys = vec![
        Keyframe {
            t: t(0),
            v: 0.0,
            easing: Easing::Linear,
        },
        Keyframe {
            t: t(10),
            v: 10.0,
            easing: Easing::Linear,
        },
    ];
    apply(&mut p, add(id, 0, e)).unwrap();
    apply(
        &mut p,
        Op::SetClipTransition {
            clip: id,
            transition: Some(Box::new(wipe(3))),
        },
    )
    .unwrap();
    let new_id = ClipId::new(&mut ids);
    apply(
        &mut p,
        Op::Split {
            clip: id,
            at: t(4),
            new_id,
            new_link: None,
        },
    )
    .unwrap();
    assert!(clip_of(&p, id).transition.is_some());
    let right = clip_of(&p, new_id);
    assert!(right.transition.is_none());
    // The curve goes on: 3 units into the right piece is 7 units into the original.
    assert_eq!(right.effects[0].values[0].eval(t(3)), 7.0);
    p.validate().unwrap();
}

#[test]
fn evaluation_reports_enabled_effects_with_their_values_and_the_running_transition() {
    let (mut p, mut ids) = base();
    let m = p.media[0].id;
    let (mut c, mut top) = (clip(&mut ids, m, 0, 0, 100), clip(&mut ids, m, 0, 0, 100));
    c.duration = Time::from_ticks(2 * TICKS_PER_SECOND);
    top.duration = c.duration;
    let top_id = top.id;
    p.sequences[0].tracks[0].clips = vec![c];
    p.sequences[0].tracks[1].clips = vec![top];
    let mut e = fx(1, "overcut.vignette", &[0.0, 5.0]);
    e.values[0].keys = vec![
        Keyframe {
            t: t(0),
            v: 0.0,
            easing: Easing::Linear,
        },
        Keyframe {
            t: Time::from_ticks(TICKS_PER_SECOND),
            v: 1.0,
            easing: Easing::Linear,
        },
    ];
    apply(&mut p, add(top_id, 0, e)).unwrap();
    apply(
        &mut p,
        add(
            top_id,
            1,
            EffectInstance {
                enabled: false,
                ..fx(2, "overcut.rgb-split", &[1.0])
            },
        ),
    )
    .unwrap();
    let dur = Time::from_ticks(TICKS_PER_SECOND);
    let tr = ClipTransition {
        duration: dur,
        ..wipe(1)
    };
    apply(
        &mut p,
        Op::SetClipTransition {
            clip: top_id,
            transition: Some(Box::new(tr)),
        },
    )
    .unwrap();
    let seq = &p.sequences[0];
    // 30 fps: frame 15 is half a second in.
    let at = Time::from_ticks(TICKS_PER_SECOND / 2);
    let d = evaluate(seq, at, 0);
    assert_eq!(d.layers.len(), 2);
    assert_eq!(d.fx.len(), 1, "only the layer with effects or a transition");
    let f = &d.fx[0];
    assert_eq!(f.layer, 1);
    assert_eq!(f.effects.len(), 1, "the disabled effect is not drawn");
    assert_eq!(f.effects[0].effect, "overcut.vignette");
    assert!((f.effects[0].values[0] - 0.5).abs() < 1e-9);
    assert_eq!(f.effects[0].values[1], 5.0);
    let tu = f.transition.as_ref().unwrap();
    assert!((tu.progress - 0.5).abs() < 1e-9);
    assert_eq!(tu.values, vec![45.0]);
    assert!((f.time - 0.5).abs() < 1e-9);
    // After the transition ends the effect stays and the transition goes.
    let late = evaluate(seq, Time::from_ticks(TICKS_PER_SECOND * 3 / 2), 0);
    assert!(late.fx.is_empty() || late.fx[0].transition.is_none());
    let json = serde_json::to_value(&d).unwrap();
    assert_eq!(json["fx"][0]["layer"], 1);
}

/// Two touching clips of one track, one second each, over a ten second source; the second starts at source second 5.
fn cut() -> (Project, ClipId, ClipId) {
    let (mut p, mut ids) = base();
    let m = p.media[0].id;
    p.media[0].duration = Some(Time::from_ticks(10 * TICKS_PER_SECOND));
    let sec = |n: i64| Time::from_ticks(n * TICKS_PER_SECOND);
    let (mut a, mut b) = (clip(&mut ids, m, 0, 0, 1), clip(&mut ids, m, 1, 0, 1));
    (a.start, a.duration) = (sec(0), sec(1));
    (b.start, b.duration, b.source_in) = (sec(1), sec(1), sec(5));
    let (ai, bi) = (a.id, b.id);
    p.sequences[0].tracks[0].clips = vec![a, b];
    (p, ai, bi)
}

#[test]
fn a_transition_across_a_cut_draws_the_outgoing_clip_past_its_end() {
    let (mut p, a, b) = cut();
    let half = Time::from_ticks(TICKS_PER_SECOND / 2);
    let tr = ClipTransition {
        duration: half,
        ..wipe(1)
    };
    apply(
        &mut p,
        Op::SetClipTransition {
            clip: b,
            transition: Some(Box::new(tr)),
        },
    )
    .unwrap();
    let seq = &p.sequences[0];
    // A quarter second after the cut: both clips are drawn, the incoming one on top carrying the transition.
    let d = evaluate(seq, Time::from_ticks(TICKS_PER_SECOND * 5 / 4), 0);
    assert_eq!(d.layers.len(), 2);
    assert_eq!((d.layers[0].clip, d.layers[1].clip), (a, b));
    assert!(
        d.layers[0].source_time.ticks() > TICKS_PER_SECOND,
        "the outgoing clip reads into its handle"
    );
    assert_eq!(d.fx.len(), 1);
    assert_eq!(d.fx[0].layer, 1);
    assert!(d.fx[0].transition.is_some());
    // Before the cut and after the transition: one layer, no transition.
    assert_eq!(
        evaluate(seq, Time::from_ticks(TICKS_PER_SECOND / 2), 0)
            .layers
            .len(),
        1
    );
    let after = evaluate(seq, Time::from_ticks(TICKS_PER_SECOND * 7 / 4), 0);
    assert_eq!(after.layers.len(), 1);
    assert!(after.fx.is_empty());
}

/// Two whole clips touching at a cut, as after importing two files: the first reads its media to the very end (no handle).
fn whole_clips() -> (Project, ClipId, ClipId) {
    let (mut p, a, b) = cut();
    let sec = |n: i64| Time::from_ticks(n * TICKS_PER_SECOND);
    p.media[0].duration = Some(sec(1));
    let t = &mut p.sequences[0].tracks[0];
    t.clips[0].source_in = sec(0);
    t.clips[1].source_in = sec(0);
    (p, a, b)
}

fn set_transition(p: &mut Project, clip: ClipId, ticks: i64) {
    let tr = ClipTransition {
        duration: Time::from_ticks(ticks),
        ..wipe(1)
    };
    apply(
        p,
        Op::SetClipTransition {
            clip,
            transition: Some(Box::new(tr)),
        },
    )
    .unwrap();
}

#[test]
fn a_cut_transition_between_whole_clips_holds_the_outgoing_clips_last_frame() {
    // M4 UX-1: the most common first try (two imported clips, a transition at the cut) used to be refused silently.
    let (mut p, a, b) = whole_clips();
    set_transition(&mut p, b, TICKS_PER_SECOND / 2);
    let mut d = FrameDescription::default();
    evaluate_media_into(
        &p.sequences[0],
        &p.media,
        Time::from_ticks(TICKS_PER_SECOND * 5 / 4),
        0,
        &mut d,
    );
    assert_eq!(d.layers.len(), 2);
    assert_eq!((d.layers[0].clip, d.layers[1].clip), (a, b));
    let held = &d.layers[0];
    assert_eq!(
        held.source_time.ticks(),
        TICKS_PER_SECOND - 1,
        "the last picture of the media, not past it"
    );
    assert!(held.freeze, "a hint for the decoder: one picture, held");
    assert!(!d.layers[1].freeze);
    assert!(d.fx[0].transition.is_some());
    // The same frame all through the transition.
    evaluate_media_into(
        &p.sequences[0],
        &p.media,
        Time::from_ticks(TICKS_PER_SECOND * 7 / 5),
        0,
        &mut d,
    );
    assert_eq!(d.layers[0].source_time.ticks(), TICKS_PER_SECOND - 1);
    // Without the media list (old callers) the clip is read past its end as before; the host clamps.
    let raw = evaluate(
        &p.sequences[0],
        Time::from_ticks(TICKS_PER_SECOND * 5 / 4),
        0,
    );
    assert!(raw.layers[0].source_time.ticks() > TICKS_PER_SECOND);
    assert!(!raw.layers[0].freeze);
}

#[test]
fn a_cut_transition_uses_the_footage_left_then_holds_the_edge_frame() {
    // A reads source 0..1 s of a 1.25 s file: a quarter second of real footage, then its last frame.
    let (mut p, _a, b) = whole_clips();
    p.media[0].duration = Some(Time::from_ticks(TICKS_PER_SECOND * 5 / 4));
    set_transition(&mut p, b, TICKS_PER_SECOND / 2);
    let at = |p: &Project, t: i64| {
        let mut d = FrameDescription::default();
        evaluate_media_into(&p.sequences[0], &p.media, Time::from_ticks(t), 0, &mut d);
        (d.layers[0].source_time.ticks(), d.layers[0].freeze)
    };
    let s = TICKS_PER_SECOND;
    let (src, held) = at(&p, s + s / 10);
    assert!(!held && src > s && src < s * 5 / 4, "real footage first");
    assert_eq!(
        at(&p, s + s * 2 / 5),
        (s * 5 / 4 - 1, true),
        "then the edge frame"
    );
    // Played backwards, the edge is the first picture of the media.
    let t = &mut p.sequences[0].tracks[0];
    t.clips[0].reverse = true;
    t.clips[0].source_in = Time::from_ticks(-s);
    assert_eq!(at(&p, s + s / 4), (0, true));
}

#[test]
fn a_cut_transition_of_any_length_is_kept() {
    // No handle limit any more: the op takes the length, evaluation holds the frame, undo gives back the old one.
    let (mut p, _a, b) = whole_clips();
    set_transition(&mut p, b, 9 * TICKS_PER_SECOND);
    assert_eq!(
        clip_of(&p, b).transition.as_ref().unwrap().duration.ticks(),
        9 * TICKS_PER_SECOND
    );
}

#[test]
fn a_title_clip_carries_its_effects_into_the_frame() {
    let (mut p, mut ids) = base();
    let mut title = clip(&mut ids, MediaId::NONE, 0, 0, 100);
    title.duration = Time::from_ticks(2 * TICKS_PER_SECOND);
    title.text = Some(Box::new(app_model::TextContent::new("Hi")));
    let id = title.id;
    let track = TrackId::new(&mut ids);
    p.sequences[0].tracks.push(Track {
        id: track,
        kind: TrackKind::Text,
        name: "T1".into(),
        muted: false,
        locked: false,
        hidden: false,
        solo: false,
        height: None,
        colour: None,
        subtitle_style: None,
        gain_db: 0.0,
        fx: None,
        duck: None,
        clips: vec![title],
    });
    apply(&mut p, add(id, 0, fx(1, "overcut.vignette", &[0.5]))).unwrap();
    let d = evaluate(&p.sequences[0], Time::ZERO, 0);
    let l = d.layers.iter().position(|l| l.clip == id).unwrap();
    assert!(d.layers[l].text);
    assert_eq!(
        d.fx.iter().find(|f| f.layer as usize == l).unwrap().effects[0].effect,
        "overcut.vignette"
    );
}

#[test]
fn a_blend_mode_is_set_undone_split_with_the_clip_and_reaches_the_layer() {
    let (mut p, tr, a, _b) = two_clips();
    let before = p.clone();
    let inv = apply(
        &mut p,
        Op::SetClipBlend {
            clip: a,
            blend: app_model::BlendMode::Screen,
        },
    )
    .unwrap();
    assert_eq!(clip_of(&p, a).blend, app_model::BlendMode::Screen);
    let l = evaluate(&p.sequences[0], clip_of(&p, a).start, 0);
    assert!(l
        .layers
        .iter()
        .any(|l| l.blend == app_model::BlendMode::Screen));
    let json = serde_json::to_string(&l).unwrap();
    assert!(json.contains("\"blend\":\"screen\""));
    let _ = tr;
    let new_id = ClipId(app_model::Id::from_u128(0xb1e0));
    let at = Time::from_ticks(clip_of(&p, a).start.ticks() + clip_of(&p, a).duration.ticks() / 2);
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
    assert_eq!(clip_of(&p, new_id).blend, app_model::BlendMode::Screen);
    let mut p2 = before.clone();
    apply(
        &mut p2,
        Op::SetClipBlend {
            clip: a,
            blend: app_model::BlendMode::Screen,
        },
    )
    .unwrap();
    for op in inv.0 {
        apply(&mut p2, op).unwrap();
    }
    assert_eq!(p2, before);
}
