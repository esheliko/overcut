//! Demux tests on tiny ffmpeg-generated fixtures (`tests/fixtures/make.sh`) plus hostile-input robustness.
use app_media::*;
use app_model::{Rational, Time};
use std::future::Future;
use std::task::{Context, Poll, Waker};

fn block_on<F: Future>(f: F) -> F::Output {
    let mut f = std::pin::pin!(f);
    let mut cx = Context::from_waker(Waker::noop());
    loop {
        if let Poll::Ready(v) = f.as_mut().poll(&mut cx) {
            return v;
        }
    }
}

fn fixture(name: &str) -> Vec<u8> {
    std::fs::read(format!(
        "{}/tests/fixtures/{name}",
        env!("CARGO_MANIFEST_DIR")
    ))
    .unwrap()
}

fn probe_bytes(d: &[u8]) -> Result<Probe, MediaError> {
    block_on(probe(&MemSource(d)))
}

const FRAME_30: i64 = 705_600_000 / 30;

fn video(p: &Probe) -> &Track {
    p.video().expect("video track")
}

fn pts_sorted(t: &Track) -> Vec<i64> {
    let mut v: Vec<i64> = t.packets.iter().map(|p| p.pts.ticks()).collect();
    v.sort_unstable();
    v
}

#[test]
fn mp4_h264_aac() {
    let p = probe_bytes(&fixture("h264_aac.mp4")).unwrap();
    assert_eq!(p.format, ContainerFormat::Mp4);
    assert_eq!(p.duration, Time::from_seconds(1).unwrap());
    assert_eq!(p.tracks.len(), 2);
    let v = video(&p);
    assert_eq!(
        (v.codec.as_str(), v.width, v.height, v.rotation),
        ("avc1.64001e", 160, 120, 0)
    );
    assert!(
        !v.codec_description.is_empty(),
        "avcC kept for WebCodecs description"
    );
    assert_eq!(v.nominal_fps, Some(Rational::FPS_30));
    assert!(!v.vfr);
    assert_eq!(v.packets.len(), 30);
    // Presentation times are exact multiples of the frame duration: no drift, no float.
    let want: Vec<i64> = (0..30).map(|i| i * FRAME_30).collect();
    assert_eq!(pts_sorted(v), want);
    // Composition delay (B-frame encode): dts leads pts by two frames at the start.
    assert_eq!(v.packets[0].dts.ticks(), -2 * FRAME_30);
    assert!(v.packets.windows(2).all(|w| w[0].dts < w[1].dts));
    let keys: Vec<usize> = (0..30).filter(|&i| v.packets[i].keyframe).collect();
    assert_eq!(keys, vec![0, 15]);
    assert!(v
        .packets
        .iter()
        .all(|p| p.size > 0 && p.duration.ticks() == FRAME_30));

    let a = p.audio().unwrap();
    assert_eq!(
        (a.codec.as_str(), a.sample_rate, a.channels),
        ("mp4a.40.2", 48_000, 1)
    );
    assert!(
        a.codec_description.starts_with(&[0x11, 0x88]),
        "AudioSpecificConfig bytes kept for WebCodecs"
    );
    assert!(a.packets.len() >= 47 && a.packets.iter().all(|p| p.keyframe));
    // 1024 samples per AAC frame at 48 kHz, exact in ticks (the last packet's length is up to the muxer).
    assert!(a.packets[..a.packets.len() - 1]
        .iter()
        .all(|p| p.duration.ticks() == 705_600_000 * 1024 / 48_000));

    let info = p.media_info();
    let vi = info.video.unwrap();
    assert_eq!(
        (vi.width, vi.height, vi.frame_count, vi.fps),
        (160, 120, 30, Rational::FPS_30)
    );
    assert_eq!(info.audio.unwrap().sample_rate, 48_000);
}

#[test]
fn mov_matches_mp4() {
    let mp4 = probe_bytes(&fixture("h264_aac.mp4")).unwrap();
    let mov = probe_bytes(&fixture("h264_aac.mov")).unwrap();
    assert_eq!(mov.format, ContainerFormat::Mov);
    assert_eq!(pts_sorted(video(&mov)), pts_sorted(video(&mp4)));
    assert_eq!(video(&mov).codec, video(&mp4).codec);
    let a = mov.audio().unwrap();
    assert_eq!(
        a.codec, "mp4a.40.2",
        "esds found inside the QuickTime `wave` box"
    );
    assert_eq!(a.codec_description, mp4.audio().unwrap().codec_description);
}

#[test]
fn rotation_from_matrix() {
    let p = probe_bytes(&fixture("rotated90.mp4")).unwrap();
    // ffmpeg `-display_rotation 90` is counter-clockwise, i.e. 270 clockwise; coded size is unchanged.
    assert_eq!(video(&p).rotation, 270);
    assert_eq!((video(&p).width, video(&p).height), (160, 120));
}

