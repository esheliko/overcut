use super::*;
use app_model::{
    BackgroundMode, Clip, Easing, MediaKind, MotionPreset, Project, Rational, SeqIds, TextAlign,
    Time, TrackKind, TICKS_PER_SECOND,
};
use std::io::Write;

const MAC_9: &str = include_str!("../../fixtures/capcut-mac-9.json");

fn import_text(text: &str) -> Result<Imported, ImportError> {
    import_files(
        &BTreeMap::from([("draft_info.json".to_string(), text.to_string())]),
        &mut SeqIds::default(),
    )
}

fn sec(us: i64) -> Time {
    Time::from_micros(us).unwrap()
}

fn tracks(p: &Project, kind: TrackKind) -> Vec<&app_model::Track> {
    p.sequences[0]
        .tracks
        .iter()
        .filter(|t| t.kind == kind)
        .collect()
}

fn zip_of(files: &[(&str, &[u8])]) -> Vec<u8> {
    let mut w = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    for (name, bytes) in files {
        w.start_file(*name, zip::write::SimpleFileOptions::default())
            .unwrap();
        w.write_all(bytes).unwrap();
    }
    w.finish().unwrap().into_inner()
}

fn note(list: &[Note], what: &str) -> u32 {
    list.iter().find(|n| n.what == what).map_or(0, |n| n.count)
}

#[test]
fn a_full_draft_becomes_a_valid_project_with_its_canvas_and_rate() {
    let out = import_text(MAC_9).unwrap();
    let p = &out.project;
    p.validate().unwrap();
    let s = &p.sequences[0];
    assert_eq!((s.resolution.width, s.resolution.height), (1080, 1920));
    assert_eq!(s.frame_rate, Rational { num: 30, den: 1 });
    assert!(
        s.size_fixed && s.rate_fixed,
        "adding media must not reshape CapCut's canvas"
    );
    assert_eq!(out.report.app, "CapCut 9.5.0");
    assert_eq!(out.report.file, "draft_info.json");
    assert_eq!(p.name, "CapCut project");
    // Picture tracks bottom to top as in CapCut (video, text, effects, filters), then the video's sound, then the music.
    let kinds: Vec<TrackKind> = s.tracks.iter().map(|t| t.kind).collect();
    assert_eq!(
        kinds,
        [
            TrackKind::Video,
            TrackKind::Text,
            TrackKind::Video,
            TrackKind::Video,
            TrackKind::Audio,
            TrackKind::Audio
        ]
    );
    assert_eq!(
        (
            out.report.clips,
            out.report.titles,
            out.report.sounds,
            out.report.transitions,
            out.report.effects
        ),
        (3, 2, 1, 1, 2)
    );
}

#[test]
fn clips_keep_their_place_trim_and_speed() {
    let p = import_text(MAC_9).unwrap().project;
    let v = &tracks(&p, TrackKind::Video)[0].clips;
    assert_eq!(v.len(), 3, "the hidden clip is left out");
    assert_eq!(
        (v[0].start, v[0].duration, v[0].source_in),
        (Time::ZERO, sec(3_000_000), sec(2_000_000))
    );
    assert_eq!(v[0].speed, Rational { num: 1, den: 1 });
    assert_eq!(
        (v[1].start, v[1].duration),
        (sec(3_000_000), sec(2_000_000))
    );
    assert_eq!(
        v[1].speed,
        Rational { num: 2, den: 1 },
        "source 4 s over 2 s on the timeline"
    );
    assert_eq!(v[1].source_len(), Some(sec(4_000_000)));
    assert_eq!(
        p.media.iter().find(|m| m.id == v[2].media).unwrap().kind,
        MediaKind::Image
    );
    assert_eq!(v[2].speed, Rational { num: 1, den: 1 });
}

