//! M4 T2-03 (`docs/features/nested.md`): adjustment layers and nested clips. Ops check them (kind, speed, cycles, depth) and undo exactly;
//! evaluation puts an adjustment layer in the stack with its effects, a nested clip's sequence one depth down before the layer that places
//! it, and mixes the nested sequence's sound in at the nested clip's volume.

use super::*;
use crate::evaluate::evaluate_nested_into;
use app_model::{EffectId, EffectInstance, Sequence, SequenceId, MAX_NEST_DEPTH, TICKS_PER_SECOND};

const SEC: i64 = TICKS_PER_SECOND;

fn secs(s: i64) -> Time {
    Time::from_ticks(s * SEC)
}

fn vignette(n: u128) -> EffectInstance {
    EffectInstance::new(
        EffectId(app_model::Id::from_u128(0xf00 + n)),
        "overcut.vignette",
        "1.0.0",
        &[0.5],
    )
}

/// A clip with no media on a video track: an adjustment layer (`nested` None) or a nested clip.
fn layer_clip(ids: &mut SeqIds, start: i64, dur: i64, nested: Option<SequenceId>) -> Clip {
    let mut c = clip(ids, MediaId::NONE, 0, 0, 0);
    c.start = secs(start);
    c.duration = secs(dur);
    c.adjustment = nested.is_none();
    c.nested = nested;
    c
}

fn sec_clip(ids: &mut SeqIds, media: MediaId, start: i64, dur: i64) -> Clip {
    let mut c = clip(ids, media, 0, 0, 0);
    c.start = secs(start);
    c.duration = secs(dur);
    c
}

/// An empty sequence shaped like the project's first, with one video and one audio track.
fn empty_seq(ids: &mut SeqIds, p: &Project) -> Sequence {
    let mut s = p.sequences[0].clone();
    s.id = SequenceId::new(ids);
    s.name = "Nested".into();
    for t in &mut s.tracks {
        t.id = TrackId::new(ids);
        t.clips.clear();
    }
    s.tracks
        .retain(|t| t.kind != TrackKind::Video || t.name == "V1");
    s
}

/// `base` with media long enough for seconds, plus a nested sequence holding a picture (V1) and its sound (A1) for 4 s.
fn with_nested() -> (Project, SeqIds, SequenceId) {
    let (mut p, mut ids) = base();
    p.media[0].duration = Some(secs(100));
    p.media[1].duration = Some(secs(100));
    let mut s = empty_seq(&mut ids, &p);
    let (m, a) = (p.media[0].id, p.media[1].id);
    s.tracks[0].clips = vec![sec_clip(&mut ids, m, 0, 4)];
    let ai = s
        .tracks
        .iter()
        .position(|t| t.kind == TrackKind::Audio)
        .unwrap();
    s.tracks[ai].clips = vec![sec_clip(&mut ids, a, 0, 4)];
    let id = s.id;
    apply(
        &mut p,
        Op::AddSequence {
            sequence: Box::new(s),
            index: 1,
        },
    )
    .unwrap();
    p.validate().unwrap();
    (p, ids, id)
}

fn eval(p: &Project, at: Time, samples: u32) -> FrameDescription {
    let mut out = FrameDescription::default();
    evaluate_nested_into(
        &p.sequences,
        &p.media,
        &p.sequences[0],
        at,
        samples,
        &mut out,
    );
    out
}

#[test]
fn adding_and_removing_a_sequence_undo_exactly_and_a_nested_sequence_cannot_go() {
    let (mut p, mut ids) = base();
    let before = p.clone();
    let s = empty_seq(&mut ids, &p);
    let sid = s.id;
    let inv = apply(
        &mut p,
        Op::AddSequence {
            sequence: Box::new(s.clone()),
            index: 1,
        },
    )
    .unwrap();
    p.validate().unwrap();
    // its ids are now taken; the first place is the edited sequence's
    assert!(matches!(
        apply(
            &mut p.clone(),
            Op::AddSequence {
                sequence: Box::new(s.clone()),
                index: 2
            }
        ),
        Err(OpError::IdInUse(_))
    ));
    let mut s2 = empty_seq(&mut ids, &p);
    assert_eq!(
        apply(
            &mut p.clone(),
            Op::AddSequence {
                sequence: Box::new(s2.clone()),
                index: 0
            }
        ),
        Err(OpError::BadTrackIndex)
    );
    s2.frame_rate.num = 0;
    assert_eq!(
        apply(
            &mut p.clone(),
            Op::AddSequence {
                sequence: Box::new(s2),
                index: 1
            }
        ),
        Err(OpError::BadFormat)
    );
    // a nested clip shows it: it cannot be removed, nor can the first sequence
    let v2 = p.sequences[0].tracks[1].id;
    let nc = layer_clip(&mut ids, 0, 2, Some(sid));
    let nid = nc.id;
    apply(
        &mut p,
        Op::InsertClip {
            track: v2,
            clip: nc,
        },
    )
    .unwrap();
    assert_eq!(
        apply(&mut p.clone(), Op::RemoveSequence { sequence: sid }),
        Err(OpError::SequenceInUse(sid))
    );
    let first = p.sequences[0].id;
    assert_eq!(
        apply(&mut p.clone(), Op::RemoveSequence { sequence: first }),
        Err(OpError::SequenceInUse(first))
    );
    apply(&mut p, Op::Delete { clip: nid }).unwrap();
    let with = p.clone();
    let back = apply(&mut p, Op::RemoveSequence { sequence: sid }).unwrap();
    for op in back.0 {
        apply(&mut p, op).unwrap();
    }
    assert_eq!(p, with, "undo of remove_sequence");
    apply(&mut p, Op::RemoveSequence { sequence: sid }).unwrap();
    assert_eq!(p.sequences, before.sequences);
    let _ = inv;
}

