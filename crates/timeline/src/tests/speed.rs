//! T2-04 (`docs/features/speed.md`): freeze frame (speed 0), reverse and loop. Unit and property tests of the ops and of the time map.

use super::*;

/// Source time `evaluate` shows on the first video track at every frame of `[from, to)` units (None = no layer).
/// The sequence runs at one frame per unit here so every unit is its own frame.
fn shown(p: &Project, from: i64, to: i64, track: TrackId) -> Vec<Option<i64>> {
    let mut seq = p.sequences[0].clone();
    seq.frame_rate = Rational::new(app_model::TICKS_PER_SECOND / U, 1).unwrap();
    let p = &Project {
        sequences: vec![seq],
        ..p.clone()
    };
    (from * U..to * U)
        .step_by(U as usize)
        .map(|tk| {
            let f = evaluate(&p.sequences[0], Time::from_ticks(tk), 0);
            f.layers
                .iter()
                .find(|l| l.track == track)
                .map(|l| l.source_time.ticks())
        })
        .collect()
}

/// `p` with one plain 30-unit video clip at 0 reading source 10..40 of the 100-unit video.
fn one_clip() -> (Project, SeqIds, ClipId, TrackId) {
    let (mut p, mut ids) = base();
    let c = clip(&mut ids, p.media[0].id, 0, 10, 30);
    let id = c.id;
    p.sequences[0].tracks[0].clips = vec![c];
    let tr = p.sequences[0].tracks[0].id;
    (p, ids, id, tr)
}

#[test]
fn a_reversed_clip_plays_its_window_backwards_and_reverse_twice_is_the_identity() {
    let (mut p, _, id, tr) = one_clip();
    let before = p.clone();
    let fwd = shown(&p, 0, 30, tr);
    let mut h = History::new();
    h.apply(
        &mut p,
        Op::SetClipReverse {
            clip: id,
            reverse: true,
            links: false,
        },
        None,
    )
    .unwrap();
    let c = find(&p, id);
    assert!(c.reverse);
    assert_eq!(c.source_in, t(-40), "the stored window is mirrored");
    assert_eq!(
        c.source_window(),
        Some((t(10), t(40))),
        "it reads the same source range"
    );
    assert_eq!(
        (c.start, c.duration),
        (t(0), t(30)),
        "place and length are kept"
    );
    let rev = shown(&p, 0, 30, tr);
    // Frame k shows the last tick of source unit 39 - k: the forward picture of the mirrored frame (same media frame on a 1-unit grid).
    for k in 0..30 {
        assert_eq!(rev[k], Some((40 - k as i64) * U - 1), "frame {k}");
        assert_eq!(rev[k].unwrap() / U, fwd[29 - k].unwrap() / U);
    }
    h.undo(&mut p).unwrap();
    assert_eq!(p, before, "undo is exact");
    h.redo(&mut p).unwrap();
    apply(
        &mut p,
        Op::SetClipReverse {
            clip: id,
            reverse: false,
            links: false,
        },
    )
    .unwrap();
    assert_eq!(p, before, "reversing back gives the original clip");
}