#[test]
fn a_video_with_sound_gets_a_linked_sound_clip_and_one_without_does_not() {
    let p = import_text(MAC_9).unwrap().project;
    let v = &tracks(&p, TrackKind::Video)[0].clips;
    let a = tracks(&p, TrackKind::Audio);
    let own = &a[0].clips;
    assert_eq!(
        own.len(),
        1,
        "beach.mp4 has sound, C0148 has none, the photo has none"
    );
    assert_eq!(own[0].media, v[0].media);
    assert_eq!(own[0].link, v[0].link);
    assert!(own[0].link.is_some());
    assert_eq!(
        (own[0].start, own[0].duration, own[0].source_in),
        (v[0].start, v[0].duration, v[0].source_in)
    );
    assert_eq!(own[0].audio.fade_in, sec(250_000));
    assert!(v[1].link.is_none());
}

#[test]
fn music_keeps_volume_fades_and_trim_and_is_marked_as_capcut_library() {
    let out = import_text(MAC_9).unwrap();
    let p = &out.project;
    let music = &tracks(p, TrackKind::Audio)[1].clips[0];
    assert!((music.audio.volume - 0.6).abs() < 1e-6);
    assert_eq!(
        (music.audio.fade_in, music.audio.fade_out),
        (sec(1_000_000), sec(2_000_000))
    );
    assert_eq!(music.source_in, sec(10_000_000));
    let m = out
        .report
        .media
        .iter()
        .find(|m| m.media == music.media)
        .unwrap();
    assert!(
        m.capcut_library,
        "a file under CapCut's own folders exists only where CapCut ran"
    );
    assert_eq!(m.name, "7123.m4a");
    let beach = out
        .report
        .media
        .iter()
        .find(|m| m.name == "beach.mp4")
        .unwrap();
    assert!(!beach.capcut_library);
}

#[test]
fn media_are_named_by_file_and_found_by_path_on_the_desktop() {
    let p = import_text(MAC_9).unwrap().project;
    let names: Vec<&str> = p.media.iter().map(|m| m.name.as_str()).collect();
    assert_eq!(
        names,
        ["beach.mp4", "C0148.MP4", "IMG_0042.JPG", "7123.m4a"],
        "one item per file, a Windows path too"
    );
    assert_eq!(
        p.media[0].uri,
        "path:/Users/someone/Movies/Holiday/beach.mp4"
    );
    assert_eq!(p.media[0].duration, Some(sec(12_000_000)));
    assert_eq!(p.media[2].duration, None, "a photo has no length");
    assert!(
        p.media.iter().all(|m| m.hash.is_none()),
        "relinked by name: no fingerprint to mismatch"
    );
}

#[test]
fn transform_maps_half_canvas_units_with_y_up_and_keeps_keyframes() {
    let p = import_text(MAC_9).unwrap().project;
    let c = &tracks(&p, TrackKind::Video)[0].clips[1];
    let t = &c.transform;
    assert_eq!(t.position_x.value, 0.25);
    assert_eq!(
        t.position_y.value, -0.25,
        "CapCut's +y is up, OverCut's is down"
    );
    assert_eq!(t.rotation.value, 10.0);
    assert!((t.opacity.value - 0.8).abs() < 1e-9);
    assert!(t.flip_h && !t.flip_v);
    assert_eq!(t.scale_x.keys.len(), 2);
    assert_eq!(t.scale_x.keys[1].t, sec(1_000_000));
    assert_eq!(t.scale_x.keys[1].v, 1.2);
    assert_eq!(t.scale_y.keys, t.scale_x.keys);
    assert_eq!(t.scale_x.keys[0].easing, Easing::Linear);
    // Crop from the material's corners.
    assert!((t.crop_left.value - 0.1).abs() < 1e-9 && (t.crop_right.value - 0.1).abs() < 1e-9);
    assert_eq!(t.crop_top.value, 0.0);
}

