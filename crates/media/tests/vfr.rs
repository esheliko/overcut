//! ADR 0017 on a real VFR file: `tests/fixtures/vfr-step.mp4` (repo root, `make.sh`) is 30 fps for 5 s then 18.75 fps, millisecond timescale.
//! `vfr-step.json` is ffprobe's view of it; the pts-to-frame table must agree with it picture for picture.
use app_media::*;
use app_model::{Rational, Time, TICKS_PER_SECOND};
use serde_json::Value;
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

fn root(name: &str) -> String {
    format!("{}/../../tests/fixtures/{name}", env!("CARGO_MANIFEST_DIR"))
}

const MS: i64 = TICKS_PER_SECOND / 1000;

fn load() -> (FrameTable, Track, Vec<i64>, Vec<i64>, f64) {
    let bytes = std::fs::read(root("vfr-step.mp4")).unwrap();
    let probe = block_on(probe(&MemSource(&bytes))).unwrap();
    let v = probe.video().unwrap().clone();
    let j: Value =
        serde_json::from_str(&std::fs::read_to_string(root("vfr-step.json")).unwrap()).unwrap();
    let ints = |k: &str| -> Vec<i64> {
        j[k].as_array()
            .unwrap()
            .iter()
            .map(|x| x.as_i64().unwrap())
            .collect()
    };
    assert_eq!(j["time_base"], "1/1000");
    let (pts, dur) = (ints("pts_ms"), ints("dur_ms"));
    (
        FrameTable::from_track(&v),
        v,
        pts,
        dur,
        j["duration"].as_f64().unwrap(),
    )
}

#[test]
fn the_fixture_is_detected_as_vfr_and_the_table_matches_ffprobe() {
    let (t, v, pts, dur, duration) = load();
    assert!(v.vfr, "probe flags the rate change");
    assert_eq!(t.len(), pts.len(), "one entry per picture");
    for (i, (&p, &d)) in pts.iter().zip(&dur).enumerate() {
        assert_eq!(
            t.pts(i),
            Some(Time::from_ticks(p * MS)),
            "pts of picture {i}"
        );
        if i + 1 < pts.len() {
            assert_eq!(
                t.duration(i),
                Time::from_ticks(d * MS),
                "duration of picture {i}"
            );
        }
    }
    let total = t.end().ticks() - t.pts(0).unwrap().ticks();
    assert_eq!(
        total,
        (duration * 1000.0).round() as i64 * MS,
        "stream duration as ffprobe reports it"
    );
}

#[test]
fn output_frame_n_of_the_30fps_grid_shows_the_right_source_picture() {
    let (t, ..) = load();
    // The 30 fps part: grid frame n is picture n (FMT-5: without the tolerance every third step showed n - 1).
    for n in 0..150 {
        assert_eq!(
            t.cfr_frame(Time::ZERO, n, Rational::FPS_30),
            Some(n as usize)
        );
    }
    // The 18.75 fps part: the picture whose 53.3 ms slot contains the grid time (exact slot math in integers, 1600/30 ms per picture).
    for n in 150..300 {
        let at = Time::from_frame_index(n, Rational::FPS_30).unwrap().ticks();
        let slot = 150 + ((at - 5000 * MS) * 30 / (1600 * MS)) as usize;
        let got = t.cfr_frame(Time::ZERO, n, Rational::FPS_30).unwrap();
        assert_eq!(got, slot.min(t.len() - 1), "grid frame {n}");
    }
    assert_eq!(t.cfr_frame_count(Time::ZERO, Rational::FPS_30), Some(300)); // 9.993 s, the last partial frame included
}

#[test]
fn a_hundred_random_seeks_land_on_the_picture_that_covers_the_time() {
    // S11 bar: in sync within 0.5 frame at 100 random seeks. Ground truth is the picture whose true (unrounded) slot holds the time: 1/30 s
    // steps to 5 s, then 1600/30 ms steps. The table may switch to the next picture up to its tolerance (<= 4 ms) early, never late.
    let (t, ..) = load();
    let truth_at = |at: i64| -> usize {
        if at < 5000 * MS {
            (at * 30 / TICKS_PER_SECOND) as usize
        } else {
            (150 + (at - 5000 * MS) * 30 / (1600 * MS)) as usize
        }
    };
    let half_frame = TICKS_PER_SECOND / 60;
    let mut x: u64 = 0x2545_f491_4f6c_dd1d;
    let mut early = 0;
    for _ in 0..100 {
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        let at = (x % (9_960 * MS as u64)) as i64;
        let got = t.frame_at(Time::from_ticks(at));
        let truth = truth_at(at).min(t.len() - 1);
        if got != truth {
            early += 1;
            assert_eq!(got, truth + 1, "seek to {at} ticks");
            let lead = t.pts(got).unwrap().ticks() - at;
            assert!(
                lead <= t.tolerance().ticks() && lead < half_frame,
                "seek to {at}: {lead} ticks early"
            );
        }
    }
    assert!(early <= 25, "{early} of 100 seeks switched early");
}

#[test]
fn the_host_decoder_plans_by_time_through_the_table() {
    let (_, v, ..) = load();
    struct NoHost;
    impl PacketDecoder for NoHost {
        fn frame_kinds(&self) -> FrameKinds {
            FrameKinds::CPU
        }
        async fn decode_video(
            &mut self,
            _: &VideoRequest,
            _: FrameKind,
        ) -> Result<VideoOut, MediaError> {
            Err(MediaError::Unsupported("test".into()))
        }
        async fn decode_audio(&mut self, _: &AudioRequest) -> Result<Vec<f32>, MediaError> {
            Err(MediaError::Unsupported("test".into()))
        }
    }
    let d = HostDecoder::new(NoHost, Some(v), None, 48_000).unwrap();
    let at = Time::from_frame_index(2, Rational::FPS_30).unwrap(); // 66.67 ms; the picture is stored at 67 ms
    assert_eq!(d.frame_at(at), 2);
    let req = d.plan_video(d.frame_at(at)).unwrap();
    assert_eq!(req.target_ts_us, 67_000);
}
