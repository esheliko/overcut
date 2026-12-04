//! M3 AU-02 (`docs/features/mixer.md`): the mixer fader is `SetTrackProps { gain_db }`. It is checked, undoes exactly, a drag is one step,
//! and the wire format keeps "absent" apart from a value.

use super::*;
use app_model::{MAX_TRACK_GAIN_DB, MIN_TRACK_GAIN_DB};

fn audio_track(p: &Project) -> TrackId {
    p.sequences[0]
        .tracks
        .iter()
        .find(|t| t.kind == TrackKind::Audio)
        .unwrap()
        .id
}

fn gain_of(p: &Project, t: TrackId) -> f32 {
    p.sequences[0]
        .tracks
        .iter()
        .find(|tr| tr.id == t)
        .unwrap()
        .gain_db
}

fn gain(db: f32) -> P {
    P {
        gain_db: Some(db),
        ..P::default()
    }
}

#[test]
fn set_track_gain_sets_the_db_and_its_inverse_restores_it() {
    let (mut p, _) = base();
    let a = audio_track(&p);
    let before = p.clone();
    let inv = apply(&mut p, gain(-12.0).op(a)).unwrap();
    assert_eq!(gain_of(&p, a), -12.0);
    p.validate().unwrap();
    // the inverse is the old value (0 dB), only the gain
    assert_eq!(inv.0, vec![gain(0.0).op(a)]);
    apply_all(&mut p, &inv.0).unwrap();
    assert_eq!(p, before);
    // both ends of the fader are valid; a gain leaves every other property alone
    for db in [MIN_TRACK_GAIN_DB, MAX_TRACK_GAIN_DB, 0.0, -0.5] {
        apply(&mut p, gain(db).op(a)).unwrap();
        assert_eq!(gain_of(&p, a), db);
    }
    let tr = p.sequences[0].tracks.iter().find(|t| t.id == a).unwrap();
    assert!(!tr.muted && !tr.solo && !tr.locked && tr.colour.is_none());
}

#[test]
fn a_gain_out_of_range_or_not_finite_is_refused_and_changes_nothing() {
    let (mut p, _) = base();
    let a = audio_track(&p);
    let before = p.clone();
    for db in [
        MIN_TRACK_GAIN_DB - 0.1,
        MAX_TRACK_GAIN_DB + 0.1,
        f32::NAN,
        f32::INFINITY,
        f32::NEG_INFINITY,
    ] {
        assert_eq!(apply(&mut p, gain(db).op(a)), Err(OpError::BadTrack));
        assert_eq!(p, before);
    }
    // a bad gain refuses the whole patch (the mute that came with it does not land either)
    let both = P {
        muted: Some(true),
        gain_db: Some(99.0),
        ..P::default()
    };
    assert!(apply(&mut p, both.op(a)).is_err());
    assert_eq!(p, before);
    // validation refuses a file that holds one
    p.sequences[0].tracks[0].gain_db = 13.0;
    assert!(p.validate().is_err());
}

#[test]
fn a_fader_drag_is_one_undo_step_and_redo_lands_on_the_last_value() {
    let (mut p, _) = base();
    let a = audio_track(&p);
    let before = p.clone();
    let mut h = History::new();
    for db in [-1.0, -3.5, -7.0, -12.0] {
        h.apply(&mut p, gain(db).op(a), Some(0xFADE)).unwrap();
    }
    assert_eq!(gain_of(&p, a), -12.0);
    assert!(h.undo(&mut p).unwrap());
    assert_eq!(p, before);
    assert!(!h.can_undo());
    assert!(h.redo(&mut p).unwrap());
    assert_eq!(gain_of(&p, a), -12.0);
    // the journal replays to the same project
    assert_eq!(crate::replay(&before, h.journal()).unwrap(), p);
}

#[test]
fn the_gain_is_on_the_wire_only_when_named_and_a_track_at_0_db_is_written_without_it() {
    let (p, _) = base();
    let a = audio_track(&p);
    let json = serde_json::to_string(&gain(-6.0).op(a)).unwrap();
    assert!(json.contains("\"gain_db\":-6.0"));
    let back: Op = serde_json::from_str(&json).unwrap();
    assert_eq!(back, gain(-6.0).op(a));
    assert!(!serde_json::to_string(&P::default().op(a))
        .unwrap()
        .contains("gain_db"));
    assert!(!serde_json::to_string(&p).unwrap().contains("gain_db"));
}