#[test]
fn the_transition_moves_to_the_clip_after_the_cut() {
    let p = import_text(MAC_9).unwrap().project;
    let v = &tracks(&p, TrackKind::Video)[0].clips;
    assert!(v[0].transition.is_none());
    let tr = v[1].transition.as_ref().unwrap();
    assert_eq!(tr.effect, "overcut.zoom-in", "CapCut's Pull in");
    assert_eq!(tr.duration, sec(500_000));
    assert_eq!(
        tr.version,
        app_fx::builtin("overcut.zoom-in").unwrap().manifest.version
    );
}

#[test]
fn titles_keep_words_colour_size_place_shadow_and_animation() {
    let p = import_text(MAC_9).unwrap().project;
    let t = &tracks(&p, TrackKind::Text)[0].clips;
    assert_eq!(t.len(), 2);
    let a = t[0].text.as_ref().unwrap();
    assert_eq!(a.text, "Hello beach 👋");
    assert_eq!(a.colour, [255, 214, 0]);
    // Size 15 on a 1080 x 1920 canvas: 7% of the short side, as a fraction of the height.
    assert!((a.size - 0.07 * 1080.0 / 1920.0).abs() < 1e-9);
    assert_eq!(a.align, TextAlign::Center);
    assert!(a.shadow.is_some());
    assert!(
        a.stroke.is_none(),
        "an empty border colour draws no outline"
    );
    let m = a.motion.unwrap();
    assert_eq!(m.enter.unwrap().preset, MotionPreset::Typewriter);
    assert_eq!(m.enter.unwrap().duration, sec(800_000));
    assert_eq!(
        m.out.unwrap().preset,
        MotionPreset::Fade,
        "an unknown animation becomes a fade"
    );
    assert_eq!(
        t[0].transform.position_y.value, 0.3,
        "0.6 half-heights down"
    );
    assert_eq!((t[0].start, t[0].duration), (sec(500_000), sec(2_500_000)));
    let b = t[1].text.as_ref().unwrap();
    assert_eq!(b.align, TextAlign::Left);
    assert_eq!(b.stroke.unwrap().colour, [0, 0, 0]);
    assert_eq!(b.background.unwrap().colour, [0x20, 0x20, 0x20]);
    assert!((b.background.unwrap().opacity - 0.5).abs() < 1e-9);
}

#[test]
fn effects_and_filters_become_adjustment_layers_and_unknown_ones_are_listed() {
    let out = import_text(MAC_9).unwrap();
    let v = tracks(&out.project, TrackKind::Video);
    let fx: Vec<&Clip> = v[1].clips.iter().chain(&v[2].clips).collect();
    assert_eq!(fx.len(), 2);
    assert!(fx.iter().all(|c| c.adjustment && c.media == MediaId::NONE));
    assert_eq!(fx[0].effects[0].effect, "overcut.vhs");
    assert_eq!(
        fx[1].effects[0].effect, "overcut.look-noir",
        "CapCut's B&W filter"
    );
    assert_eq!(
        note(&out.report.left_out, "effect"),
        1,
        "Sparkle Stars has no match"
    );
}

#[test]
fn the_report_counts_what_came_close_and_what_was_left_out() {
    let r = import_text(MAC_9).unwrap().report;
    assert_eq!(note(&r.left_out, "hidden_clip"), 1);
    assert_eq!(note(&r.left_out, "sticker"), 1);
    assert_eq!(note(&r.left_out, "mask"), 1);
    assert_eq!(note(&r.left_out, "keyframes_other"), 1);
    assert_eq!(note(&r.close, "speed_curve"), 1);
    assert_eq!(note(&r.close, "transition"), 1);
    assert_eq!(note(&r.close, "text_ranges"), 1);
    assert_eq!(note(&r.close, "text_animation"), 1);
}

#[test]
fn a_blur_canvas_becomes_the_blurred_background() {
    let p = import_text(MAC_9).unwrap().project;
    let b = p.sequences[0].background;
    assert_eq!(b.mode, BackgroundMode::Blur);
    assert_eq!(b.blur, 38);
}

