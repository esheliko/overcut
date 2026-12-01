//! VFR-to-CFR mapping: the pts-to-frame table (ADR 0017, docs/features/vfr-drift.md).
//!
//! A video track's pictures are kept as their presentation timestamps (ticks, ascending). Every consumer that needs "the picture at source time
//! `t`" (decode scheduling, the preview after `evaluate` hands it a layer's `source_time`, export at its constant output rate) asks this table, so
//! a phone clip that changes rate mid-file is shown at its real speed and never by index arithmetic.
//!
//! **Policy** (ADR 0017): the picture at `t` is the last one whose pts is not after `t + tolerance`. The tolerance absorbs container timestamp
//! rounding (a millisecond timescale stores 1/30 s as 33, 67, 100 ms: without it, the 30 fps grid time 66.67 ms is "before" the picture at 67 ms
//! and frame step repeats the previous picture every third step, audit FMT-5). It is a quarter of the median frame step, capped at 4 ms, so it
//! never reaches the next real picture (a 60 fps picture is 16.7 ms away) and never changes which picture a real rate conversion picks.
//! Output frame `n` at a constant rate `fps` starts at `from_frame_index(n, fps)` and shows `frame_at` of that time: integer ticks end to end.

use app_model::{Rational, Time};

use crate::demux::{Track, TrackKind};

/// Tolerance cap: 4 ms in ticks (705.6 ticks per microsecond).
pub const VFR_TOLERANCE_CAP: Time = Time::from_ticks(2_822_400);

/// Presentation-ordered picture timestamps of one video track and the tolerance the lookup uses.
#[derive(Clone, Debug, PartialEq, Eq, Default)]
pub struct FrameTable {
    pts: Vec<Time>,
    tolerance: Time,
    end: Time,
}

/// A quarter of the median positive step between sorted timestamps, capped at [`VFR_TOLERANCE_CAP`]; zero with fewer than two pictures.
pub fn tolerance_for(sorted: &[Time]) -> Time {
    let mut steps: Vec<i64> = sorted
        .windows(2)
        .map(|w| w[1].ticks() - w[0].ticks())
        .filter(|&s| s > 0)
        .collect();
    if steps.is_empty() {
        return Time::ZERO;
    }
    steps.sort_unstable();
    let median = steps[steps.len() / 2];
    Time::from_ticks((median / 4).min(VFR_TOLERANCE_CAP.ticks()))
}

impl FrameTable {
    /// From picture timestamps in any order; `end` is where the last picture stops showing (the track's end).
    pub fn from_pts(pts: impl IntoIterator<Item = Time>, end: Time) -> FrameTable {
        let mut pts: Vec<Time> = pts.into_iter().collect();
        pts.sort_unstable();
        let tolerance = tolerance_for(&pts);
        FrameTable {
            pts,
            tolerance,
            end,
        }
    }

    /// The table of a probed video track (its packets' pts; the end is the last picture's pts plus its duration, or the track duration).
    pub fn from_track(track: &Track) -> FrameTable {
        if track.kind != TrackKind::Video {
            return FrameTable::default();
        }
        let last_end = track
            .packets
            .iter()
            .map(|p| p.pts.ticks().saturating_add(p.duration.ticks()))
            .max()
            .unwrap_or(0);
        let end = Time::from_ticks(last_end.max(track.duration.ticks()));
        FrameTable::from_pts(track.packets.iter().map(|p| p.pts), end)
    }

    pub fn len(&self) -> usize {
        self.pts.len()
    }
    pub fn is_empty(&self) -> bool {
        self.pts.is_empty()
    }
    pub fn tolerance(&self) -> Time {
        self.tolerance
    }
    /// Presentation timestamp of picture `i`.
    pub fn pts(&self, i: usize) -> Option<Time> {
        self.pts.get(i).copied()
    }
    /// End of the last picture.
    pub fn end(&self) -> Time {
        self.end
    }

    /// The picture shown at source time `t`: the last one whose pts is not after `t + tolerance`; 0 before the first, the last at and past the end.
    pub fn frame_at(&self, t: Time) -> usize {
        let limit = t.ticks().saturating_add(self.tolerance.ticks());
        self.pts
            .partition_point(|p| p.ticks() <= limit)
            .saturating_sub(1)
    }

    /// How long picture `i` is on screen: up to the next picture, the last one up to `end` (never negative).
    pub fn duration(&self, i: usize) -> Time {
        let Some(&p) = self.pts.get(i) else {
            return Time::ZERO;
        };
        let next = self.pts.get(i + 1).copied().unwrap_or(self.end);
        Time::from_ticks((next.ticks() - p.ticks()).max(0))
    }

    /// The source picture for output frame `n` of a constant-rate grid starting at source time `start` (export, proxies, CFR preview).
    pub fn cfr_frame(&self, start: Time, n: i64, fps: Rational) -> Option<usize> {
        let at = Time::from_frame_index(n, fps)?.checked_add(start)?;
        (!self.is_empty()).then(|| self.frame_at(at))
    }