#[test]
fn variable_frame_rate_is_detected() {
    let p = probe_bytes(&fixture("vfr.mp4")).unwrap();
    let v = video(&p);
    assert!(v.vfr);
    assert_eq!(v.nominal_fps, None);
    assert_eq!(v.packets.len(), 13);
    let t = |n: i64, d: i64| 705_600_000 * n / d;
    let pts = pts_sorted(v);
    assert_eq!(&pts[..4], &[0, t(1, 15), t(3, 15), t(4, 15)]);
    // Constant-rate files are not flagged.
    assert!(!video(&probe_bytes(&fixture("h264_aac.mp4")).unwrap()).vfr);
    assert!(!video(&probe_bytes(&fixture("vp9_opus.webm")).unwrap()).vfr);
}

#[test]
fn webm_vp9_opus() {
    let p = probe_bytes(&fixture("vp9_opus.webm")).unwrap();
    assert_eq!(p.format, ContainerFormat::WebM);
    let v = video(&p);
    assert_eq!(
        (v.codec.as_str(), v.width, v.height),
        ("vp09.00.10.08", 160, 120)
    );
    assert_eq!(v.nominal_fps, Some(Rational::FPS_30));
    assert_eq!(v.packets.len(), 30);
    let keys: Vec<usize> = (0..30).filter(|&i| v.packets[i].keyframe).collect();
    assert_eq!(keys, vec![0, 15]);
    // WebM timestamps are whole milliseconds: 33 ms = 23_284_800 ticks.
    assert_eq!(v.packets[0].pts, Time::ZERO);
    assert_eq!(v.packets[1].pts.ticks(), 33 * 705_600);
    assert!(v
        .packets
        .windows(2)
        .all(|w| w[0].pts < w[1].pts && w[0].dts == w[0].pts));
    let a = p.audio().unwrap();
    assert_eq!((a.codec.as_str(), a.sample_rate), ("opus", 48_000));
    assert!(a.codec_description.starts_with(b"OpusHead"));
    assert!(p.duration.ticks() >= 705_600_000);
}

/// A host `Source` that returns at most 7 bytes per read: partial reads must be handled.
struct Dribble<'a>(&'a [u8]);
impl Source for Dribble<'_> {
    fn len(&self) -> u64 {
        self.0.len() as u64
    }
    async fn read_at(&self, offset: u64, buf: &mut [u8]) -> Result<usize, MediaError> {
        let n = buf.len().min(7);
        MemSource(self.0).read_at(offset, &mut buf[..n]).await
    }
}

#[test]
fn partial_reads_give_the_same_answer() {
    for n in ["h264_aac.mp4", "vp9_opus.webm"] {
        let d = fixture(n);
        assert_eq!(
            block_on(probe(&Dribble(&d))).unwrap(),
            probe_bytes(&d).unwrap(),
            "{n}"
        );
    }
}

const ALL: [&str; 5] = [
    "h264_aac.mp4",
    "h264_aac.mov",
    "rotated90.mp4",
    "vfr.mp4",
    "vp9_opus.webm",
];

#[test]
fn truncated_input_errors_never_panics() {
    for n in ALL {
        let d = fixture(n);
        for cut in 0..d.len() {
            let _ = probe_bytes(&d[..cut]); // any outcome but a panic
        }
        // Cutting into the media data or the index is an error, not a partial answer.
        for cut in [d.len() / 2, d.len() * 9 / 10] {
            assert!(probe_bytes(&d[..cut]).is_err(), "{n} cut at {cut}");
        }
    }
    assert!(probe_bytes(&[]).is_err());
    assert!(probe_bytes(b"not a media file at all").is_err());
}

#[test]
fn corrupted_input_never_panics() {
    let mut x = 0x2545_F491_4F6C_DD1Du64;
    let mut next = move || {
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        x
    };
    for n in ALL {
        let d = fixture(n);
        // Mutate mostly the front where the structure lives, sometimes anywhere.
        for _ in 0..1500 {
            let mut m = d.clone();
            for _ in 0..=(next() % 6) {
                let span = if next() % 4 == 0 {
                    m.len()
                } else {
                    m.len().min(1024)
                } as u64;
                let i = (next() % span) as usize;
                m[i] = next() as u8;
            }
            let _ = probe_bytes(&m);
        }
    }
}

#[test]
fn huge_counts_are_rejected_without_allocating() {
    let mut d = fixture("h264_aac.mp4");
    let at = d.windows(4).position(|w| w == b"stsz").unwrap() + 4;
    d[at + 4..at + 8].copy_from_slice(&1u32.to_be_bytes()); // every sample "1 byte"
    d[at + 8..at + 12].copy_from_slice(&u32::MAX.to_be_bytes()); // 4 billion samples
    assert!(matches!(probe_bytes(&d), Err(MediaError::Invalid(_))));
    // A table count larger than its box.
    let mut d = fixture("h264_aac.mp4");
    let at = d.windows(4).position(|w| w == b"stts").unwrap() + 8;
    d[at..at + 4].copy_from_slice(&u32::MAX.to_be_bytes());
    assert!(matches!(probe_bytes(&d), Err(MediaError::Invalid(_))));
}