#[test]
fn clip_edges_snap_to_frames_and_touching_clips_still_touch() {
    // 30 fps: 1 001 000 us is 30.03 frames -> frame 30; the next clip starts at the same microsecond.
    let doc = MAC_9
        .replace("\"start\": 0, \"duration\": 3000000 },\n          \"source_timerange\": { \"start\": 2000000", "\"start\": 0, \"duration\": 3001000 },\n          \"source_timerange\": { \"start\": 2000000")
        .replace("\"start\": 3000000, \"duration\": 2000000 },\n          \"source_timerange\": { \"start\": 0, \"duration\": 4000000", "\"start\": 3001000, \"duration\": 1999000 },\n          \"source_timerange\": { \"start\": 0, \"duration\": 4000000");
    assert_ne!(doc, MAC_9);
    let p = import_text(&doc).unwrap().project;
    let v = &tracks(&p, TrackKind::Video)[0].clips;
    assert_eq!(v[0].end(), Some(v[1].start));
    assert_eq!(v[1].start.ticks() % (TICKS_PER_SECOND / 30), 0);
    assert!(
        v[1].transition.is_some(),
        "still touching, so the transition is kept"
    );
}

#[test]
fn a_reversed_clip_reads_the_mirrored_window() {
    let doc = MAC_9.replacen("\"reverse\": false", "\"reverse\": true", 1);
    let out = import_text(&doc).unwrap();
    let c = &tracks(&out.project, TrackKind::Video)[0].clips[0];
    assert!(c.reverse);
    // 12 s of media, CapCut's window 2..5 s into the reversed copy = 7..10 s of the original.
    assert_eq!(c.source_window(), Some((sec(7_000_000), sec(10_000_000))));
    assert!(
        tracks(&out.project, TrackKind::Audio)
            .iter()
            .flat_map(|t| &t.clips)
            .all(|a| a.media != c.media),
        "a reversed clip plays no sound in OverCut"
    );
    assert_eq!(note(&out.report.close, "reverse"), 1);
}

#[test]
fn the_nested_main_timeline_wins_over_the_root_copies() {
    let root = MAC_9.replace("Hello beach", "Old root copy");
    let proj =
        br#"{"main_timeline_id":"C1EF-1","timelines":[{"id":"C1EF-1","name":"Timeline 01"}]}"#;
    let zip = zip_of(&[
        ("My trip/draft_info.json", root.as_bytes()),
        (
            "My trip/draft_meta_info.json",
            br#"{"draft_name":"My trip"}"#,
        ),
        ("My trip/Timelines/project.json", proj),
        ("My trip/Timelines/C1EF-1/draft_info.json", MAC_9.as_bytes()),
        ("My trip/Resources/huge.bin", &[0u8; 1024]),
    ]);
    let out = import_zip(&zip, &mut SeqIds::default()).unwrap();
    assert_eq!(out.project.name, "My trip");
    assert_eq!(out.report.file, "Timelines/C1EF-1/draft_info.json");
    let t = &tracks(&out.project, TrackKind::Text)[0].clips[0];
    assert_eq!(t.text.as_ref().unwrap().text, "Hello beach 👋");
}

#[test]
fn without_a_nested_timeline_the_newest_root_file_wins() {
    let older = MAC_9
        .replace("Hello beach", "Older")
        .replace("\"update_time\": 1790000000000000", "\"update_time\": 1");
    let zip = zip_of(&[
        ("draft_content.json", older.as_bytes()),
        ("draft_info.json", MAC_9.as_bytes()),
    ]);
    let out = import_zip(&zip, &mut SeqIds::default()).unwrap();
    assert_eq!(out.report.file, "draft_info.json");
    let zip = zip_of(&[("p/draft_content.json", MAC_9.as_bytes())]);
    assert_eq!(
        import_zip(&zip, &mut SeqIds::default())
            .unwrap()
            .report
            .file,
        "draft_content.json"
    );
}