#[test]
fn trimming_and_splitting_a_reversed_clip_cut_what_the_viewer_sees_there() {
    let (mut p, mut ids, id, tr) = one_clip();
    apply(
        &mut p,
        Op::SetClipReverse {
            clip: id,
            reverse: true,
            links: false,
        },
    )
    .unwrap();
    let rev = shown(&p, 0, 30, tr);
    // Trim the in edge by 5 units: the first five frames the viewer saw are gone, the rest stay where they were.
    let mut q = p.clone();
    apply(
        &mut q,
        Op::TrimIn {
            clip: id,
            start: t(5),
        },
    )
    .unwrap();
    assert_eq!(shown(&q, 5, 30, tr), rev[5..].to_vec());
    assert_eq!(find(&q, id).source_window(), Some((t(10), t(35))));
    // Trim the out edge by 5: the last five frames go.
    let mut q = p.clone();
    apply(
        &mut q,
        Op::TrimOut {
            clip: id,
            end: t(25),
        },
    )
    .unwrap();
    assert_eq!(shown(&q, 0, 25, tr), rev[..25].to_vec());
    // A split changes nothing on screen.
    let mut q = p.clone();
    apply(
        &mut q,
        Op::Split {
            clip: id,
            at: t(12),
            new_id: ClipId::new(&mut ids),
            new_link: None,
        },
    )
    .unwrap();
    assert_eq!(shown(&q, 0, 30, tr), rev);
    // Extending past the media start is refused (`BeyondMedia`-like: the mirrored window would leave the media).
    let mut q = p.clone();
    assert!(apply(
        &mut q,
        Op::TrimOut {
            clip: id,
            end: t(45)
        }
    )
    .is_err());
    assert_eq!(q, p);
}

#[test]
fn a_linked_reverse_flips_the_sound_too_and_it_goes_silent() {
    let (mut p, _, [pic, snd, other], _) = linked_pair();
    let audio = |p: &Project| evaluate(&p.sequences[0], t(2), 64).audio.len();
    assert_eq!(audio(&p), 1);
    apply(
        &mut p,
        Op::SetClipReverse {
            clip: pic,
            reverse: true,
            links: true,
        },
    )
    .unwrap();
    assert!(find(&p, pic).reverse && find(&p, snd).reverse && !find(&p, other).reverse);
    assert_eq!(audio(&p), 0, "a reversed clip is silent");
    // Without links only the picture flips.
    let (mut q, _, [pic, snd, _], _) = linked_pair();
    apply(
        &mut q,
        Op::SetClipReverse {
            clip: pic,
            reverse: true,
            links: false,
        },
    )
    .unwrap();
    assert!(!find(&q, snd).reverse);
}

/// What the editor's "Freeze frame" sends (`freezeOps` in `editing.ts`), for the linked pair at `at` units held for `hold` units.
fn freeze_op(
    p: &Project,
    ids: &mut SeqIds,
    pic: ClipId,
    snd: ClipId,
    at: i64,
    hold: i64,
) -> (Op, ClipId) {
    let c = find(p, pic);
    let new_link = Some(LinkId::new(ids));
    let held = Clip {
        id: ClipId::new(ids),
        start: t(at),
        source_in: c.source_at(t(at).ticks() - c.start.ticks()).unwrap(),
        duration: t(hold),
        speed: Rational { num: 0, den: 1 },
        reverse: false,
        link: None,
        group: None,
        ..c.clone()
    };
    let hid = held.id;
    let tr = p.sequences[0].tracks[0].id;
    let op = Op::Batch {
        ops: vec![
            Op::Split {
                clip: pic,
                at: t(at),
                new_id: ClipId::new(ids),
                new_link,
            },
            Op::Split {
                clip: snd,
                at: t(at),
                new_id: ClipId::new(ids),
                new_link,
            },
            Op::InsertEdit {
                at: t(at),
                clips: vec![Placed {
                    track: tr,
                    clip: held,
                }],
            },
        ],
    };
    (op, hid)
}