#[test]
fn unknown_formats_are_reported_plainly() {
    // The sentence is shown to the person as it is (after the file name and format), so it must read as one.
    for head in [&b"RIFF\0\0\0\0AVI LIST\0\0\0\0"[..], &[0x7f; 64][..]] {
        match probe_bytes(head) {
            Err(MediaError::Unsupported(m)) => {
                assert!(
                    m.starts_with(|c: char| c.is_uppercase()) && m.ends_with('.'),
                    "{m}"
                )
            }
            other => panic!("{other:?}"),
        }
    }
}

/// What must survive fragmentation: timing relative to the first presented frame, sync flags and sizes of every packet. (A fragmented
/// muxer writes no negative composition offsets, so it shifts the whole timeline by the B-frame delay; offsets differ by design.)
fn timing(t: &Track) -> Vec<(i64, i64, i64, u32, bool)> {
    let base = t.packets.iter().map(|p| p.pts.ticks()).min().unwrap_or(0);
    t.packets
        .iter()
        .map(|p| {
            (
                p.pts.ticks() - base,
                p.dts.ticks() - base,
                p.duration.ticks(),
                p.size,
                p.keyframe,
            )
        })
        .collect()
}

#[test]
fn fragmented_mp4_matches_the_plain_file() {
    let plain = probe_bytes(&fixture("h264_aac.mp4")).unwrap();
    for name in ["frag.mp4", "frag_legacy.mp4"] {
        let d = fixture(name);
        let p = probe_bytes(&d).unwrap();
        assert_eq!(p.format, ContainerFormat::Mp4);
        assert_eq!(p.tracks.len(), 2, "{name}");
        for (a, b) in [
            (video(&p), video(&plain)),
            (p.audio().unwrap(), plain.audio().unwrap()),
        ] {
            assert_eq!(
                (a.codec.as_str(), a.width, a.height),
                (b.codec.as_str(), b.width, b.height),
                "{name}"
            );
            assert_eq!(a.codec_description, b.codec_description, "{name}");
            if a.kind == TrackKind::Video {
                assert_eq!(timing(a), timing(b), "{name}");
            } else {
                // ffmpeg writes AAC priming as an edit list in the plain file and as a longer first sample here: compare what is
                // exact in both (count, sizes, and the steady-state durations).
                let sizes = |t: &Track| t.packets.iter().map(|p| p.size).collect::<Vec<_>>();
                assert_eq!(sizes(a), sizes(b), "{name}");
                let mid = |t: &Track| {
                    t.packets[1..t.packets.len() - 1]
                        .iter()
                        .map(|p| p.duration)
                        .collect::<Vec<_>>()
                };
                assert_eq!(mid(a), mid(b), "{name}");
            }
            // Every sample lies inside the file and the bytes are the ones the plain file has.
            let plain_bytes = fixture("h264_aac.mp4");
            for (pa, pb) in a.packets.iter().zip(&b.packets) {
                let (x, y) = (pa.offset as usize, pb.offset as usize);
                assert_eq!(
                    d[x..x + pa.size as usize],
                    plain_bytes[y..y + pb.size as usize],
                    "{name}"
                );
            }
        }
        let v = video(&p);
        assert_eq!(v.nominal_fps, Some(Rational::FPS_30), "{name}");
        assert!(!v.vfr, "{name}");
        assert_eq!(p.media_info().video.unwrap().frame_count, 30, "{name}");
        // No `mvhd` duration in a fragmented file: it is the end of the longest track (shifted by the B-frame delay).
        assert!(
            p.duration >= plain.duration
                && p.duration.ticks() <= plain.duration.ticks() + 3 * FRAME_30,
            "{name}"
        );
    }
}

#[test]
fn fragmented_mp4_cut_short_keeps_the_complete_fragments() {
    let d = fixture("frag.mp4");
    let full = video(&probe_bytes(&d).unwrap()).packets.len();
    let mut prev = 0;
    for cut in 0..d.len() {
        if let Ok(p) = probe_bytes(&d[..cut]) {
            let n = p.video().map_or(0, |t| t.packets.len());
            assert!(n <= full);
            assert!(n >= prev, "more data never means fewer frames (cut {cut})");
            prev = n;
        }
    }
    // A recording that lost its tail still imports what is complete.
    let cut = d.len() * 7 / 10;
    let p = probe_bytes(&d[..cut]).unwrap();
    let n = video(&p).packets.len();
    assert!(n > 0 && n < full, "{n} of {full}");
}

#[test]
fn fragmented_mp4_corruption_never_panics() {
    let mut x = 0x9E37_79B9_7F4A_7C15u64;
    let mut next = move || {
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        x
    };
    for name in ["frag.mp4", "frag_legacy.mp4"] {
        let d = fixture(name);
        for _ in 0..1500 {
            let mut m = d.clone();
            for _ in 0..=(next() % 6) {
                let span = if next() % 3 == 0 {
                    m.len()
                } else {
                    m.len().min(2048)
                } as u64;
                let i = (next() % span) as usize;
                m[i] = next() as u8;
            }
            let _ = probe_bytes(&m);
        }
    }
}

