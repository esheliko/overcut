//! M3 T1-03 (`docs/features/text.md`): text clips on text tracks. They take no media, edit like any clip, and draw in stack order.

use super::*;
use app_model::{TextContent, TextFont};

fn text_track(ids: &mut SeqIds) -> Track {
    Track {
        id: TrackId::new(ids),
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
        clips: vec![],
    }
}

fn title(ids: &mut SeqIds, start: i64, dur: i64, words: &str) -> Clip {
    Clip {
        text: Some(Box::new(TextContent::new(words))),
        ..clip(ids, MediaId::NONE, start, 0, dur)
    }
}

/// `base()` plus a text track on top (added with the op, so that is covered too) holding one 20-unit title at 5.
fn with_title() -> (Project, SeqIds, TrackId, ClipId) {
    let (mut p, mut ids) = base();
    let track = text_track(&mut ids);
    let tid = track.id;
    let seq = p.sequences[0].id;
    let n = p.sequences[0].tracks.len();
    apply(
        &mut p,
        Op::AddTrack {
            sequence: seq,
            track,
            index: n,
        },
    )
    .unwrap();
    let c = title(&mut ids, 5, 20, "Hello שלום");
    let cid = c.id;
    apply(
        &mut p,
        Op::InsertClip {
            track: tid,
            clip: c,
        },
    )
    .unwrap();
    p.validate().unwrap();
    (p, ids, tid, cid)
}

#[test]
fn a_title_goes_on_a_text_track_only_and_needs_no_media() {
    let (mut p, mut ids, tid, _) = with_title();
    let video = p.sequences[0].tracks[0].id;
    // A title on a video track, or a media clip on a text track, is refused and changes nothing.
    let before = p.clone();
    let on_video = title(&mut ids, 40, 5, "x");
    assert_eq!(
        apply(
            &mut p,
            Op::InsertClip {
                track: video,
                clip: on_video
            }
        ),
        Err(OpError::KindMismatch)
    );
    let media_clip = clip(&mut ids, p.media[0].id, 40, 0, 5);
    assert_eq!(
        apply(
            &mut p,
            Op::InsertClip {
                track: tid,
                clip: media_clip
            }
        ),
        Err(OpError::KindMismatch)
    );
    // A title is never sped up, reversed or out of range.
    let mut fast = title(&mut ids, 40, 5, "x");
    fast.speed = Rational::new(2, 1).unwrap();
    assert_eq!(
        apply(
            &mut p,
            Op::InsertClip {
                track: tid,
                clip: fast
            }
        ),
        Err(OpError::BadSpeed)
    );
    let mut huge = title(&mut ids, 40, 5, "x");
    huge.text.as_mut().unwrap().size = 5.0;
    assert_eq!(
        apply(
            &mut p,
            Op::InsertClip {
                track: tid,
                clip: huge
            }
        ),
        Err(OpError::BadText)
    );
    assert_eq!(p, before);
}

#[test]
fn set_clip_text_replaces_the_content_and_undo_restores_it() {
    let (mut p, _, _, cid) = with_title();
    let before = p.clone();
    let mut new = TextContent::new("مرحبا 你好");
    new.font = TextFont::Display;
    new.colour = [255, 0, 0];
    let inv = apply(
        &mut p,
        Op::SetClipText {
            clip: cid,
            text: Box::new(new.clone()),
        },
    )
    .unwrap();
    assert_eq!(clip_by(&p, cid).text.as_deref(), Some(&new));
    p.validate().unwrap();
    apply_all(&mut p, &inv.0).unwrap();
    assert_eq!(p, before);
    // Out of range, or on a clip that is not a title: refused, nothing changes.
    let mut bad = new.clone();
    bad.line_spacing = 0.0;
    assert_eq!(
        apply(
            &mut p,
            Op::SetClipText {
                clip: cid,
                text: Box::new(bad)
            }
        ),
        Err(OpError::BadText)
    );
    let media_clip = all_clips(&p)
        .into_iter()
        .find(|c| c.text.is_none())
        .map(|c| c.id);
    if let Some(m) = media_clip {
        assert_eq!(
            apply(
                &mut p,
                Op::SetClipText {
                    clip: m,
                    text: Box::new(new)
                }
            ),
            Err(OpError::BadText)
        );
    }
    assert_eq!(p, before);
}

#[test]
fn a_title_splits_trims_moves_and_deletes_like_any_clip() {
    let (mut p, mut ids, tid, cid) = with_title();
    let start = p.clone();
    let new_id = ClipId::new(&mut ids);
    let mut undo = vec![];
    for op in [
        Op::Split {
            clip: cid,
            at: t(15),
            new_id,
            new_link: None,
        },
        Op::TrimIn {
            clip: cid,
            start: t(8),
        },
        Op::TrimOut {
            clip: new_id,
            end: t(40),
        },
        Op::Move {
            clip: cid,
            track: tid,
            start: t(0),
        },
    ] {
        undo.push(apply(&mut p, op).unwrap());
        p.validate().unwrap();
    }
    // The right half carries the same words.
    assert_eq!(clip_by(&p, new_id).text, clip_by(&p, cid).text);
    undo.push(apply(&mut p, Op::Delete { clip: new_id }).unwrap());
    p.validate().unwrap();
    for inv in undo.into_iter().rev() {
        apply_all(&mut p, &inv.0).unwrap();
    }
    assert_eq!(p, start);
}

/// Evaluate at `units` with one frame per unit (so the frame start is the time itself).
fn eval_at(p: &Project, units: i64) -> crate::evaluate::FrameDescription {
    let mut seq = p.sequences[0].clone();
    seq.frame_rate = Rational::new(app_model::TICKS_PER_SECOND / U, 1).unwrap();
    crate::evaluate::evaluate(&seq, t(units), 0)
}