#[test]
fn nested_clips_refuse_cycles_missing_sequences_and_a_fourth_level() {
    let (mut p, mut ids, s1) = with_nested();
    let root = p.sequences[0].id;
    let v2 = p.sequences[0].tracks[1].id;
    let s1_v1 = p.sequences[1].tracks[0].id;
    // a sequence cannot show itself, nor the one that shows it
    let mut q = p.clone();
    apply(
        &mut q,
        Op::InsertClip {
            track: v2,
            clip: layer_clip(&mut ids, 10, 2, Some(s1)),
        },
    )
    .unwrap();
    assert_eq!(
        apply(
            &mut q.clone(),
            Op::InsertClip {
                track: s1_v1,
                clip: layer_clip(&mut ids, 10, 2, Some(s1))
            }
        ),
        Err(OpError::BadNesting)
    );
    assert_eq!(
        apply(
            &mut q.clone(),
            Op::InsertClip {
                track: s1_v1,
                clip: layer_clip(&mut ids, 10, 2, Some(root))
            }
        ),
        Err(OpError::BadNesting)
    );
    assert_eq!(
        {
            let missing = SequenceId::new(&mut ids);
            apply(
                &mut q,
                Op::InsertClip {
                    track: v2,
                    clip: layer_clip(&mut ids, 20, 2, Some(missing)),
                },
            )
        },
        Err(OpError::BadNesting)
    );
    // root -> s1 -> s2 -> s3 is three levels; s3 -> s4 would be the fourth
    let mut chain = vec![s1];
    for _ in 0..3 {
        let s = empty_seq(&mut ids, &p);
        let id = s.id;
        let n = p.sequences.len();
        apply(
            &mut p,
            Op::AddSequence {
                sequence: Box::new(s),
                index: n,
            },
        )
        .unwrap();
        chain.push(id);
    }
    apply(
        &mut p,
        Op::InsertClip {
            track: v2,
            clip: layer_clip(&mut ids, 10, 2, Some(chain[0])),
        },
    )
    .unwrap();
    for w in chain.windows(2).take(MAX_NEST_DEPTH - 1) {
        let track = p.sequence(w[0]).unwrap().tracks[0].id;
        apply(
            &mut p,
            Op::InsertClip {
                track,
                clip: layer_clip(&mut ids, 10, 2, Some(w[1])),
            },
        )
        .unwrap();
        p.validate().unwrap();
    }
    let deepest = p.sequence(chain[MAX_NEST_DEPTH - 1]).unwrap().tracks[0].id;
    assert_eq!(
        apply(
            &mut p.clone(),
            Op::InsertClip {
                track: deepest,
                clip: layer_clip(&mut ids, 10, 2, Some(chain[MAX_NEST_DEPTH]))
            }
        ),
        Err(OpError::BadNesting)
    );
    assert_eq!(p.nest_depth(root), Some(MAX_NEST_DEPTH));
    // the model refuses the same thing written by hand
    let mut bad = p.clone();
    let t = bad
        .sequences
        .iter_mut()
        .find(|s| s.id == chain[MAX_NEST_DEPTH - 1])
        .unwrap();
    t.tracks[0]
        .clips
        .push(layer_clip(&mut ids, 20, 2, Some(chain[MAX_NEST_DEPTH])));
    assert!(bad.validate().is_err());
}