#[test]
fn a_freeze_frame_holds_the_picture_keeps_the_sound_in_sync_and_is_silent() {
    let (mut p, mut ids, [pic, snd, other], _) = linked_pair();
    let before = p.clone();
    let tr = p.sequences[0].tracks[0].id;
    let fwd = shown(&p, 0, 10, tr);
    let (op, held) = freeze_op(&p, &mut ids, pic, snd, 4, 3);
    let mut h = History::new();
    h.apply(&mut p, op, None).unwrap();
    p.validate().unwrap();
    let after = shown(&p, 0, 13, tr);
    assert_eq!(after[..4], fwd[..4], "before the freeze nothing changes");
    assert!(
        after[4..7].iter().all(|s| *s == fwd[4]),
        "the hold shows the frame at the playhead"
    );
    assert_eq!(
        after[7..],
        fwd[4..],
        "after the hold the clip carries on where it stopped"
    );
    assert_eq!(find(&p, held).duration, t(3));
    assert_eq!(find(&p, other).start, t(23), "later clips move by the hold");
    // No sound covers the hold (silence) and the sound's second half moved with the picture's.
    assert!(p.sequences[0].tracks[2]
        .clips
        .iter()
        .all(|c| c.end().unwrap() <= t(4) || c.start >= t(7)));
    let pic_right = p.sequences[0].tracks[0]
        .clips
        .iter()
        .find(|c| c.start == t(7))
        .unwrap()
        .clone();
    let snd_right = p.sequences[0].tracks[2]
        .clips
        .iter()
        .find(|c| c.start == t(7))
        .unwrap()
        .clone();
    assert_eq!(
        (pic_right.source_in, pic_right.link),
        (snd_right.source_in, snd_right.link)
    );
    h.undo(&mut p).unwrap();
    assert_eq!(p, before, "undo is exact");
}

#[test]
fn freeze_frames_are_video_only_never_reversed_and_take_no_speed_change() {
    let (mut p, mut ids, id, _) = one_clip();
    let c = find(&p, id);
    let mut held = Clip {
        id: ClipId::new(&mut ids),
        start: t(40),
        speed: Rational { num: 0, den: 1 },
        ..c.clone()
    };
    let audio_track = p.sequences[0].tracks[2].id;
    let video_track = p.sequences[0].tracks[0].id;
    let mut q = p.clone();
    assert_eq!(
        apply(
            &mut q,
            Op::InsertClip {
                track: audio_track,
                clip: held.clone()
            }
        ),
        Err(OpError::BadSpeed)
    );
    held.reverse = true;
    assert_eq!(
        apply(
            &mut q,
            Op::InsertClip {
                track: video_track,
                clip: held.clone()
            }
        ),
        Err(OpError::BadSpeed)
    );
    held.reverse = false;
    held.source_in = t(100);
    assert_eq!(
        apply(
            &mut q,
            Op::InsertClip {
                track: video_track,
                clip: held.clone()
            }
        ),
        Err(OpError::BeyondMedia)
    );
    held.source_in = t(99);
    let hid = held.id;
    apply(
        &mut p,
        Op::InsertClip {
            track: video_track,
            clip: held,
        },
    )
    .unwrap();
    assert_eq!(
        apply(
            &mut p.clone(),
            Op::SetClipReverse {
                clip: hid,
                reverse: true,
                links: false
            }
        ),
        Err(OpError::BadSpeed)
    );
    assert!(apply(
        &mut p.clone(),
        Op::SetClipSpeed {
            clip: hid,
            speed: Rational::new(2, 1).unwrap(),
            ripple: false,
            links: false
        }
    )
    .is_err());
    // Trims of a freeze frame keep the held picture.
    apply(
        &mut p,
        Op::TrimIn {
            clip: hid,
            start: t(45),
        },
    )
    .unwrap();
    assert_eq!(find(&p, hid).source_in, t(99));
}

#[test]
fn a_loop_is_copies_of_the_source_range_after_the_clip_and_the_last_may_be_cut() {
    // What `loopOps` sends: one insert edit per copy at the end of the previous one, the last copy cut to reach a length.
    let (mut p, mut ids, id, tr) = one_clip();
    let c = find(&p, id);
    let once = shown(&p, 0, 30, tr);
    let mut ops = Vec::new();
    for (k, dur) in [(1, 30), (2, 30), (3, 12)] {
        let copy = Clip {
            id: ClipId::new(&mut ids),
            start: t(30 * k),
            duration: t(dur),
            ..c.clone()
        };
        ops.push(Op::InsertEdit {
            at: t(30 * k),
            clips: vec![Placed {
                track: tr,
                clip: copy,
            }],
        });
    }
    let before = p.clone();
    let mut h = History::new();
    h.apply(&mut p, Op::Batch { ops }, None).unwrap();
    let looped = shown(&p, 0, 102, tr);
    for k in 0..102 {
        assert_eq!(looped[k], once[k % 30], "frame {k}");
    }
    assert_eq!(shown(&p, 102, 103, tr), vec![None]);
    h.undo(&mut p).unwrap();
    assert_eq!(p, before);
}