#[test]
fn huge_trun_count_is_rejected_without_allocating() {
    let mut d = fixture("frag.mp4");
    let at = d.windows(4).position(|w| w == b"trun").unwrap() + 4;
    d[at + 4..at + 8].copy_from_slice(&u32::MAX.to_be_bytes());
    assert!(matches!(probe_bytes(&d), Err(MediaError::Invalid(_))));
}

#[test]
fn the_containers_colour_description_is_carried_with_its_range() {
    // WebM `Colour` element: full range, bt709 primaries/matrix, sRGB transfer (13).
    let p = probe_bytes(&fixture("colour_full.webm")).unwrap();
    assert_eq!(
        video(&p).colour,
        ColourInfo {
            primaries: 1,
            transfer: 13,
            matrix: 1,
            full_range: Some(true)
        }
    );
    // MP4 `colr`/nclx: the full-range flag.
    let p = probe_bytes(&fixture("colour_full.mp4")).unwrap();
    let c = video(&p).colour;
    assert_eq!(
        (c.primaries, c.transfer, c.matrix, c.full_range),
        (1, 1, 1, Some(true))
    );
    // A file that declares nothing declares nothing (no guessed range): this H.264 has no `colr`.
    let p = probe_bytes(&fixture("h264_aac.mp4")).unwrap();
    assert_eq!(video(&p).colour.full_range, None);
}

/// One EBML element: `id`, an 8-byte size, the payload.
fn ebml(id: &[u8], payload: &[u8]) -> Vec<u8> {
    let mut v = id.to_vec();
    v.push(0x01);
    v.extend_from_slice(&(payload.len() as u64).to_be_bytes()[1..]);
    v.extend_from_slice(payload);
    v
}

fn ebml_uint(id: &[u8], n: u64) -> Vec<u8> {
    let b = n.to_be_bytes();
    let skip = b.iter().take_while(|&&x| x == 0).count().min(7);
    ebml(id, &b[skip..])
}

/// A one-block Matroska file whose block starts at `timecode` units and lasts `duration` units (1 ms units).
fn mkv_one_block(timecode: u64, duration: u64) -> Vec<u8> {
    mkv_sized(timecode, duration, &[])
}

/// The same file with `extra` video-settings elements (Display size) added after the pixel size.
fn mkv_sized(timecode: u64, duration: u64, extra: &[u8]) -> Vec<u8> {
    let video = [
        ebml_uint(&[0xD7], 1),
        ebml_uint(&[0x83], 1),
        ebml(&[0x86], b"V_VP9"),
        ebml(
            &[0xE0],
            &[
                ebml_uint(&[0xB0], 144),
                ebml_uint(&[0xBA], 108),
                extra.to_vec(),
            ]
            .concat(),
        ),
    ]
    .concat();
    let block = [&[0x81u8, 0, 0, 0x80][..], &[0u8; 4][..]].concat();
    let cluster = [
        ebml_uint(&[0xE7], timecode),
        ebml(
            &[0xA0],
            &[ebml(&[0xA1], &block), ebml_uint(&[0x9B], duration)].concat(),
        ),
    ]
    .concat();
    let segment = [
        ebml(
            &[0x15, 0x49, 0xA9, 0x66],
            &ebml_uint(&[0x2A, 0xD7, 0xB1], 1_000_000),
        ),
        ebml(&[0x16, 0x54, 0xAE, 0x6B], &ebml(&[0xAE], &video)),
        ebml(&[0x1F, 0x43, 0xB6, 0x75], &cluster),
    ]
    .concat();
    [
        ebml(&[0x1A, 0x45, 0xDF, 0xA3], &ebml(&[0x42, 0x82], b"webm")),
        ebml(&[0x18, 0x53, 0x80, 0x67], &segment),
    ]
    .concat()
}

/// Found by the demux fuzzer (CI, 2026-11-27): a block that starts late (5.6e18 ticks) and lasts long made `pts + duration` overflow `i64` and panic.
/// The end of a track now saturates; the file is still read.
#[test]
fn block_end_beyond_i64_ticks_does_not_overflow() {
    let d = mkv_one_block(8_000_000_000_000, 8_000_000_000_000);
    let p = probe_bytes(&d).expect("a hostile but well-formed file is still read");
    let t = p.video().expect("video track");
    assert_eq!(t.packets.len(), 1);
    assert_eq!(t.duration.ticks(), i64::MAX, "the end saturates");
    // The same shape in a sane file ends where it should.
    let ok = probe_bytes(&mkv_one_block(1000, 40)).unwrap();
    assert_eq!(ok.video().unwrap().duration.ticks(), 1040 * 705_600);
}

