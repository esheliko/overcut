use super::*;
use serde_json::json;

const FIXTURE_DIR: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/fixtures");

fn fixture(v: u32) -> Vec<u8> {
    std::fs::read(format!("{FIXTURE_DIR}/project.v{v}.json")).unwrap_or_else(|_| {
        panic!("missing fixture project.v{v}.json: every schema version needs one")
    })
}

fn container(json: &[u8], extra: &[(&str, &[u8])]) -> Vec<u8> {
    let entries = extra
        .iter()
        .map(|(n, b)| (n.to_string(), b.to_vec()))
        .collect();
    zip_up(json, &entries).unwrap()
}

#[test]
fn migration_chain_length_matches_schema_version() {
    assert_eq!(MIGRATIONS.len() as u32, SCHEMA_VERSION - 1);
}

#[test]
fn every_fixture_migrates_to_current_and_round_trips() {
    for v in 1..=SCHEMA_VERSION {
        let f =
            ProjectFile::read(&container(&fixture(v), &[])).unwrap_or_else(|e| panic!("v{v}: {e}"));
        assert_eq!(f.found_version(), v);
        assert_eq!(f.project().schema_version, SCHEMA_VERSION);
        assert!(!f.read_only());
        let bytes = f.write().unwrap();
        let again = ProjectFile::read(&bytes).unwrap();
        assert_eq!(again.project(), f.project(), "v{v} round trip");
        assert_eq!(again.write().unwrap(), bytes, "writing is deterministic");
    }
}

#[test]
fn unknown_fields_survive_at_every_depth_and_follow_their_element() {
    let mut doc: Value = serde_json::from_slice(&fixture(SCHEMA_VERSION)).unwrap();
    doc["future_top"] = json!({"a": [1, 2]});
    doc["media"][0]["codec_notes"] = json!("x");
    doc["sequences"][0]["tracks"][0]["clips"][0]["color_label"] = json!("red");
    let bytes = container(
        &serde_json::to_vec(&doc).unwrap(),
        &[("journal", b"J"), ("thumbnails/a.jpg", b"T")],
    );
    let mut f = ProjectFile::read(&bytes).unwrap();
    // Edit through the model: rename, add a second clip before the first (reorders the array).
    f.project_mut().unwrap().name = "Renamed".into();
    let first = f.project().sequences[0].tracks[0].clips[0].clone();
    let mut early = first.clone();
    early.id = serde_json::from_value(json!("00000000000000000000000000000099")).unwrap();
    early.start = first.end().unwrap();
    f.project_mut().unwrap().sequences[0].tracks[0]
        .clips
        .push(early);
    let out: Value = {
        let (json, entries) = unzip(&f.write().unwrap()).unwrap();
        assert_eq!(entries["journal"], b"J");
        assert_eq!(entries["thumbnails/a.jpg"], b"T");
        serde_json::from_slice(&json).unwrap()
    };
    assert_eq!(out["name"], "Renamed");
    assert_eq!(out["future_top"], json!({"a": [1, 2]}));
    assert_eq!(out["media"][0]["codec_notes"], "x");
    let clips = &out["sequences"][0]["tracks"][0]["clips"];
    assert_eq!(clips[0]["color_label"], "red");
    assert!(
        clips[1].get("color_label").is_none(),
        "unknown data stays on the element it came from"
    );
}

#[test]
fn newer_schema_opens_read_only_and_refuses_to_write() {
    let mut doc: Value = serde_json::from_slice(&fixture(SCHEMA_VERSION)).unwrap();
    doc["schema_version"] = json!(SCHEMA_VERSION + 1);
    doc["brand_new"] = json!(true);
    let bytes = container(&serde_json::to_vec(&doc).unwrap(), &[]);
    let mut f = ProjectFile::read(&bytes).unwrap();
    assert!(f.read_only());
    assert_eq!(f.found_version(), SCHEMA_VERSION + 1);
    assert_eq!(f.project().name, "Fixture v6");
    assert_eq!(f.write().unwrap_err().code(), "read_only");
    assert_eq!(f.project_mut().unwrap_err().code(), "read_only");
    assert_eq!(
        f.set_entry("peaks/x", vec![]).unwrap_err().code(),
        "read_only"
    );
    assert_eq!(
        save_bytes(&serde_json::to_string(f.project()).unwrap(), &bytes)
            .unwrap_err()
            .code(),
        "read_only"
    );
}