#[test]
fn adjustment_layers_and_nested_clips_are_picture_clips_at_speed_1_and_an_adjustment_has_no_transition(
) {
    let (p, mut ids, s1) = with_nested();
    let (v2, a1) = (p.sequences[0].tracks[1].id, p.sequences[0].tracks[2].id);
    let audio = layer_clip(&mut ids, 0, 2, None);
    assert_eq!(
        apply(
            &mut p.clone(),
            Op::InsertClip {
                track: a1,
                clip: audio
            }
        ),
        Err(OpError::KindMismatch)
    );
    let mut both = layer_clip(&mut ids, 0, 2, Some(s1));
    both.adjustment = true;
    assert_eq!(
        apply(
            &mut p.clone(),
            Op::InsertClip {
                track: v2,
                clip: both
            }
        ),
        Err(OpError::KindMismatch)
    );
    let mut fast = layer_clip(&mut ids, 0, 2, Some(s1));
    fast.speed = Rational::new(2, 1).unwrap();
    assert_eq!(
        apply(
            &mut p.clone(),
            Op::InsertClip {
                track: v2,
                clip: fast
            }
        ),
        Err(OpError::BadSpeed)
    );
    let mut q = p.clone();
    let adj = layer_clip(&mut ids, 0, 2, None);
    let id = adj.id;
    apply(
        &mut q,
        Op::InsertClip {
            track: v2,
            clip: adj,
        },
    )
    .unwrap();
    let tr = app_model::ClipTransition {
        effect: "overcut.dissolve".into(),
        version: "1.0.0".into(),
        duration: secs(1),
        easing: app_model::Easing::Linear,
        values: vec![],
    };
    assert_eq!(
        apply(
            &mut q.clone(),
            Op::SetClipTransition {
                clip: id,
                transition: Some(Box::new(tr))
            }
        ),
        Err(OpError::BadNesting)
    );
    // effects, masks and a split work like on any clip; the right piece stays an adjustment layer
    apply(
        &mut q,
        Op::AddEffect {
            clip: id,
            at: 0,
            effect: Box::new(vignette(1)),
        },
    )
    .unwrap();
    apply(
        &mut q,
        Op::Split {
            clip: id,
            at: secs(1),
            new_id: ClipId::new(&mut ids),
            new_link: None,
        },
    )
    .unwrap();
    q.validate().unwrap();
    assert_eq!(
        q.sequences[0].tracks[1]
            .clips
            .iter()
            .filter(|c| c.adjustment && c.effects.len() == 1)
            .count(),
        2
    );
}

#[test]
fn an_adjustment_layer_is_in_the_stack_only_while_it_has_an_effect() {
    let (mut p, mut ids, _) = with_nested();
    let (v1, v2) = (p.sequences[0].tracks[0].id, p.sequences[0].tracks[1].id);
    let m = p.media[0].id;
    apply(
        &mut p,
        Op::InsertClip {
            track: v1,
            clip: sec_clip(&mut ids, m, 0, 4),
        },
    )
    .unwrap();
    let mut adj = layer_clip(&mut ids, 0, 4, None);
    adj.transform.opacity = Animated::constant(0.5);
    adj.transform.position_x = Animated::constant(0.3); // ignored: always the whole canvas
    adj.blend = app_model::BlendMode::Screen;
    let id = adj.id;
    apply(
        &mut p,
        Op::InsertClip {
            track: v2,
            clip: adj,
        },
    )
    .unwrap();
    assert_eq!(eval(&p, secs(1), 0).layers.len(), 1, "no effect: left out");
    apply(
        &mut p,
        Op::AddEffect {
            clip: id,
            at: 0,
            effect: Box::new(vignette(2)),
        },
    )
    .unwrap();
    let d = eval(&p, secs(1), 0);
    assert_eq!(d.layers.len(), 2);
    let l = &d.layers[1];
    assert!(l.adjust && !l.nest && l.media == MediaId::NONE && l.depth == 0);
    assert_eq!(
        (l.opacity, l.props.position, l.blend),
        (0.5, [0.0, 0.0], app_model::BlendMode::Screen)
    );
    assert_eq!(d.fx.len(), 1);
    assert_eq!(
        (d.fx[0].layer, d.fx[0].effects[0].effect.as_str()),
        (1, "overcut.vignette")
    );
    // a disabled effect: out again
    let e = p.sequences[0].tracks[1].clips[0].effects[0].id;
    apply(
        &mut p,
        Op::SetEffectEnabled {
            clip: id,
            effect: e,
            enabled: false,
        },
    )
    .unwrap();
    assert_eq!(eval(&p, secs(1), 0).layers.len(), 1);
}