/// Lane AO (FU-39): Matroska DisplayWidth/DisplayHeight give the pixel shape (144x108 stored, shown 192x108 = 4:3 pixels); no Display
/// elements, or the same shape as the stored size, is square.
#[test]
fn matroska_display_size_gives_the_pixel_shape() {
    let wide = mkv_sized(
        0,
        40,
        &[ebml_uint(&[0x54, 0xB0], 192), ebml_uint(&[0x54, 0xBA], 108)].concat(),
    );
    assert_eq!(
        probe_bytes(&wide).unwrap().video().unwrap().pixel_aspect,
        (4, 3)
    );
    let same = mkv_sized(
        0,
        40,
        &[ebml_uint(&[0x54, 0xB0], 144), ebml_uint(&[0x54, 0xBA], 108)].concat(),
    );
    assert_eq!(
        probe_bytes(&same).unwrap().video().unwrap().pixel_aspect,
        (1, 1)
    );
    assert_eq!(
        probe_bytes(&mkv_one_block(0, 40))
            .unwrap()
            .video()
            .unwrap()
            .pixel_aspect,
        (1, 1)
    );
}

// ---- audio-only containers: WAV (PCM) and MP3 ----

fn wav_bytes(channels: u16, rate: u32, bits: u16, tag: u16, frames: u32) -> Vec<u8> {
    let block = channels * bits / 8;
    let data = frames * u32::from(block);
    let mut v = b"RIFF".to_vec();
    v.extend((36 + data).to_le_bytes());
    v.extend(b"WAVEfmt ");
    v.extend(16u32.to_le_bytes());
    v.extend(tag.to_le_bytes());
    v.extend(channels.to_le_bytes());
    v.extend(rate.to_le_bytes());
    v.extend((rate * u32::from(block)).to_le_bytes());
    v.extend(block.to_le_bytes());
    v.extend(bits.to_le_bytes());
    v.extend(b"LIST");
    v.extend(3u32.to_le_bytes());
    v.extend([1, 2, 3, 0]); // an odd-sized chunk plus its pad byte is skipped
    v.extend(b"data");
    v.extend(data.to_le_bytes());
    v.extend(std::iter::repeat_n(0u8, data as usize));
    v
}

#[test]
fn wav_pcm16_is_one_audio_track_cut_into_packets() {
    let d = wav_bytes(2, 44_100, 16, 1, 44_100 + 100); // 1 s and a bit
    let p = probe_bytes(&d).unwrap();
    assert_eq!(p.format, ContainerFormat::Wav);
    assert!(p.video().is_none());
    let a = p.audio().unwrap();
    assert_eq!(
        (a.codec.as_str(), a.sample_rate, a.channels),
        ("pcm-s16", 44_100, 2)
    );
    assert_eq!(a.packets.len(), 11); // 44200 frames / 4096 rounded up
    assert_eq!(a.packets[0].pts, Time::from_ticks(0));
    assert_eq!(a.packets[0].size, 4096 * 4);
    assert_eq!(a.packets[10].size, (44_200 - 10 * 4096) * 4);
    // Packets tile the data exactly, in order, with no gaps in time.
    for w in a.packets.windows(2) {
        assert_eq!(w[0].pts + w[0].duration, w[1].pts);
        assert_eq!(w[0].offset + u64::from(w[0].size), w[1].offset);
    }
    assert_eq!(a.duration, Time::from_sample_index(44_200, 44_100).unwrap());
    let info = p.media_info();
    assert_eq!(info.audio.unwrap().sample_count, 44_200);
}

#[test]
fn wav_float_and_24_bit_are_named_and_compressed_is_refused() {
    assert_eq!(
        probe_bytes(&wav_bytes(1, 48_000, 32, 3, 100))
            .unwrap()
            .audio()
            .unwrap()
            .codec,
        "pcm-f32"
    );
    assert_eq!(
        probe_bytes(&wav_bytes(1, 48_000, 24, 1, 100))
            .unwrap()
            .audio()
            .unwrap()
            .codec,
        "pcm-s24"
    );
    assert!(matches!(
        probe_bytes(&wav_bytes(1, 48_000, 4, 0x11, 100)),
        Err(MediaError::Unsupported(_))
    ));
}

#[test]
fn wav_hostile_input_never_panics() {
    let good = wav_bytes(2, 44_100, 16, 1, 5000);
    for cut in [0, 5, 11, 12, 20, 30, 44, 60] {
        let _ = probe_bytes(&good[..cut.min(good.len())]);
    }
    let mut zero_rate = good.clone();
    zero_rate[24..28].copy_from_slice(&0u32.to_le_bytes());
    assert!(probe_bytes(&zero_rate).is_err());
    let mut bad_align = good.clone();
    bad_align[32..34].copy_from_slice(&7u16.to_le_bytes());
    assert!(probe_bytes(&bad_align).is_err());
    // A streamed WAV (data size 0) runs to the end of the file.
    let mut streamed = good;
    let at = streamed.windows(4).position(|w| w == b"data").unwrap() + 4;
    streamed[at..at + 4].copy_from_slice(&0u32.to_le_bytes());
    assert_eq!(
        probe_bytes(&streamed)
            .unwrap()
            .audio()
            .unwrap()
            .packets
            .len(),
        2
    );
}

