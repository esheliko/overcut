//! M3 T1-05 (`docs/features/subtitles.md`): a subtitle track is a text track with one track-wide style; `SetSubtitleStyle` restyles every
//! cue and undoes exactly, including a cue that had its own style.

use super::*;
use app_model::{TextContent, TextStroke};

fn subtitle_track(ids: &mut SeqIds, style: TextContent) -> Track {
    Track {
        id: TrackId::new(ids),
        kind: TrackKind::Text,
        name: "Subtitles".into(),
        muted: false,
        locked: false,
        hidden: false,
        solo: false,
        height: None,
        colour: None,
        subtitle_style: Some(Box::new(style)),
        gain_db: 0.0,
        fx: None,
        duck: None,
        clips: vec![],
    }
}

fn cue(ids: &mut SeqIds, start: i64, dur: i64, words: &str, style: &TextContent) -> Clip {
    let mut text = style.clone();
    text.text = words.into();
    Clip {
        text: Some(Box::new(text)),
        ..clip(ids, MediaId::NONE, start, 0, dur)
    }
}

fn with_cues() -> (Project, TrackId, Vec<ClipId>, TextContent) {
    let (mut p, mut ids) = base();
    let style = TextContent::new("");
    let mut track = subtitle_track(&mut ids, style.clone());
    track.clips = vec![
        cue(&mut ids, 0, 10, "שלום", &style),
        cue(&mut ids, 10, 10, "مرحبا", &style),
    ];
    let ids_of = track.clips.iter().map(|c| c.id).collect();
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
    p.validate().unwrap();
    (p, tid, ids_of, style)
}

#[test]
fn set_subtitle_style_restyles_every_cue_and_keeps_the_words() {
    let (mut p, tid, cues, _) = with_cues();
    let before = p.clone();
    let mut style = TextContent::new("ignored");
    style.size = 0.05;
    style.stroke = Some(TextStroke {
        colour: [0, 0, 0],
        width: 0.1,
    });
    let inv = apply(
        &mut p,
        Op::SetSubtitleStyle {
            track: tid,
            style: Box::new(style.clone()),
        },
    )
    .unwrap();
    let t = p.sequences[0].tracks.last().unwrap();
    assert_eq!(t.subtitle_style.as_deref().unwrap().text, "");
    for (c, words) in t.clips.iter().zip(["שלום", "مرحبا"]) {
        let mut want = style.clone();
        want.text = words.into();
        assert_eq!(c.text.as_deref(), Some(&want));
    }
    p.validate().unwrap();
    apply_all(&mut p, &inv.0).unwrap();
    assert_eq!(p, before);
    let _ = cues;
}

#[test]
fn undo_restores_a_cue_that_had_its_own_style() {
    let (mut p, tid, cues, _) = with_cues();
    let mut own = TextContent::new("שלום");
    own.colour = [255, 0, 0];
    apply(
        &mut p,
        Op::SetClipText {
            clip: cues[0],
            text: Box::new(own),
        },
    )
    .unwrap();
    let before = p.clone();
    let mut style = TextContent::new("");
    style.size = 0.2;
    let inv = apply(
        &mut p,
        Op::SetSubtitleStyle {
            track: tid,
            style: Box::new(style),
        },
    )
    .unwrap();
    assert_eq!(
        inv.0.len(),
        2,
        "the old style plus the one cue that differed"
    );
    apply_all(&mut p, &inv.0).unwrap();
    assert_eq!(p, before);
}

#[test]
fn set_subtitle_style_is_refused_off_a_subtitle_track_or_out_of_range() {
    let (mut p, tid, _, _) = with_cues();
    let before = p.clone();
    let video = p.sequences[0].tracks[0].id;
    let ok = Box::new(TextContent::new(""));
    assert_eq!(
        apply(
            &mut p,
            Op::SetSubtitleStyle {
                track: video,
                style: ok
            }
        ),
        Err(OpError::BadText)
    );
    let mut bad = TextContent::new("");
    bad.size = 9.0;
    assert_eq!(
        apply(
            &mut p,
            Op::SetSubtitleStyle {
                track: tid,
                style: Box::new(bad)
            }
        ),
        Err(OpError::BadText)
    );
    assert_eq!(p, before);
}

#[test]
fn a_subtitle_style_on_a_video_track_is_refused() {
    let (mut p, mut ids) = base();
    let mut track = subtitle_track(&mut ids, TextContent::new(""));
    track.kind = TrackKind::Video;
    let seq = p.sequences[0].id;
    assert_eq!(
        apply(
            &mut p,
            Op::AddTrack {
                sequence: seq,
                track,
                index: 0
            }
        ),
        Err(OpError::BadTrack)
    );
}

#[test]
fn cues_trim_move_and_round_trip_through_json() {
    let (mut p, tid, cues, _) = with_cues();
    apply(
        &mut p,
        Op::TrimOut {
            clip: cues[0],
            end: Time::from_ticks(8000),
        },
    )
    .unwrap();
    apply(
        &mut p,
        Op::TrimIn {
            clip: cues[1],
            start: Time::from_ticks(12000),
        },
    )
    .unwrap();
    let t = p.sequences[0].tracks.iter().find(|t| t.id == tid).unwrap();
    assert_eq!(
        (t.clips[0].duration, t.clips[1].start),
        (Time::from_ticks(8000), Time::from_ticks(12000))
    );
    let json = serde_json::to_string(&p).unwrap();
    assert!(json.contains("subtitle_style"));
    let back: Project = serde_json::from_str(&json).unwrap();
    assert_eq!(back, p);
    back.validate().unwrap();
    let op = serde_json::to_string(&Op::SetSubtitleStyle {
        track: tid,
        style: Box::new(TextContent::new("")),
    })
    .unwrap();
    assert!(op.starts_with("{\"op\":\"set_subtitle_style\""));
}