proptest! {
    /// The time map of any forward, reversed or frozen clip: inside its source window, monotonic in the right direction, and a split
    /// anywhere (on a whole tick the speed reads exactly) changes no picture.
    #[test]
    fn the_time_map_stays_in_the_window_is_monotonic_and_survives_any_split(
        num in 0..9i64, den in 1..5i64, rev in any::<bool>(), si in 0..40i64, dur in 2..30i64, cut in 1..29i64,
    ) {
        let (mut p, mut ids, id, tr) = one_clip();
        // Fit the window in the 100-unit media without rejecting cases: shorten the clip, then place it.
        let dur = dur.min(100 / num.max(1)).max(2);
        let si = si % (100 - dur * num + 1);
        let speed = Rational::new(num, den).unwrap();
        let mut c = find(&p, id);
        c.speed = speed;
        c.duration = Time::from_ticks(dur * U * den);
        c.source_in = t(si);
        let reverse = rev && num > 0;
        let lenu = dur * num;
        if reverse { c.source_in = t(-(si + lenu)); c.reverse = true; }
        p.sequences[0].tracks[0].clips = vec![c.clone()];
        prop_assume!(p.validate().is_ok());
        let (lo, hi) = c.source_window().unwrap();
        let mut last: Option<i64> = None;
        for d in 0..c.duration.ticks() {
            let s = c.source_at(d).unwrap().ticks();
            prop_assert!(s >= lo.ticks() && (s < hi.ticks() || (num == 0 && s == lo.ticks())));
            if let Some(l) = last {
                let ordered = if reverse { s <= l } else { s >= l };
                prop_assert!(ordered);
            }
            last = Some(s);
        }
        let at = t(cut.min(dur - 1) * den);
        let whole = shown(&p, 0, dur * den, tr);
        let mut q = p.clone();
        apply(&mut q, Op::Split { clip: id, at, new_id: ClipId::new(&mut ids), new_link: None }).unwrap();
        prop_assert_eq!(shown(&q, 0, dur * den, tr), whole);
    }
}

proptest! {
    /// FP-1: a freeze anywhere inside a linked clip leaves no zero-length clip, the hold shows the picture at the playhead (not the clip
    /// start), the picture carries on after the hold where it stopped, and later clips move by exactly the hold.
    #[test]
    fn a_freeze_anywhere_holds_the_frame_at_the_playhead_and_leaves_no_empty_clip(at in 1..10i64, hold in 1..8i64) {
        let (mut p, mut ids, [pic, snd, other], _) = linked_pair();
        let tr = p.sequences[0].tracks[0].id;
        let fwd = shown(&p, 0, 10, tr);
        let (op, held) = freeze_op(&p, &mut ids, pic, snd, at, hold);
        apply(&mut p, op).unwrap();
        p.validate().unwrap();
        for c in p.sequences[0].tracks.iter().flat_map(|t| &t.clips) {
            prop_assert!(c.duration.ticks() > 0, "zero-length clip {:?}", c.id);
        }
        let h = find(&p, held);
        prop_assert_eq!((h.start, h.duration), (t(at), t(hold)));
        let after = shown(&p, 0, 10 + hold, tr);
        prop_assert_eq!(&after[..at as usize], &fwd[..at as usize]);
        prop_assert!(after[at as usize..(at + hold) as usize].iter().all(|s| *s == fwd[at as usize]), "hold != picture at the playhead");
        prop_assert_eq!(&after[(at + hold) as usize..], &fwd[at as usize..]);
        prop_assert_eq!(find(&p, other).start, t(20 + hold));
    }
}