#[test]
fn an_encrypted_draft_is_named_as_such() {
    let cipher: Vec<u8> = (0..4096u32)
        .map(|i| (i.wrapping_mul(2_654_435_761) >> 13) as u8)
        .collect();
    let zip = zip_of(&[
        ("draft_content.json", &cipher),
        ("draft_meta_info.json", b"{}"),
    ]);
    assert_eq!(
        import_zip(&zip, &mut SeqIds::default()).unwrap_err(),
        ImportError::Encrypted
    );
    let err = import_json(&cipher, "0123456789abcdef0123456789abcdef").unwrap_err();
    assert!(err.contains("\"code\":\"encrypted\""), "{err}");
    // A readable copy next to an encrypted one is used (JianYing 9 keeps draft_info.json plain).
    let zip = zip_of(&[
        ("draft_content.json", &cipher),
        ("draft_info.json", MAC_9.as_bytes()),
    ]);
    assert!(import_zip(&zip, &mut SeqIds::default()).is_ok());
}

#[test]
fn other_files_are_refused_with_a_reason() {
    assert!(matches!(
        import_text("{\"hello\": 1}"),
        Err(ImportError::NotCapcut(_))
    ));
    assert!(matches!(
        import_text("{\"tracks\": [], \"materials\""),
        Err(ImportError::NotCapcut(_))
    ));
    assert_eq!(
        import_text("{\"tracks\": [], \"materials\": {}}").unwrap_err(),
        ImportError::Empty
    );
    // An OverCut project file is a zip with project.json: not a CapCut project.
    let zip = zip_of(&[("project.json", b"{\"schema_version\": 22}")]);
    assert!(matches!(
        import_zip(&zip, &mut SeqIds::default()),
        Err(ImportError::NotCapcut(_))
    ));
    assert!(matches!(
        import_zip(b"PK\x03\x04 broken", &mut SeqIds::default()),
        Err(ImportError::Corrupt(_))
    ));
}

#[test]
fn a_picked_folder_arrives_as_a_bundle_and_the_answer_is_json() {
    let bundle = serde_json::json!({ "capcut_files": {
        "Trip/draft_info.json": MAC_9,
        "Trip/draft_meta_info.json": "{\"draft_name\": \"Trip\"}",
    }})
    .to_string();
    let out = import_json(bundle.as_bytes(), "0123456789abcdef0123456789abcdef").unwrap();
    let v: serde_json::Value = serde_json::from_str(&out).unwrap();
    assert_eq!(v["project"]["name"], "Trip");
    assert_eq!(v["report"]["clips"], 3);
    assert!(v["report"]["left_out"]
        .as_array()
        .unwrap()
        .iter()
        .any(|n| n["what"] == "sticker"));
    let p: Project = serde_json::from_value(v["project"].clone()).unwrap();
    p.validate().unwrap();
    assert!(import_json(bundle.as_bytes(), "not hex").is_err());
}

#[test]
fn ids_are_unique_and_follow_the_seed() {
    let one = |seed: &str| import_json(MAC_9.as_bytes(), seed).unwrap();
    let a = one("0123456789abcdef0123456789abcdef");
    assert_eq!(
        a,
        one("0123456789abcdef0123456789abcdef"),
        "deterministic for a seed"
    );
    assert_ne!(a, one("fedcba9876543210fedcba9876543210"));
    let mut ids = SeededIds::new(u128::MAX);
    let mut seen = std::collections::HashSet::new();
    for _ in 0..10_000 {
        let id = ids.next_id();
        assert_ne!(id.as_u128(), 0);
        assert!(seen.insert(id));
    }
}

#[test]
fn ntsc_rates_are_stored_exactly() {
    let p = import_text(&MAC_9.replace("\"fps\": 30.0", "\"fps\": 29.97002997"))
        .unwrap()
        .project;
    assert_eq!(
        p.sequences[0].frame_rate,
        Rational {
            num: 30_000,
            den: 1001
        }
    );
    p.validate().unwrap();
}