    /// Output frames a constant-rate grid needs to cover `[start, end)` (ceil, so the last partial frame is included).
    pub fn cfr_frame_count(&self, start: Time, fps: Rational) -> Option<i64> {
        let span = self.end.ticks().checked_sub(start.ticks())?.max(0);
        let num = i128::from(span) * i128::from(fps.num);
        let den = i128::from(app_model::TICKS_PER_SECOND) * i128::from(fps.den);
        (fps.num > 0).then(|| i64::try_from((num + den - 1) / den).ok())?
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use app_model::TICKS_PER_SECOND;

    const MS: i64 = TICKS_PER_SECOND / 1000;

    /// 30 fps for 5 s then 18.75 fps for 5 s, stored at a millisecond timescale (the vfr-720p shape of audit FMT-5).
    fn phone_ms() -> FrameTable {
        let mut ms: Vec<i64> = (0..150).map(|i| (i * 1000 + 15) / 30).collect();
        ms.extend((0..94).map(|i| 5000 + (i * 1600 + 15) / 30)); // 53.33 ms steps
        FrameTable::from_pts(
            ms.iter().map(|&m| Time::from_ticks(m * MS)),
            Time::from_ticks(10_000 * MS),
        )
    }

    #[test]
    fn frame_step_on_a_millisecond_timescale_never_repeats_in_the_30fps_part() {
        let t = phone_ms();
        for n in 0..150 {
            let at = Time::from_frame_index(n, Rational::FPS_30).unwrap();
            assert_eq!(t.frame_at(at), n as usize, "grid frame {n}");
        }
    }

    #[test]
    fn after_the_rate_change_each_grid_frame_shows_the_picture_that_covers_it() {
        let t = phone_ms();
        for n in 150..300 {
            let at = Time::from_frame_index(n, Rational::FPS_30).unwrap();
            let want = 150 + ((at.ticks() - 5000 * MS) * 30 / (1600 * MS)) as usize; // 18.75 fps slots
            let got = t.frame_at(at);
            // The ms rounding can put a picture up to 0.5 ms either side of its true slot: the tolerance takes the one that starts within it.
            assert!(
                got == want.min(t.len() - 1) || got == (want + 1).min(t.len() - 1),
                "grid {n}: {got} vs {want}"
            );
            let p = t.pts(got).unwrap().ticks();
            assert!(p <= at.ticks() + t.tolerance().ticks());
            if let Some(next) = t.pts(got + 1) {
                assert!(next.ticks() > at.ticks() + t.tolerance().ticks());
            }
        }
    }

    #[test]
    fn tolerance_is_a_quarter_step_capped_at_4ms_and_never_reaches_a_real_neighbour() {
        let t60 = FrameTable::from_pts(
            (0..120).map(|i| Time::from_frame_index(i, Rational::FPS_60).unwrap()),
            Time::from_seconds(2).unwrap(),
        );
        assert_eq!(t60.tolerance(), VFR_TOLERANCE_CAP);
        // 60 fps source on a 30 fps grid: frame n of the grid shows picture 2n, never 2n + 1.
        for n in 0..60 {
            assert_eq!(
                t60.cfr_frame(Time::ZERO, n, Rational::FPS_30),
                Some(2 * n as usize)
            );
        }
        // 24 fps on a 30 fps grid: the usual pulldown pattern, unchanged by the tolerance.
        let t24 = FrameTable::from_pts(
            (0..24).map(|i| Time::from_frame_index(i, Rational::FPS_24).unwrap()),
            Time::from_seconds(1).unwrap(),
        );
        let got: Vec<usize> = (0..10)
            .map(|n| t24.cfr_frame(Time::ZERO, n, Rational::FPS_30).unwrap())
            .collect();
        assert_eq!(got, [0, 0, 1, 2, 3, 4, 4, 5, 6, 7]);
        assert_eq!(
            FrameTable::from_pts([Time::ZERO], Time::ZERO).tolerance(),
            Time::ZERO
        );
    }

    #[test]
    fn clamps_before_the_first_and_after_the_last_and_durations_sum_to_the_end() {
        let t = phone_ms();
        assert_eq!(t.frame_at(Time::from_ticks(-5)), 0);
        assert_eq!(t.frame_at(Time::from_seconds(99).unwrap()), t.len() - 1);
        let sum: i64 = (0..t.len()).map(|i| t.duration(i).ticks()).sum();
        assert_eq!(sum, t.end().ticks() - t.pts(0).unwrap().ticks());
        assert_eq!(t.cfr_frame_count(Time::ZERO, Rational::FPS_30), Some(300));
        assert_eq!(
            FrameTable::default().cfr_frame(Time::ZERO, 0, Rational::FPS_30),
            None
        );
    }

    #[test]
    fn decode_order_input_is_sorted_into_presentation_order() {
        let t = FrameTable::from_pts(
            [0, 100, 33, 66].map(|m| Time::from_ticks(m * MS)),
            Time::from_ticks(133 * MS),
        );
        assert_eq!(t.frame_at(Time::from_ticks(66 * MS)), 2);
        assert_eq!(t.frame_at(Time::from_ticks(99 * MS)), 3);
    }

    /// The vectors the TypeScript twin (`engine-client` `decode/vfr.ts`) is checked against: both sides give the same picture for every query.
    #[test]
    fn agrees_with_the_shared_contract_vectors() {
        let j: serde_json::Value =
            serde_json::from_str(include_str!("../../../tests/fixtures/vfr-contract.json"))
                .unwrap();
        for c in j["cases"].as_array().unwrap() {
            let us: Vec<i64> = c["pts_us"]
                .as_array()
                .unwrap()
                .iter()
                .map(|v| v.as_i64().unwrap())
                .collect();
            let t = FrameTable::from_pts(
                us.iter().map(|&u| Time::from_micros(u).unwrap()),
                Time::ZERO,
            );
            let tol_us = c["tolerance_us"].as_i64().unwrap();
            assert_eq!(
                t.tolerance(),
                Time::from_micros(tol_us).unwrap(),
                "{}",
                c["name"]
            );
            for q in c["queries"].as_array().unwrap() {
                let (ticks, want) = (q[0].as_i64().unwrap(), q[1].as_u64().unwrap() as usize);
                assert_eq!(
                    t.frame_at(Time::from_ticks(ticks)),
                    want,
                    "{} at {ticks}",
                    c["name"]
                );
            }
        }
    }
}