/// `n` MPEG-1 Layer III frames, 128 kbps, 44.1 kHz, joint stereo: 417 bytes (or 418 with padding) of 1152 samples each.
fn mp3_frames(n: usize, id3: bool, xing: bool) -> Vec<u8> {
    let mut v = Vec::new();
    if id3 {
        v.extend(b"ID3\x04\x00\x00\x00\x00\x00\x0a"); // 10 bytes of tag body
        v.extend([0u8; 10]);
    }
    for i in 0..n {
        let pad = if i % 2 == 1 { 0x02 } else { 0 };
        let size = 417 + usize::from(pad != 0);
        let start = v.len();
        v.extend([0xFF, 0xFB, 0x90 | pad, 0x64]);
        v.resize(start + size, 0);
        if xing && i == 0 {
            v[start + 36..start + 40].copy_from_slice(b"Xing");
        }
    }
    v
}

#[test]
fn mp3_frames_become_packets_and_an_id3_tag_and_xing_frame_are_skipped() {
    let plain = probe_bytes(&mp3_frames(40, false, false)).unwrap();
    assert_eq!(plain.format, ContainerFormat::Mp3);
    let a = plain.audio().unwrap();
    assert_eq!(
        (a.codec.as_str(), a.sample_rate, a.channels),
        ("mp3", 44_100, 2)
    );
    assert_eq!(a.packets.len(), 40);
    assert_eq!(a.packets[0].offset, 0);
    assert_eq!(a.packets[1].offset, 417);
    assert_eq!(a.packets[2].offset, 417 + 418);
    assert_eq!(
        a.duration,
        Time::from_sample_index(40 * 1152, 44_100).unwrap()
    );

    let tagged = probe_bytes(&mp3_frames(40, true, true)).unwrap();
    let t = tagged.audio().unwrap();
    assert_eq!(t.packets.len(), 39, "the Xing frame is not sound");
    assert_eq!(t.packets[0].offset, 20 + 417);
    assert_eq!(t.packets[0].pts, Time::from_ticks(0));
}

#[test]
fn mp3_trailing_junk_and_garbage_do_not_panic_or_pass_as_mp3() {
    let mut d = mp3_frames(20, false, false);
    d.extend(b"TAG");
    d.extend([0u8; 125]); // an ID3v1 tag
    assert_eq!(probe_bytes(&d).unwrap().audio().unwrap().packets.len(), 20);
    // A lone sync-looking byte pair is not an MP3.
    assert!(probe_bytes(&[0xFF, 0xFB, 0x90, 0x64, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]).is_err());
    assert!(probe_bytes(&[0xFF; 64]).is_err());
    let good = mp3_frames(10, false, false);
    for cut in [0, 1, 3, 4, 100, 417, 600, 1000] {
        let _ = probe_bytes(&good[..cut.min(good.len())]);
    }
    // MPEG Layer II is named, not "not a video or audio format".
    let mut l2 = mp3_frames(5, false, false);
    for f in [0usize, 417, 835, 1252, 1670] {
        l2[f + 1] = 0xFD;
    }
    assert!(matches!(probe_bytes(&l2), Err(MediaError::Unsupported(m)) if m.contains("MP2")));
}

#[test]
fn real_mp3_and_wav_files_from_ffmpeg() {
    let m = probe_bytes(&fixture("tone.mp3")).unwrap();
    assert_eq!(m.format, ContainerFormat::Mp3);
    let a = m.audio().unwrap();
    assert_eq!(
        (a.codec.as_str(), a.sample_rate, a.channels),
        ("mp3", 44_100, 1)
    );
    // About one second at 1152 samples per frame (the encoder adds padding frames; the Info frame is not counted).
    let secs = a.duration.ticks() as f64 / 705_600_000.0;
    assert!((0.98..1.1).contains(&secs), "{secs}");
    let w = probe_bytes(&fixture("tone.wav")).unwrap();
    assert_eq!(w.format, ContainerFormat::Wav);
    let a = w.audio().unwrap();
    assert_eq!(
        (a.codec.as_str(), a.sample_rate, a.channels),
        ("pcm-s16", 8_000, 1)
    );
    assert_eq!(w.media_info().audio.unwrap().sample_count, 4_000);
}

