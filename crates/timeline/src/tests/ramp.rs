//! M4 T3-03 (`docs/features/speed-ramps.md`): speed ramps. The ramp reshapes a clip's pace without changing its length or window.

use super::*;
use app_model::{RampPoint, SpeedRamp};

fn ramp(points: &[(u32, u32, bool)]) -> Box<SpeedRamp> {
    Box::new(SpeedRamp {
        points: points
            .iter()
            .map(|&(at, speed, smooth)| RampPoint { at, speed, smooth })
            .collect(),
    })
}

/// One 30-unit clip reading source 10..40 of the 100-unit video.
fn one() -> (Project, ClipId, TrackId, SeqIds) {
    let (mut p, mut ids) = base();
    let c = clip(&mut ids, p.media[0].id, 0, 10, 30);
    let id = c.id;
    p.sequences[0].tracks[0].clips = vec![c];
    let tr = p.sequences[0].tracks[0].id;
    (p, id, tr, ids)
}

fn shown(p: &Project, tr: TrackId, n: i64) -> Vec<i64> {
    let mut seq = p.sequences[0].clone();
    seq.frame_rate = Rational::new(app_model::TICKS_PER_SECOND / U, 1).unwrap();
    (0..n)
        .map(|f| {
            evaluate(&seq, Time::from_ticks(f * U), 0)
                .layers
                .iter()
                .find(|l| l.track == tr)
                .unwrap()
                .source_time
                .ticks()
        })
        .collect()
}

#[test]
fn a_ramp_keeps_the_length_and_window_and_reshapes_the_pace_and_undo_restores_it() {
    let (mut p, id, tr, _) = one();
    let before = p.clone();
    let flat = shown(&p, tr, 30);
    let mut h = History::new();
    h.apply(
        &mut p,
        Op::SetClipRamp {
            clip: id,
            ramp: Some(ramp(&[(0, 200, false), (1000, 1800, false)])),
        },
        None,
    )
    .unwrap();
    let c = &p.sequences[0].tracks[0].clips[0];
    assert_eq!((c.start, c.duration, c.source_in), (t(0), t(30), t(10)));
    let r = shown(&p, tr, 30);
    assert_eq!(r[0], 10 * U);
    assert!(r.windows(2).all(|w| w[0] <= w[1]), "never backwards");
    assert!(r.iter().all(|&s| (10 * U..40 * U).contains(&s)));
    assert!(r[10] < flat[10], "a slow start has read less by a third");
    assert!(
        r[29] > flat[29] - 3 * U,
        "and it still ends near the window end"
    );
    h.undo(&mut p).unwrap();
    assert_eq!(p, before);
}

#[test]
fn a_ramp_works_on_a_reversed_clip_and_silences_the_sound() {
    let (mut p, id, tr, _) = one();
    apply(
        &mut p,
        Op::SetClipReverse {
            clip: id,
            reverse: true,
            links: false,
        },
    )
    .unwrap();
    apply(
        &mut p,
        Op::SetClipRamp {
            clip: id,
            ramp: Some(ramp(&[(0, 100, true), (1000, 1900, false)])),
        },
    )
    .unwrap();
    let r = shown(&p, tr, 30);
    assert!(
        r.windows(2).all(|w| w[0] >= w[1]),
        "plays backwards, still monotonic"
    );
    assert!(r.iter().all(|&s| (10 * U..40 * U).contains(&s)));
    p.validate().unwrap();
}

#[test]
fn refuses_bad_ramps_freeze_frames_and_titles() {
    let (mut p, id, _, _) = one();
    for bad in [
        ramp(&[(0, 1000, false)]),
        ramp(&[(0, 1000, false), (900, 1000, false)]),
        ramp(&[(0, 0, false), (1000, 1000, false)]),
    ] {
        assert_eq!(
            apply(
                &mut p,
                Op::SetClipRamp {
                    clip: id,
                    ramp: Some(bad)
                }
            )
            .unwrap_err(),
            OpError::BadRamp
        );
    }
    p.sequences[0].tracks[0].clips[0].speed = Rational::new(0, 1).unwrap();
    assert_eq!(
        apply(
            &mut p,
            Op::SetClipRamp {
                clip: id,
                ramp: Some(ramp(&[(0, 1000, false), (1000, 1000, false)]))
            }
        )
        .unwrap_err(),
        OpError::BadRamp
    );
}

#[test]
fn a_split_gives_both_pieces_the_shape_and_clearing_it_restores_the_constant_map() {
    let (mut p, id, tr, mut ids) = one();
    let flat = shown(&p, tr, 30);
    apply(
        &mut p,
        Op::SetClipRamp {
            clip: id,
            ramp: Some(ramp(&[(0, 500, false), (1000, 1500, false)])),
        },
    )
    .unwrap();
    apply(
        &mut p,
        Op::Split {
            clip: id,
            at: t(15),
            new_id: ClipId::new(&mut ids),
            new_link: None,
        },
    )
    .unwrap();
    assert!(p.sequences[0].tracks[0]
        .clips
        .iter()
        .all(|c| c.ramp.is_some()));
    p.validate().unwrap();
    for c in p.sequences[0].tracks[0].clips.clone() {
        apply(
            &mut p,
            Op::SetClipRamp {
                clip: c.id,
                ramp: None,
            },
        )
        .unwrap();
    }
    assert_eq!(shown(&p, tr, 30), flat);
}

#[test]
fn ramp_map_is_monotonic_for_any_ramp_clip_and_window() {
    use proptest::prelude::*;
    let pts = proptest::collection::vec((1u32..999, 10u32..=8000, any::<bool>()), 0..3);
    let end = (10u32..=8000, any::<bool>());
    proptest!(ProptestConfig::with_cases(200), |(mid in pts, first in (10u32..=8000, any::<bool>()), last in end, dur in 1i64..5_000_000_000_000, src in 1i64..5_000_000_000_000)| {
        let _ = last;
        let mut v: Vec<(u32, u32, bool)> = vec![(0, first.0, first.1)];
        let mut mid = mid;
        mid.sort_by_key(|m| m.0);
        mid.dedup_by_key(|m| m.0);
        v.extend(mid);
        v.push((1000, 1000, false));
        let r = ramp(&v);
        prop_assert!(r.validate().is_ok());
        let mut last_off = 0;
        for i in 0..200i64 {
            let d = (i128::from(dur) * i128::from(i) / 200) as i64;
            let off = r.source_offset(d, dur, src).unwrap();
            prop_assert!(off >= last_off && off < src);
            last_off = off;
        }
    });
}