#[test]
fn evaluate_draws_titles_in_stack_order_and_flags_them() {
    let (p, _, tid, cid) = with_title();
    let f = eval_at(&p, 10);
    let last = f.layers.last().expect("the title is drawn");
    assert_eq!(
        (last.track, last.clip, last.media),
        (tid, cid, MediaId::NONE)
    );
    assert!(last.text);
    // The title's own clock (karaoke, animations): 5 units into a 20-unit clip; other layers carry none.
    assert_eq!((last.local, last.length), (t(5), t(20)));
    assert!(f.layers[..f.layers.len() - 1]
        .iter()
        .all(|l| !l.text && l.local.ticks() == 0 && l.length.ticks() == 0));
    let mut plain = *last;
    plain.text = false;
    plain.local = Time::ZERO;
    plain.length = Time::ZERO;
    let json = serde_json::to_string(&plain).unwrap();
    assert!(
        !json.contains("\"local\"") && !json.contains("\"length\""),
        "{json}"
    );
    // Outside the clip, or with the track hidden, there is no title.
    assert!(eval_at(&p, 30).layers.iter().all(|l| !l.text));
    let mut hidden = p.clone();
    hidden.sequences[0].tracks.last_mut().unwrap().hidden = true;
    assert!(eval_at(&hidden, 10).layers.iter().all(|l| !l.text));
    // Soloing the text track hides the pictures, not the title.
    let mut solo = p.clone();
    solo.sequences[0].tracks.last_mut().unwrap().solo = true;
    let f = eval_at(&solo, 10);
    assert!(f.layers.iter().all(|l| l.text) && !f.layers.is_empty());
}

#[test]
fn a_title_written_to_json_reads_back_the_same() {
    let (p, _, _, cid) = with_title();
    let json = serde_json::to_string(&p).unwrap();
    assert!(json.contains("\"kind\":\"text\"") && json.contains("Hello שלום"));
    let back: Project = serde_json::from_str(&json).unwrap();
    assert_eq!(back, p);
    assert!(clip_by(&back, cid).is_text());
}

/// M3 T3-02 (`docs/features/shapes.md`): a graphic is a text clip whose content carries a shape; it edits like a title and an unsafe SVG
/// is refused.
#[test]
fn a_graphic_is_a_title_with_a_shape_and_unsafe_svg_is_refused() {
    use app_model::{Shape, ShapeKind, ShapeStroke};
    let (mut p, mut ids, _, cid) = with_title();
    let before = p.clone();
    let graphic = |shape: Shape| TextContent {
        text: String::new(),
        shape: Some(Box::new(shape)),
        ..TextContent::new("")
    };
    let rect = Shape {
        kind: ShapeKind::RoundedRect,
        width: 0.5,
        height: 0.25,
        fill: Some([255, 0, 0]),
        fill_opacity: 1.0,
        stroke: Some(ShapeStroke {
            colour: [0; 3],
            width: 0.01,
        }),
        corner: 0.2,
        svg: None,
    };
    let set = |p: &mut Project, text: TextContent| {
        apply(
            p,
            Op::SetClipText {
                clip: cid,
                text: Box::new(text),
            },
        )
    };
    let inv = set(&mut p, graphic(rect.clone())).unwrap();
    p.validate().unwrap();
    assert_eq!(
        clip_by(&p, cid).text.as_ref().unwrap().shape.as_deref(),
        Some(&rect)
    );
    // Evaluate flags it like a title (the host draws it from the content).
    let d = eval_at(&p, 10);
    assert!(d.layers.iter().any(|l| l.clip == cid && l.text));
    // Splits like a title: both halves keep the shape.
    let new_id = ClipId::new(&mut ids);
    let undo_split = apply(
        &mut p,
        Op::Split {
            clip: cid,
            at: t(15),
            new_id,
            new_link: None,
        },
    )
    .unwrap();
    assert_eq!(clip_by(&p, new_id).text, clip_by(&p, cid).text);
    apply_all(&mut p, &undo_split.0).unwrap();
    // Refused: words on a graphic, a line without a stroke, an SVG with a script or an external reference.
    let mut worded = graphic(rect.clone());
    worded.text = "Hi".into();
    let line = Shape {
        kind: ShapeKind::Line,
        stroke: None,
        ..rect.clone()
    };
    let svg = |src: &str| Shape {
        kind: ShapeKind::Svg,
        svg: Some(src.into()),
        stroke: None,
        ..rect.clone()
    };
    let script = svg(r#"<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>"#);
    let external = svg(
        r#"<svg xmlns="http://www.w3.org/2000/svg"><use href="https://example.com/x.svg#a"/></svg>"#,
    );
    let shown = p.clone();
    for bad in [worded, graphic(line), graphic(script), graphic(external)] {
        assert_eq!(set(&mut p, bad), Err(OpError::BadText));
    }
    assert_eq!(p, shown);
    set(&mut p, graphic(svg(r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 1"><rect width="2" height="1"/></svg>"#))).unwrap();
    // Undo all the way back to the title.
    let mut p2 = p.clone();
    apply_all(&mut p2, &inv.0).unwrap();
    assert_eq!(
        p2.sequences[0].tracks.len(),
        before.sequences[0].tracks.len()
    );
    let json = serde_json::to_string(&p).unwrap();
    assert!(json.contains(r#""kind":"svg""#));
    assert_eq!(serde_json::from_str::<Project>(&json).unwrap(), p);
}