/// Captions C3-1: ffmpeg writes an Opus track's *input* rate as Matroska's SamplingFrequency (16 kHz speech says 16000), but Opus always
/// decodes at 48 kHz and counts its samples at 48 kHz. A decoder told 16 kHz read the sound three times too slow (Whisper heard noise).
#[test]
fn webm_opus_is_48_khz_whatever_the_container_says() {
    let mut head = b"OpusHead".to_vec();
    head.extend_from_slice(&[1, 1, 0x38, 0x01, 0x80, 0x3e, 0, 0, 0, 0, 0]); // version, 1 channel, pre-skip 312, input 16 kHz
    let audio = [
        ebml_uint(&[0xD7], 1),
        ebml_uint(&[0x83], 2),
        ebml(&[0x86], b"A_OPUS"),
        ebml(&[0x63, 0xA2], &head),
        ebml(
            &[0xE1],
            &[
                ebml(&[0xB5], &16_000f64.to_be_bytes()),
                ebml_uint(&[0x9F], 1),
            ]
            .concat(),
        ),
    ]
    .concat();
    let block = [&[0x81u8, 0, 0, 0x80][..], &[0u8; 4][..]].concat();
    let cluster = [
        ebml_uint(&[0xE7], 0),
        ebml(
            &[0xA0],
            &[ebml(&[0xA1], &block), ebml_uint(&[0x9B], 20)].concat(),
        ),
    ]
    .concat();
    let segment = [
        ebml(
            &[0x15, 0x49, 0xA9, 0x66],
            &ebml_uint(&[0x2A, 0xD7, 0xB1], 1_000_000),
        ),
        ebml(&[0x16, 0x54, 0xAE, 0x6B], &ebml(&[0xAE], &audio)),
        ebml(&[0x1F, 0x43, 0xB6, 0x75], &cluster),
    ]
    .concat();
    let d = [
        ebml(&[0x1A, 0x45, 0xDF, 0xA3], &ebml(&[0x42, 0x82], b"webm")),
        ebml(&[0x18, 0x53, 0x80, 0x67], &segment),
    ]
    .concat();
    let p = probe_bytes(&d).unwrap();
    let a = p.audio().expect("audio track");
    assert_eq!(
        (a.codec.as_str(), a.sample_rate, a.channels),
        ("opus", 48_000, 1)
    );
    // The 20 ms block holds 960 samples at 48 kHz, not 320.
    assert_eq!(p.media_info().audio.unwrap().sample_count, 960);
}

/// M5 lane AL: a voice note (Ogg Opus, what WhatsApp and Telegram send) opens; Ogg Vorbis says what it is.
#[test]
fn ogg_opus_voice_note_probes_with_exact_length_and_vorbis_is_named() {
    let bytes = std::fs::read(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../tests/fixtures/formats/sound.ogg"
    ))
    .unwrap();
    let p = probe_bytes(&bytes).unwrap();
    assert_eq!(p.format, ContainerFormat::Ogg);
    let a = p.audio().unwrap();
    assert_eq!(
        (a.codec.as_str(), a.sample_rate, a.channels),
        ("opus", 48_000, 1)
    );
    assert_eq!(&a.codec_description[..8], b"OpusHead");
    // 1 s of sine: the end granule minus the pre-skip.
    let second = app_model::TICKS_PER_SECOND;
    assert!(
        (a.duration.ticks() - second).abs() <= second / 100,
        "{:?}",
        a.duration
    );
    assert!(a.packets.len() >= 48, "{} packets", a.packets.len());
    let mut end = Time::ZERO;
    for w in a.packets.windows(2) {
        assert_eq!(
            w[0].pts.checked_add(w[0].duration),
            Some(w[1].pts),
            "gapless timestamps"
        );
    }
    for pk in &a.packets {
        assert!(pk.offset + u64::from(pk.size) <= bytes.len() as u64);
        end = pk.pts.checked_add(pk.duration).unwrap();
    }
    assert!(end >= a.duration);
    let vorbis = std::fs::read(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../tests/fixtures/formats/sound-vorbis.ogg"
    ))
    .unwrap();
    match probe_bytes(&vorbis) {
        Err(MediaError::Unsupported(m)) => assert!(m.contains("Vorbis"), "{m}"),
        other => panic!("expected Unsupported, got {other:?}"),
    }
    // Cut anywhere (a half-copied file): an answer, never a panic.
    for n in (0..bytes.len()).step_by(37) {
        if let Ok(p) = probe_bytes(&bytes[..n]) {
            assert!(p.audio().unwrap().packets.len() <= a.packets.len());
        }
    }
}

/// Lane AL round 2: an HDV-style clip stores 1440x1080 with non-square pixels (MP4 `pasp` 4:3) and is shown 16:9. The probe reports the pixel
/// shape (reduced); square-pixel files say (1, 1).
#[test]
fn anamorphic_clip_reports_its_pixel_shape() {
    let d = std::fs::read(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../tests/fixtures/hdv-anamorphic.mp4"
    ))
    .unwrap();
    let p = probe_bytes(&d).unwrap();
    let v = video(&p);
    assert_eq!((v.width, v.height), (96, 72));
    assert_eq!(v.pixel_aspect, (4, 3));
    let square = probe_bytes(&fixture("h264_aac.mp4")).unwrap();
    assert_eq!(video(&square).pixel_aspect, (1, 1));
}