#[test]
fn damaged_drafts_never_panic() {
    // Every truncation of the draft, and every value swapped for a wrong type, is an error or a valid project.
    for n in (0..MAC_9.len()).step_by(97) {
        if !MAC_9.is_char_boundary(n) {
            continue;
        }
        if let Ok(out) = import_text(&MAC_9[..n]) {
            out.project.validate().unwrap();
        }
    }
    for (from, to) in [
        ("\"duration\": 3000000", "\"duration\": -5"),
        ("\"duration\": 2000000", "\"duration\": \"x\""),
        ("\"fps\": 30.0", "\"fps\": 0"),
        ("\"width\": 1080", "\"width\": 1e300"),
        ("\"scale\": { \"x\": 1.5", "\"scale\": { \"x\": -3"),
        ("\"values\": [1.2]", "\"values\": [\"big\"]"),
        ("\"segments\": [", "\"segments\": [null, 4, "),
        ("\"content\": \"{", "\"content\": \"not json {"),
        (
            "\"speed\": 2.0, \"volume\": 0.5",
            "\"speed\": 1e-9, \"volume\": 99",
        ),
        ("\"time_offset\": 1000000", "\"time_offset\": -1000000"),
    ] {
        let doc = MAC_9.replacen(from, to, 1);
        assert_ne!(doc, MAC_9, "{from}");
        match import_text(&doc) {
            Ok(out) => out.project.validate().unwrap(),
            Err(e) => assert!(!matches!(e, ImportError::BadProject(_)), "{from}: {e}"),
        }
    }
}

/// Real drafts that are not checked in (app-authored folders hold personal paths). `CAPCUT_DRAFTS=<dir of project folders> cargo test -p
/// app-interchange real -- --ignored` imports every folder in it.
#[test]
#[ignore = "needs CAPCUT_DRAFTS"]
fn real_drafts_import() {
    let Some(dir) = std::env::var_os("CAPCUT_DRAFTS") else {
        return;
    };
    for entry in std::fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        let mut files = BTreeMap::new();
        let mut stack = vec![path.clone()];
        while let Some(d) = stack.pop() {
            for e in std::fs::read_dir(&d).unwrap() {
                let p = e.unwrap().path();
                if p.is_dir() {
                    stack.push(p);
                } else if let Ok(t) = std::fs::read(&p) {
                    let rel = p
                        .strip_prefix(&path)
                        .unwrap()
                        .to_string_lossy()
                        .replace('\\', "/");
                    files.insert(rel, String::from_utf8_lossy(&t).into_owned());
                }
            }
        }
        match import_files(&files, &mut SeqIds::default()) {
            Ok(out) => {
                out.project.validate().unwrap();
                eprintln!(
                    "{}: {}",
                    path.display(),
                    serde_json::to_string(&out.report).unwrap()
                );
            }
            Err(e) => eprintln!("{}: {e}", path.display()),
        }
    }
}

#[test]
fn overlapping_clips_on_one_track_move_to_an_extra_track() {
    // Tool-written drafts can stack two titles at the same time on one track (seen in a JianYing 9 sample).
    let doc = MAC_9.replace("\"start\": 4000000, \"duration\": 2000000 },\n          \"source_timerange\": { \"start\": 0, \"duration\": 2000000 }", "\"start\": 1000000, \"duration\": 2000000 },\n          \"source_timerange\": { \"start\": 0, \"duration\": 2000000 }");
    assert_ne!(doc, MAC_9);
    let out = import_text(&doc).unwrap();
    let t = tracks(&out.project, TrackKind::Text);
    assert_eq!(t.len(), 2);
    assert_eq!((t[0].clips.len(), t[1].clips.len()), (1, 1));
    assert_eq!(t[1].name, "T1 2");
    assert_eq!(note(&out.report.close, "overlap"), 1);
}