#[test]
fn newer_schema_that_no_longer_fits_our_shape_is_a_clear_error() {
    let bytes = container(br#"{"schema_version": 99, "projects": []}"#, &[]);
    let e = ProjectFile::read(&bytes).unwrap_err();
    assert_eq!(e.code(), "newer_version");
    assert!(e.to_string().contains("newer version"));
}

#[test]
fn migration_machinery_runs_every_step_in_order() {
    fn v1_to_v2(mut d: Value) -> Result<Value, FileError> {
        d["name"] = json!(format!("{}+2", d["name"].as_str().unwrap()));
        d["schema_version"] = json!(2);
        Ok(d)
    }
    fn v2_to_v3(mut d: Value) -> Result<Value, FileError> {
        d["name"] = json!(format!("{}+3", d["name"].as_str().unwrap()));
        d["schema_version"] = json!(3);
        Ok(d)
    }
    let doc: Value = serde_json::from_slice(&fixture(1)).unwrap();
    let out = migrate_with(&[v1_to_v2, v2_to_v3], 3, doc.clone(), 1).unwrap();
    assert_eq!(out["name"], "Fixture v1+2+3");
    assert_eq!(
        migrate_with(&[v1_to_v2, v2_to_v3], 3, doc.clone(), 2).unwrap()["name"],
        "Fixture v1+3"
    );
    // A step that forgets to bump the version, or a missing step, is an error rather than a loop or a silent skip.
    fn lazy(d: Value) -> Result<Value, FileError> {
        Ok(d)
    }
    assert!(migrate_with(&[lazy], 2, doc.clone(), 1).is_err());
    assert!(migrate_with(&[], 2, doc, 1).is_err());
}

#[test]
fn corrupt_and_hostile_input_is_an_error_not_a_panic() {
    let good = container(&fixture(1), &[("peaks/a", &[1, 2, 3])]);
    // Every truncation, and every single-byte corruption, must return (Ok or Err) without panicking.
    for n in 0..good.len() {
        let _ = ProjectFile::read(&good[..n]);
    }
    for i in 0..good.len() {
        let mut b = good.clone();
        b[i] ^= 0xFF;
        let _ = ProjectFile::read(&b);
    }
    assert_eq!(ProjectFile::read(b"").unwrap_err().code(), "corrupt");
    assert_eq!(
        ProjectFile::read(b"not a zip at all").unwrap_err().code(),
        "corrupt"
    );
    assert_eq!(
        ProjectFile::read(&good[..good.len() / 2])
            .unwrap_err()
            .code(),
        "corrupt"
    );
    let no_project = zip_up(b"{}", &BTreeMap::new()).unwrap();
    // `{}` in project.json: bad project; a zip without it: missing.
    assert_eq!(
        ProjectFile::read(&no_project).unwrap_err().code(),
        "bad_project"
    );
    let mut w = zip::ZipWriter::new(Cursor::new(Vec::new()));
    w.start_file("other", zip::write::SimpleFileOptions::default())
        .unwrap();
    let only_other = w.finish().unwrap().into_inner();
    assert_eq!(
        ProjectFile::read(&only_other).unwrap_err().code(),
        "missing_project"
    );
    for bad in [
        &b"null"[..],
        b"[]",
        b"{\"schema_version\":0}",
        b"{\"schema_version\":-1}",
        b"{\"schema_version\":\"1\"}",
    ] {
        assert_eq!(
            ProjectFile::read(&container(bad, &[])).unwrap_err().code(),
            "bad_project"
        );
    }
    // Deeply nested JSON hits serde_json's recursion limit instead of the stack.
    let deep = format!("{}{}", "[".repeat(100_000), "]".repeat(100_000));
    assert!(ProjectFile::read(&container(deep.as_bytes(), &[])).is_err());
}

#[test]
fn unsafe_entry_names_and_oversized_entries_are_refused() {
    for name in ["../evil", "/abs", "a/../b", "a\\b", ""] {
        let mut w = zip::ZipWriter::new(Cursor::new(Vec::new()));
        w.start_file(PROJECT_ENTRY, zip::write::SimpleFileOptions::default())
            .unwrap();
        w.write_all(&fixture(1)).unwrap();
        if !name.is_empty() {
            w.start_file(name, zip::write::SimpleFileOptions::default())
                .unwrap();
        }
        let bytes = w.finish().unwrap().into_inner();
        if !name.is_empty() {
            assert_eq!(
                ProjectFile::read(&bytes).unwrap_err().code(),
                "limits",
                "{name}"
            );
        }
    }
    let mut f = ProjectFile::read(&container(&fixture(1), &[])).unwrap();
    assert!(f.set_entry("../x", vec![]).is_err());
    assert!(f.set_entry(PROJECT_ENTRY, vec![]).is_err());
}

#[test]
fn save_bytes_creates_and_updates() {
    let json = String::from_utf8(fixture(SCHEMA_VERSION)).unwrap();
    let fresh = save_bytes(&json, &[]).unwrap();
    let opened: Value = serde_json::from_str(&open_json(&fresh).unwrap()).unwrap();
    assert_eq!(opened["project"]["name"], "Fixture v6");
    assert_eq!(opened["read_only"], false);
    assert_eq!(opened["migrated"], false);
    assert!(save_bytes("{", &[]).is_err());
    assert!(save_bytes(&json, b"junk").is_err());
    assert_eq!(open_json(b"junk").unwrap_err().code(), "corrupt");
}

#[test]
fn fingerprint_is_stable_size_aware_and_validated() {
    let data: Vec<u8> = (0..200_000u32).map(|i| (i * 31 % 251) as u8).collect();
    let w = FINGERPRINT_WINDOW;
    let fp = fingerprint(data.len() as u64, &data[..w], &data[data.len() - w..]).unwrap();
    assert!(fp.starts_with("b3-64k:200000:"));
    assert_eq!(fingerprint_size(&fp), Some(200_000));
    assert_eq!(
        fp,
        fingerprint(data.len() as u64, &data[..w], &data[data.len() - w..]).unwrap()
    );
    // Changing a byte inside the windows changes it; a byte in the unhashed middle does not (documented trade-off).
    let mut tail = data.clone();
    *tail.last_mut().unwrap() ^= 1;
    assert_ne!(
        fp,
        fingerprint(tail.len() as u64, &tail[..w], &tail[tail.len() - w..]).unwrap()
    );
    let mut mid = data.clone();
    mid[100_000] ^= 1;
    assert_eq!(
        fp,
        fingerprint(mid.len() as u64, &mid[..w], &mid[mid.len() - w..]).unwrap()
    );
    // Small files hash entirely; the same bytes at a different size differ.
    let small = fingerprint(10, &data[..10], &data[..10]).unwrap();
    assert_ne!(
        small,
        fingerprint(11, &data[..10], &data[..10]).unwrap_or_default()
    );
    assert!(fingerprint(10, &data[..9], &data[..10]).is_err());
    assert_eq!(fingerprint_size("garbage"), None);
}

#[test]
fn canvas_choice_round_trips_and_old_files_read_as_not_fixed() {
    // A v1 file written before the canvas flags existed: both read as "follows the first picture".
    let old = ProjectFile::read(&container(&fixture(1), &[])).unwrap();
    let s = &old.project().sequences[0];
    assert!(!s.size_fixed && !s.rate_fixed);
    // The flags stay out of the file while false (small, diff-friendly), and come back when set.
    let text = String::from_utf8_lossy(&old.write().unwrap()).into_owned();
    assert!(!text.contains("size_fixed"));
    let mut p = old.project().clone();
    p.sequences[0].size_fixed = true;
    p.sequences[0].resolution = crate::project::Resolution {
        width: 1080,
        height: 1350,
    };
    let bytes = save_bytes(&serde_json::to_string(&p).unwrap(), &[]).unwrap();
    let back = ProjectFile::read(&bytes).unwrap();
    let s = &back.project().sequences[0];
    assert!(s.size_fixed && !s.rate_fixed);
    assert_eq!((s.resolution.width, s.resolution.height), (1080, 1350));
}

#[test]
fn a_v1_file_opens_with_every_track_at_its_m1_behaviour_and_the_v2_one_keeps_its_track_props() {
    let old = ProjectFile::read(&container(&fixture(1), &[])).unwrap();
    assert_eq!(old.found_version(), 1);
    assert!(old.migrated());
    for t in &old.project().sequences[0].tracks {
        assert!(!t.hidden && !t.solo && t.height.is_none() && t.colour.is_none());
    }
    let new = ProjectFile::read(&container(&fixture(2), &[])).unwrap();
    let t = &new.project().sequences[0].tracks;
    assert!(t[0].hidden && t[0].height == Some(64) && t[0].colour.as_deref() == Some("#2de2d6"));
    assert!(t[1].solo);
    // Defaults are not written: a file that never used them stays as small as before.
    let json = String::from_utf8(
        old.write()
            .map(|b| open_json(&b).unwrap().into_bytes())
            .unwrap(),
    )
    .unwrap();
    assert!(
        !json.contains("\"hidden\"") && !json.contains("\"solo\"") && !json.contains("\"colour\"")
    );
}

#[test]
fn a_v4_file_opens_with_a_black_background_and_the_v5_one_keeps_its_blur() {
    use crate::project::{Background, BackgroundMode};
    let old = ProjectFile::read(&container(&fixture(4), &[])).unwrap();
    assert_eq!(old.found_version(), 4);
    assert!(old.migrated());
    assert_eq!(old.project().sequences[0].background, Background::default());
    // Black is not written: a file that never chose a background stays as small as before.
    let json = String::from_utf8(
        old.write()
            .map(|b| open_json(&b).unwrap().into_bytes())
            .unwrap(),
    )
    .unwrap();
    assert!(!json.contains("\"background\""));
    // A v5 file is one version behind now (round 16 added clip audio): it opens, migrates and keeps its blur.
    let new = ProjectFile::read(&container(&fixture(5), &[])).unwrap();
    assert!(new.migrated());
    let b = new.project().sequences[0].background;
    assert_eq!(
        (b.mode, b.colour, b.blur),
        (BackgroundMode::Blur, [18, 52, 86], 70)
    );
    // and it survives a save and reopen
    let back = ProjectFile::read(&new.write().unwrap()).unwrap();
    assert_eq!(back.project().sequences[0].background, b);
}

#[test]
fn a_v5_file_opens_with_plain_clips_and_the_v6_one_keeps_volume_and_fades() {
    use crate::{ClipAudio, Time};
    let old = ProjectFile::read(&container(&fixture(5), &[])).unwrap();
    assert_eq!(old.found_version(), 5);
    assert!(old.migrated());
    let clip = &old.project().sequences[0].tracks[0].clips[0];
    assert!(clip.audio.is_default());
    // A plain clip writes no `audio` key: a file that never used volume stays as small as before.
    let json = open_json(&old.write().unwrap()).unwrap();
    assert!(!json.contains("\"audio\":{"));
    let new = ProjectFile::read(&container(&fixture(6), &[])).unwrap();
    assert!(new.migrated(), "v6 now migrates to v7 (T2-04)");
    let want = ClipAudio {
        volume: 0.5,
        fade_in: Time::from_ticks(100),
        fade_out: Time::from_ticks(200),
        ..Default::default()
    };
    assert_eq!(new.project().sequences[0].tracks[0].clips[0].audio, want);
    let back = ProjectFile::read(&new.write().unwrap()).unwrap();
    assert_eq!(back.project().sequences[0].tracks[0].clips[0].audio, want);
}

#[test]
fn a_v7_file_opens_with_its_background_and_the_v8_one_keeps_an_image_background() {
    use crate::{BackgroundMode, ImageFit, MediaId};
    let old = ProjectFile::read(&container(&fixture(7), &[])).unwrap();
    assert_eq!(old.found_version(), 7);
    assert!(old.migrated());
    let b = old.project().sequences[0].background;
    assert_eq!(b.image, None);
    // An unused image writes no `image` or `image_fit` key: a file that never chose one stays as small as before.
    let json = open_json(&old.write().unwrap()).unwrap();
    assert!(!json.contains("\"image\":") && !json.contains("image_fit"));
    let new = ProjectFile::read(&container(&fixture(8), &[])).unwrap();
    assert_eq!(new.found_version(), 8);
    let b = new.project().sequences[0].background;
    assert_eq!(b.mode, BackgroundMode::Image);
    assert_eq!(b.image_fit, ImageFit::Blur);
    let id: MediaId =
        serde_json::from_value(serde_json::json!("00000000000000000000000000000011")).unwrap();
    assert_eq!(b.image, Some(id));
    let back = ProjectFile::read(&new.write().unwrap()).unwrap();
    assert_eq!(back.project().sequences[0].background, b);
    // The reference must name a picture the project holds: a file pointing at nothing (or at a sound) is refused, not opened half-broken.
    for bad in [
        "00000000000000000000000000000099",
        "00000000000000000000000000000010",
    ] {
        let mut doc: Value = serde_json::from_slice(&fixture(8)).unwrap();
        doc["sequences"][0]["background"]["image"] = Value::from(bad);
        if bad.ends_with("10") {
            doc["media"][0]["kind"] = Value::from("audio");
        }
        let bytes = serde_json::to_vec(&doc).unwrap();
        assert!(ProjectFile::read(&container(&bytes, &[])).is_err(), "{bad}");
    }
}

#[test]
fn a_v8_file_opens_unchanged_and_the_v9_one_keeps_its_text_track() {
    use crate::{TextAlign, TextFont, TrackKind};
    let old = ProjectFile::read(&container(&fixture(8), &[])).unwrap();
    assert_eq!(old.found_version(), 8);
    assert!(old.migrated());
    assert!(old
        .project()
        .sequences
        .iter()
        .flat_map(|s| &s.tracks)
        .all(|t| t.kind != TrackKind::Text && t.clips.iter().all(|c| c.text.is_none())));
    let json = open_json(&old.write().unwrap()).unwrap();
    assert!(!json.contains("\"text\":"));
    let new = ProjectFile::read(&container(&fixture(9), &[])).unwrap();
    assert_eq!(new.found_version(), 9);
    let track = new.project().sequences[0].tracks.last().unwrap();
    assert_eq!(track.kind, TrackKind::Text);
    let text = track.clips[0].text.as_deref().unwrap();
    assert_eq!(text.text, "Hello שלום\nمرحبا 你好");
    assert_eq!((text.font, text.align), (TextFont::Serif, TextAlign::Right));
    assert_eq!(text.stroke.unwrap().width, 0.08);
    let back = ProjectFile::read(&new.write().unwrap()).unwrap();
    assert_eq!(back.project(), new.project());
}

#[test]
fn a_v9_file_opens_unchanged_and_the_v10_one_keeps_its_subtitle_track() {
    let old = ProjectFile::read(&container(&fixture(9), &[])).unwrap();
    assert_eq!(old.found_version(), 9);
    assert!(old.migrated());
    assert!(old.project().sequences[0]
        .tracks
        .iter()
        .all(|t| t.subtitle_style.is_none()));
    let json = open_json(&old.write().unwrap()).unwrap();
    assert!(!json.contains("subtitle_style"));
    let new = ProjectFile::read(&container(&fixture(10), &[])).unwrap();
    let track = new.project().sequences[0].tracks.last().unwrap();
    let style = track.subtitle_style.as_deref().unwrap();
    assert_eq!(style.size, 0.055);
    assert_eq!(
        track.clips[0].text.as_deref().unwrap().text,
        "שלום, עולם\nمرحبا"
    );
    let back = ProjectFile::read(&new.write().unwrap()).unwrap();
    assert_eq!(back.project(), new.project());
}

#[test]
fn a_v10_file_opens_at_0_db_and_the_v11_one_keeps_its_mixer_gain() {
    let old = ProjectFile::read(&container(&fixture(10), &[])).unwrap();
    assert_eq!(old.found_version(), 10);
    assert!(old.migrated());
    assert!(old.project().sequences[0]
        .tracks
        .iter()
        .all(|t| t.gain_db == 0.0));
    let json = open_json(&old.write().unwrap()).unwrap();
    assert!(!json.contains("gain_db"));
    let new = ProjectFile::read(&container(&fixture(11), &[])).unwrap();
    let a1 = new.project().sequences[0]
        .tracks
        .iter()
        .find(|t| t.name == "A1")
        .unwrap();
    assert_eq!(a1.gain_db, -12.5);
    let back = ProjectFile::read(&new.write().unwrap()).unwrap();
    assert_eq!(back.project(), new.project());
}

#[test]
fn a_v11_file_opens_without_denoise_or_ducking_and_the_v12_one_keeps_both() {
    let old = ProjectFile::read(&container(&fixture(11), &[])).unwrap();
    assert_eq!(old.found_version(), 11);
    assert!(old.migrated());
    let tracks = &old.project().sequences[0].tracks;
    assert!(tracks.iter().all(|t| t.duck.is_none()));
    assert!(tracks
        .iter()
        .flat_map(|t| &t.clips)
        .all(|c| c.audio.denoise == 0.0));
    let json = open_json(&old.write().unwrap()).unwrap();
    assert!(!json.contains("denoise") && !json.contains("\"duck\""));
    let new = ProjectFile::read(&container(&fixture(12), &[])).unwrap();
    let tracks = &new.project().sequences[0].tracks;
    let a1 = tracks.iter().find(|t| t.name == "A1").unwrap();
    let duck = a1.duck.unwrap();
    assert_eq!(duck.amount_db, -18.0);
    assert_eq!(duck.attack.ticks(), 70_560_000);
    assert_eq!(duck.release.ticks(), 282_240_000);
    let v1 = tracks.iter().find(|t| t.name == "V1").unwrap();
    assert_eq!(v1.clips[0].audio.denoise, 0.75);
    assert_eq!(v1.clips[0].audio.volume, 0.5);
    let back = ProjectFile::read(&new.write().unwrap()).unwrap();
    assert_eq!(back.project(), new.project());
}

#[test]
fn a_v12_file_opens_without_word_times_and_the_v13_one_keeps_them() {
    let old = ProjectFile::read(&container(&fixture(12), &[])).unwrap();
    assert_eq!(old.found_version(), 12);
    assert!(old.migrated());
    assert!(old.project().sequences[0]
        .tracks
        .iter()
        .flat_map(|t| &t.clips)
        .all(|c| c.text.as_ref().is_none_or(|t| t.words.is_none())));
    let json = open_json(&old.write().unwrap()).unwrap();
    assert!(!json.contains("\"words\""));
    let new = ProjectFile::read(&container(&fixture(13), &[])).unwrap();
    let cue = new.project().sequences[0]
        .tracks
        .iter()
        .filter(|t| t.subtitle_style.is_some())
        .flat_map(|t| &t.clips)
        .find_map(|c| c.text.as_ref().and_then(|t| t.words.clone()))
        .unwrap();
    assert_eq!(cue.len(), 2);
    assert_eq!(cue[0].text, "שלום");
    assert_eq!(cue[1].start.ticks(), 352_800_000);
    let back = ProjectFile::read(&new.write().unwrap()).unwrap();
    assert_eq!(back.project(), new.project());
}

#[test]
fn a_v13_file_opens_without_motion_or_karaoke_and_the_v14_one_keeps_them() {
    let old = ProjectFile::read(&container(&fixture(13), &[])).unwrap();
    assert_eq!(old.found_version(), 13);
    assert!(old.migrated());
    let texts = |f: &ProjectFile| -> Vec<crate::TextContent> {
        f.project().sequences[0]
            .tracks
            .iter()
            .flat_map(|t| t.clips.iter().filter_map(|c| c.text.as_deref().cloned()))
            .collect()
    };
    assert!(texts(&old)
        .iter()
        .all(|t| t.motion.is_none() && t.highlight.is_none() && !t.balance));
    let json = open_json(&old.write().unwrap()).unwrap();
    assert!(!json.contains("\"motion\"") && !json.contains("\"balance\""));
    let new = ProjectFile::read(&container(&fixture(14), &[])).unwrap();
    let all = texts(&new);
    let title = all.iter().find_map(|t| t.motion).unwrap();
    assert_eq!(title.enter.unwrap().preset, crate::MotionPreset::Typewriter);
    assert_eq!(title.out.unwrap().by, crate::MotionUnit::Word);
    assert_eq!(title.repeat.unwrap().duration.ticks(), 705_600_000);
    let cue = all.iter().find(|t| t.words.is_some()).unwrap();
    assert_eq!(cue.highlight, Some([255, 212, 0]));
    assert!(cue.balance);
    let back = ProjectFile::read(&new.write().unwrap()).unwrap();
    assert_eq!(back.project(), new.project());
}

#[test]
fn a_v14_file_opens_without_presets_and_the_v15_one_keeps_them() {
    let old = ProjectFile::read(&container(&fixture(14), &[])).unwrap();
    assert_eq!(old.found_version(), 14);
    assert!(old.migrated());
    let seq = &old.project().sequences[0];
    assert!(seq
        .tracks
        .iter()
        .all(|t| t.fx.is_none() && t.clips.iter().all(|c| c.audio.fx.is_none())));
    assert!(!open_json(&old.write().unwrap()).unwrap().contains("\"fx\""));
    let new = ProjectFile::read(&container(&fixture(15), &[])).unwrap();
    let seq = &new.project().sequences[0];
    let clip_fx = seq.tracks[0].clips[0].audio.fx.unwrap();
    assert_eq!(clip_fx.preset, crate::AudioPreset::VoiceClarity);
    assert_eq!(clip_fx.amount, 0.8);
    let track_fx = seq.tracks.iter().find_map(|t| t.fx).unwrap();
    assert_eq!(track_fx.preset, crate::AudioPreset::Podcast);
    let back = ProjectFile::read(&new.write().unwrap()).unwrap();
    assert_eq!(back.project(), new.project());
}

#[test]
fn a_v15_file_opens_without_graphics_and_the_v16_one_keeps_them() {
    let texts = |f: &ProjectFile| -> Vec<crate::TextContent> {
        f.project().sequences[0]
            .tracks
            .iter()
            .flat_map(|t| t.clips.iter().filter_map(|c| c.text.as_deref().cloned()))
            .collect()
    };
    let old = ProjectFile::read(&container(&fixture(15), &[])).unwrap();
    assert_eq!(old.found_version(), 15);
    assert!(old.migrated());
    assert_eq!(old.project().schema_version, SCHEMA_VERSION);
    assert!(texts(&old).iter().all(|t| t.shape.is_none()));
    assert!(!open_json(&old.write().unwrap())
        .unwrap()
        .contains("\"shape\""));
    let new = ProjectFile::read(&container(&fixture(16), &[])).unwrap();
    let shapes: Vec<_> = texts(&new)
        .into_iter()
        .filter_map(|t| t.shape.clone())
        .collect();
    let kinds: Vec<_> = shapes.iter().map(|s| s.kind).collect();
    assert_eq!(
        kinds,
        [
            crate::ShapeKind::RoundedRect,
            crate::ShapeKind::Arrow,
            crate::ShapeKind::Svg
        ]
    );
    assert_eq!(shapes[0].fill_opacity, 0.5);
    assert!(shapes[2].svg.as_deref().unwrap().contains("viewBox"));
    let back = ProjectFile::read(&new.write().unwrap()).unwrap();
    assert_eq!(back.project(), new.project());
}

#[test]
fn a_v16_file_opens_without_beats_or_voice_effects_and_the_v17_one_keeps_them() {
    let old = ProjectFile::read(&container(&fixture(16), &[])).unwrap();
    assert_eq!(old.found_version(), 16);
    assert!(old.migrated());
    let seq = &old.project().sequences[0];
    assert!(seq
        .markers
        .iter()
        .all(|m| m.kind != crate::MarkerKind::Beat));
    assert!(seq
        .tracks
        .iter()
        .all(|t| t.clips.iter().all(|c| c.audio.voice.is_none())));
    let json = open_json(&old.write().unwrap()).unwrap();
    assert!(!json.contains("\"voice\"") && !json.contains("\"beat\""));
    let new = ProjectFile::read(&container(&fixture(SCHEMA_VERSION), &[])).unwrap();
    assert!(!new.migrated());
    let seq = &new.project().sequences[0];
    let beat = seq
        .markers
        .iter()
        .find(|m| m.kind == crate::MarkerKind::Beat)
        .unwrap();
    assert_eq!(beat.time.ticks(), 352_800_000);
    let voice = seq.tracks[0].clips[0].audio.voice.unwrap();
    assert_eq!(voice.effect, crate::VoiceEffect::Robot);
    assert_eq!(voice.amount, 0.6);
    let back = ProjectFile::read(&new.write().unwrap()).unwrap();
    assert_eq!(back.project(), new.project());
}

#[test]
fn a_v17_file_opens_without_effects_and_the_v18_one_keeps_them() {
    let old = ProjectFile::read(&container(&fixture(17), &[])).unwrap();
    assert_eq!(old.found_version(), 17);
    assert!(old.migrated());
    assert!(old.project().sequences[0].tracks.iter().all(|t| t
        .clips
        .iter()
        .all(|c| c.effects.is_empty() && c.transition.is_none())));
    let json = open_json(&old.write().unwrap()).unwrap();
    assert!(!json.contains("\"effects\"") && !json.contains("\"transition\""));
    let new = ProjectFile::read(&container(&fixture(SCHEMA_VERSION), &[])).unwrap();
    assert!(!new.migrated());
    let clip = &new.project().sequences[0].tracks[1].clips[1];
    assert_eq!(clip.effects.len(), 2);
    assert_eq!(clip.effects[0].effect, "overcut.vignette");
    assert!(clip.effects[0].values[1].is_animated());
    assert!(!clip.effects[1].enabled);
    let t = clip.transition.as_ref().unwrap();
    assert_eq!(t.effect, "overcut.wipe");
    assert_eq!(t.duration.ticks(), 352_800_000);
    let back = ProjectFile::read(&new.write().unwrap()).unwrap();
    assert_eq!(back.project(), new.project());
}

#[test]
fn a_v18_file_opens_with_normal_blend_and_the_v19_one_keeps_its_mode() {
    let old = ProjectFile::read(&container(&fixture(18), &[])).unwrap();
    assert_eq!(old.found_version(), 18);
    assert!(old.migrated());
    assert!(old.project().sequences[0]
        .tracks
        .iter()
        .all(|t| t.clips.iter().all(|c| c.blend.is_normal())));
    assert!(!open_json(&old.write().unwrap())
        .unwrap()
        .contains("\"blend\""));
    let new = ProjectFile::read(&container(&fixture(SCHEMA_VERSION), &[])).unwrap();
    assert!(!new.migrated());
    let multiplied = new.project().sequences[0]
        .tracks
        .iter()
        .flat_map(|t| &t.clips)
        .filter(|c| c.blend == crate::BlendMode::Multiply)
        .count();
    assert_eq!(multiplied, 1);
    let lut = new.project().sequences[0]
        .tracks
        .iter()
        .flat_map(|t| &t.clips)
        .flat_map(|c| &c.effects)
        .find_map(|e| e.lut.as_ref())
        .unwrap();
    assert_eq!(lut.name, "warm-film.cube");
    let back = ProjectFile::read(&new.write().unwrap()).unwrap();
    assert_eq!(back.project(), new.project());
}

#[test]
fn a_v19_file_opens_without_masks_and_the_v20_one_keeps_them() {
    let old = ProjectFile::read(&container(&fixture(19), &[])).unwrap();
    assert_eq!(old.found_version(), 19);
    assert!(old.migrated());
    assert!(old.project().sequences[0]
        .tracks
        .iter()
        .all(|t| t.clips.iter().all(|c| c.masks.is_empty())));
    assert!(!open_json(&old.write().unwrap())
        .unwrap()
        .contains("\"masks\""));
    let new = ProjectFile::read(&container(&fixture(20), &[])).unwrap();
    assert_eq!(new.found_version(), 20);
    let masks: Vec<_> = new.project().sequences[0]
        .tracks
        .iter()
        .flat_map(|t| &t.clips)
        .flat_map(|c| &c.masks)
        .collect();
    assert_eq!(masks.len(), 2);
    assert!(masks[0].invert && masks[0].feather.is_animated());
    assert!(!masks[1].enabled);
    assert!(matches!(masks[1].shape, crate::MaskShape::Polygon { .. }));
    let back = ProjectFile::read(&new.write().unwrap()).unwrap();
    assert_eq!(back.project(), new.project());
}

#[test]
fn a_v20_file_opens_without_nesting_and_the_v21_one_keeps_its_nested_clip_and_adjustment_layer() {
    let old = ProjectFile::read(&container(&fixture(20), &[])).unwrap();
    assert!(old.migrated());
    let clips = |p: &crate::Project| -> Vec<crate::Clip> {
        p.sequences
            .iter()
            .flat_map(|s| &s.tracks)
            .flat_map(|t| t.clips.clone())
            .collect()
    };
    assert!(clips(old.project())
        .iter()
        .all(|c| !c.adjustment && c.nested.is_none()));
    let new = ProjectFile::read(&container(&fixture(21), &[])).unwrap();
    let p = new.project();
    assert_eq!(p.sequences.len(), 2);
    let all = clips(p);
    let nested = all.iter().find(|c| c.nested.is_some()).unwrap();
    assert_eq!(nested.nested, Some(p.sequences[1].id));
    assert_eq!(p.nest_depth(p.sequences[0].id), Some(1));
    let adj = all.iter().find(|c| c.adjustment).unwrap();
    assert_eq!(adj.effects.len(), 1);
    let back = ProjectFile::read(&new.write().unwrap()).unwrap();
    assert_eq!(back.project(), new.project());
}

#[test]
fn a_v21_file_opens_without_ramps_and_the_v22_one_keeps_its_speed_ramp() {
    let old = ProjectFile::read(&container(&fixture(21), &[])).unwrap();
    assert!(old.migrated());
    let clips = |p: &crate::Project| -> Vec<crate::Clip> {
        p.sequences
            .iter()
            .flat_map(|s| &s.tracks)
            .flat_map(|t| t.clips.clone())
            .collect()
    };
    assert!(clips(old.project()).iter().all(|c| c.ramp.is_none()));
    assert!(!open_json(&old.write().unwrap())
        .unwrap()
        .contains("\"ramp\""));
    let new = ProjectFile::read(&container(&fixture(22), &[])).unwrap();
    assert!(!new.migrated());
    let all = clips(new.project());
    let ramped: Vec<_> = all.iter().filter(|c| c.ramp.is_some()).collect();
    assert_eq!(ramped.len(), 1);
    let r = ramped[0].ramp.as_ref().unwrap();
    assert_eq!(r.points.len(), 3);
    assert!(r.points[0].smooth && !r.points[1].smooth);
    let back = ProjectFile::read(&new.write().unwrap()).unwrap();
    assert_eq!(back.project(), new.project());
}