/// The packet's bytes: `range` with every `skip` range (original coordinates) taken out.
fn without_skips(range: &[u8], skip: &[(u32, u32)]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut from = 0usize;
    for &(at, len) in skip {
        out.extend_from_slice(&range[from..at as usize]);
        from = (at + len) as usize;
    }
    out.extend_from_slice(&range[from..]);
    out
}

/// Lane AO (FU-39): a voice note muxed with tiny pages (every packet over 3+ pages) keeps all its packets, bytes intact, and no silence.
#[test]
fn ogg_packets_over_three_or_more_pages_are_joined() {
    let d = std::fs::read(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../tests/fixtures/formats/sound.ogg"
    ))
    .unwrap();
    let serial = &d[14..18];
    let (mut pages, mut i) = (Vec::<(usize, usize)>::new(), 0usize);
    let mut want = Vec::<Vec<u8>>::new();
    let mut cur = Vec::new();
    while i + 27 <= d.len() {
        let n = d[i + 26] as usize;
        let mut body = i + 27 + n;
        let start = i;
        for &l in &d[i + 27..i + 27 + n] {
            cur.extend_from_slice(&d[body..body + l as usize]);
            body += l as usize;
            if l < 255 {
                want.push(std::mem::take(&mut cur));
            }
        }
        pages.push((start, body));
        i = body;
    }
    // Keep the two header pages as they are; every audio packet is padded to 700 bytes (only its TOC byte matters to the demuxer) and goes
    // out one 255-byte lacing value per page: three pages each.
    let mut out = d[pages[0].0..pages[1].1].to_vec();
    let mut seq = 2u32;
    let mut want_padded = Vec::new();
    for pk in &want[2..] {
        let mut pk = pk.clone();
        pk.resize(700, 7);
        want_padded.push(pk.clone());
        let chunks: Vec<&[u8]> = pk.chunks(255).collect();
        for (k, c) in chunks.iter().enumerate() {
            out.extend_from_slice(b"OggS");
            out.push(0);
            out.push(u8::from(k > 0));
            out.extend_from_slice(&(-1i64).to_le_bytes());
            out.extend_from_slice(serial);
            out.extend_from_slice(&seq.to_le_bytes());
            out.extend_from_slice(&[0; 4]);
            out.push(1);
            out.push(c.len() as u8); // 255 continues the packet on the next page, the last piece (190) ends it
            out.extend_from_slice(c);
            seq += 1;
        }
    }
    let p = probe_bytes(&out).unwrap();
    let a = p.audio().unwrap();
    assert_eq!(a.packets.len(), want_padded.len(), "no packet dropped");
    let mut multi = 0;
    for (k, pk) in a.packets.iter().enumerate() {
        let range = &out[pk.offset as usize..(pk.offset + u64::from(pk.size)) as usize];
        assert_eq!(without_skips(range, &pk.skip), want_padded[k], "packet {k}");
        multi += usize::from(pk.skip.len() == 2);
    }
    assert_eq!(
        multi,
        want_padded.len(),
        "every packet crosses two page breaks"
    );
}

/// Lane AL round 2: music-rate Ogg Opus splits packets across pages. Each split packet is one range with the page header in between named by
/// `skip`; dropping it gives exactly the packet's bytes (checked against a plain lacing walk of the file), and no 20 ms goes missing.
#[test]
fn ogg_packets_split_across_pages_are_joined_not_dropped() {
    let d = std::fs::read(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../tests/fixtures/formats/sound-split.ogg"
    ))
    .unwrap();
    // Reference: every packet's bytes by concatenating lacing values page by page.
    let (mut want, mut cur, mut i) = (Vec::<Vec<u8>>::new(), Vec::new(), 0usize);
    while i + 27 <= d.len() {
        let n = d[i + 26] as usize;
        let mut body = i + 27 + n;
        for &l in &d[i + 27..i + 27 + n] {
            cur.extend_from_slice(&d[body..body + l as usize]);
            body += l as usize;
            if l < 255 {
                want.push(std::mem::take(&mut cur));
            }
        }
        i = body;
    }
    let p = probe_bytes(&d).unwrap();
    let a = p.audio().expect("audio track");
    let audio = &want[2..]; // OpusHead, OpusTags
    assert_eq!(a.packets.len(), audio.len(), "every packet kept");
    let mut joined = 0;
    for (k, pk) in a.packets.iter().enumerate() {
        let range = &d[pk.offset as usize..(pk.offset + u64::from(pk.size)) as usize];
        let bytes = without_skips(range, &pk.skip);
        joined += usize::from(!pk.skip.is_empty());
        assert_eq!(bytes, audio[k], "packet {k}");
        assert_eq!(
            pk.pts.ticks(),
            k as i64 * 705_600_000 / 50,
            "gapless 20 ms steps"
        );
    }
    assert!(joined >= 2, "the fixture splits packets ({joined})");
    let ms = a.duration.ticks() / 705_600;
    assert!((1000..=1030).contains(&ms), "{ms} ms");
}