#[test]
fn a_nested_clip_draws_its_sequence_one_level_down_then_the_layer_that_places_it() {
    let (mut p, mut ids, s1) = with_nested();
    let (v1, v2) = (p.sequences[0].tracks[0].id, p.sequences[0].tracks[1].id);
    let m = p.media[0].id;
    let under = sec_clip(&mut ids, m, 0, 10);
    apply(
        &mut p,
        Op::InsertClip {
            track: v1,
            clip: under,
        },
    )
    .unwrap();
    // the nested clip starts at 2 s and reads its sequence from 1 s: at 3 s the inner picture is at 2 s
    let mut nc = layer_clip(&mut ids, 2, 3, Some(s1));
    nc.source_in = secs(1);
    nc.effects.push(vignette(3));
    nc.transform.scale_x = Animated::constant(0.5);
    let nid = nc.id;
    apply(
        &mut p,
        Op::InsertClip {
            track: v2,
            clip: nc,
        },
    )
    .unwrap();
    let inner_clip = p.sequence(s1).unwrap().tracks[0].clips[0].id;
    let d = eval(&p, secs(3), 0);
    let shape: Vec<_> = d.layers.iter().map(|l| (l.clip, l.depth, l.nest)).collect();
    assert_eq!(
        shape,
        vec![
            (p.sequences[0].tracks[0].clips[0].id, 0, false),
            (inner_clip, 1, false),
            (nid, 0, true)
        ]
    );
    assert_eq!(d.layers[1].source_time, secs(2));
    assert_eq!(d.layers[2].props.scale[0], 0.5);
    assert_eq!(d.fx.len(), 1);
    assert_eq!(d.fx[0].layer, 2);
    // past the inner sequence's end (inner 4 s = outer 5 s) nothing is inside: the nested clip is left out
    let mut q = p.clone();
    apply(
        &mut q,
        Op::TrimOut {
            clip: nid,
            end: secs(9),
        },
    )
    .unwrap();
    assert_eq!(eval(&q, secs(6), 0).layers.len(), 1);
    // without the project's sequences (plain `evaluate_into`) a nested clip draws nothing
    let mut out = FrameDescription::default();
    evaluate_into(&p.sequences[0], secs(3), 0, &mut out);
    assert_eq!(out.layers.len(), 1);
    // a hidden track inside the nested sequence hides its picture there
    let inner_v1 = p.sequence(s1).unwrap().tracks[0].id;
    apply(
        &mut p,
        Op::SetTrackProps {
            track: inner_v1,
            name: None,
            muted: None,
            solo: None,
            locked: None,
            hidden: Some(true),
            height: None,
            colour: None,
            gain_db: None,
            duck: None,
            fx: None,
        },
    )
    .unwrap();
    assert_eq!(eval(&p, secs(3), 0).layers.len(), 1);
}

#[test]
fn a_nested_clip_brings_its_sequence_sound_at_its_volume_and_its_track_mutes_it() {
    let (mut p, mut ids, s1) = with_nested();
    let v2 = p.sequences[0].tracks[1].id;
    let mut nc = layer_clip(&mut ids, 2, 3, Some(s1));
    nc.source_in = secs(1);
    nc.audio.volume = 0.5;
    apply(
        &mut p,
        Op::InsertClip {
            track: v2,
            clip: nc,
        },
    )
    .unwrap();
    let rate = p.sequences[0].sample_rate as i64;
    // window from 1 s, 2 s long: the nested sound starts 1 s in, from inner 1 s
    let d = eval(&p, secs(1), (2 * rate) as u32);
    let inner_audio = p
        .sequence(s1)
        .unwrap()
        .tracks
        .iter()
        .find(|t| t.kind == TrackKind::Audio)
        .unwrap()
        .clips[0]
        .id;
    let segs: Vec<_> = d.audio.iter().filter(|a| a.clip == inner_audio).collect();
    assert_eq!(segs.len(), 1);
    let a = segs[0];
    assert_eq!((a.out_start as i64, a.len as i64), (rate, rate));
    assert_eq!(a.source_start, secs(1));
    assert_eq!(a.gain, 0.5);
    assert_eq!(a.duck, 1.0);
    // muting the nested clip's picture track silences it
    apply(
        &mut p,
        Op::SetTrackProps {
            track: v2,
            name: None,
            muted: Some(true),
            solo: None,
            locked: None,
            hidden: None,
            height: None,
            colour: None,
            gain_db: None,
            duck: None,
            fx: None,
        },
    )
    .unwrap();
    assert!(eval(&p, secs(1), (2 * rate) as u32)
        .audio
        .iter()
        .all(|a| a.clip != inner_audio));
}
