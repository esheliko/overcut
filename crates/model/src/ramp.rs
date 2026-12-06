//! Speed ramps (M4 T3-03, schema 22, `docs/features/speed-ramps.md`): a clip's speed as a curve over its own time.
//!
//! The ramp is a **shape**: it says how the clip's source window is spread over the clip's timeline length, so the clip keeps its length and
//! its window and only the pace inside changes (the average stays the clip's constant `speed`). The map from timeline offset to source offset
//! is the integral of the speed curve, computed in integers only (ADR 0010), so it is exact, the same on every platform and never goes
//! backwards.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// A ramp has 2 to 4 points (the first and the last are the clip's ends).
pub const MIN_RAMP_POINTS: usize = 2;
pub const MAX_RAMP_POINTS: usize = 4;
/// `at` is in thousandths of the clip's length.
pub const RAMP_AT_ONE: u32 = 1000;
/// `speed` is relative to the clip's average, in thousandths: 1000 = average pace. 10 = 1/100 of it, 8000 = 8 times.
pub const MIN_RAMP_SPEED: u32 = 10;
pub const MAX_RAMP_SPEED: u32 = 8000;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct RampPoint {
    /// Where in the clip, in thousandths of its length (first point 0, last 1000, strictly increasing).
    pub at: u32,
    /// Relative pace at this point, thousandths (`MIN_RAMP_SPEED..=MAX_RAMP_SPEED`).
    pub speed: u32,
    /// The pace eases (a cubic, flat at both ends) to the next point instead of changing in a straight line. Always false on the last point.
    #[serde(default, skip_serializing_if = "is_false")]
    pub smooth: bool,
}

fn is_false(b: &bool) -> bool {
    !*b
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct SpeedRamp {
    pub points: Vec<RampPoint>,
}

/// Fixed-point scale of the position inside a segment (2^20: a segment of ten minutes is cut into steps of under a millisecond).
const XS: i128 = 1 << 20;
/// Bits of the share of the window read so far (`done / total`); the window's own resolution is `window / 2^20` ticks, finer than a frame.
const FRAC: u32 = 20;

impl SpeedRamp {
    /// `Err` names the problem.
    pub fn validate(&self) -> Result<(), &'static str> {
        let p = &self.points;
        if !(MIN_RAMP_POINTS..=MAX_RAMP_POINTS).contains(&p.len()) {
            return Err("a speed ramp has 2 to 4 points");
        }
        if p[0].at != 0 || p[p.len() - 1].at != RAMP_AT_ONE {
            return Err("a speed ramp starts at 0 and ends at 1000");
        }
        if p.windows(2).any(|w| w[0].at >= w[1].at) {
            return Err("ramp points must be in order");
        }
        if p.iter()
            .any(|q| !(MIN_RAMP_SPEED..=MAX_RAMP_SPEED).contains(&q.speed))
        {
            return Err("ramp speed out of range");
        }
        if p[p.len() - 1].smooth {
            return Err("the last ramp point has no segment after it");
        }
        Ok(())
    }

    /// Area under segment `i` up to position `x` (fixed point, `0..=XS`), in units of `1 / 2^81` of (thousandths of length x thousandths of
    /// pace). Linear: `d(aX + (b-a)X^2/2)`; smooth: `d(aX + (b-a)(2X^3 - X^4)/2)` (the pace follows `3x^2 - 2x^3`). Both rise with `x`
    /// because the pace is positive, so the map is monotonic. The biggest term is about 2^103 and the sum of three 2^105, so the share (`<< 20`) still fits `i128`.
    fn seg_area(&self, i: usize, x: i128) -> i128 {
        let (p, q) = (self.points[i], self.points[i + 1]);
        let d = i128::from(q.at - p.at);
        let (a, b) = (i128::from(p.speed), i128::from(q.speed));
        let base = a * x * (1 << 61);
        let bend = if p.smooth {
            (b - a) * (((x * x * x) << 21) - x * x * x * x)
        } else {
            (b - a) * ((x * x) << 40)
        };
        d * (base + bend)
    }

    /// Source offset (ticks into the window of `src_len` ticks) read `delta` ticks into a clip `dur` ticks long. `0` at the start, always
    /// below `src_len` while `delta < dur`, never decreasing as `delta` grows. `None` only on a malformed ramp.
    pub fn source_offset(&self, delta: i64, dur: i64, src_len: i64) -> Option<i64> {
        if delta <= 0 || dur <= 0 || src_len <= 0 {
            return Some(0);
        }
        if delta >= dur {
            return Some(src_len);
        }
        let n = self.points.len();
        if n < 2 {
            return None;
        }
        let areas: Vec<i128> = (0..n - 1).map(|i| self.seg_area(i, XS)).collect();
        let total: i128 = areas.iter().sum();
        let t = i128::from(delta) * i128::from(RAMP_AT_ONE);
        let dur = i128::from(dur);
        let seg = (0..n - 1)
            .rev()
            .find(|&i| i128::from(self.points[i].at) * dur <= t)?;
        let span = i128::from(self.points[seg + 1].at - self.points[seg].at) * dur;
        let x = ((t - i128::from(self.points[seg].at) * dur) * XS) / span;
        let done: i128 = areas[..seg].iter().sum::<i128>() + self.seg_area(seg, x);
        let frac = (done << FRAC) / total;
        let off = (i128::from(src_len) * frac) >> FRAC;
        i64::try_from(off.min(i128::from(src_len) - 1)).ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pt(at: u32, speed: u32, smooth: bool) -> RampPoint {
        RampPoint { at, speed, smooth }
    }
    fn ramp(points: &[RampPoint]) -> SpeedRamp {
        SpeedRamp {
            points: points.to_vec(),
        }
    }
    const DUR: i64 = 705_600_000 * 10; // ten seconds of ticks
    const SRC: i64 = 705_600_000 * 7;

    #[test]
    fn a_flat_ramp_is_the_constant_speed_map() {
        let r = ramp(&[pt(0, 1000, false), pt(1000, 1000, false)]);
        for d in [0, 1, 12345, DUR / 3, DUR / 2, DUR - 1] {
            let exact = i128::from(d) * i128::from(SRC) / i128::from(DUR);
            let got = i128::from(r.source_offset(d, DUR, SRC).unwrap());
            assert!(
                (exact - got).abs() <= i128::from(SRC >> 18),
                "d={d} exact={exact} got={got}"
            );
        }
    }

    #[test]
    fn the_map_starts_at_zero_stays_inside_the_window_and_never_goes_back() {
        for r in [
            ramp(&[pt(0, 100, true), pt(1000, 4000, false)]),
            ramp(&[pt(0, 4000, true), pt(400, 10, false), pt(1000, 3000, false)]),
            ramp(&[
                pt(0, 1000, false),
                pt(1, 8000, true),
                pt(2, 10, false),
                pt(1000, 1000, false),
            ]),
        ] {
            r.validate().unwrap();
            assert_eq!(r.source_offset(0, DUR, SRC), Some(0));
            let mut last = 0;
            for i in 0..4000 {
                let d = i128::from(DUR) * i128::from(i) / 4000;
                let off = r.source_offset(d as i64, DUR, SRC).unwrap();
                assert!(off >= last && off < SRC, "i={i} off={off} last={last}");
                last = off;
            }
            // tiny clips and tiny windows too
            for (dur, src) in [(1, 1), (2, 5), (7, 3), (1000, 999)] {
                let mut last = 0;
                for d in 0..dur {
                    let off = r.source_offset(d, dur, src).unwrap();
                    assert!(off >= last && off < src.max(1));
                    last = off;
                }
            }
        }
    }

    #[test]
    fn a_slow_start_reads_less_source_early_and_a_fast_one_more() {
        let slow = ramp(&[pt(0, 100, false), pt(1000, 1900, false)]);
        let fast = ramp(&[pt(0, 1900, false), pt(1000, 100, false)]);
        let at = DUR / 4;
        assert!(slow.source_offset(at, DUR, SRC).unwrap() < SRC / 4);
        assert!(fast.source_offset(at, DUR, SRC).unwrap() > SRC / 4);
    }

    #[test]
    fn validation_names_the_problem() {
        assert!(ramp(&[pt(0, 1000, false)]).validate().is_err());
        assert!(ramp(&[pt(0, 1000, false), pt(900, 1000, false)])
            .validate()
            .is_err());
        assert!(ramp(&[
            pt(0, 1000, false),
            pt(0, 1000, false),
            pt(1000, 1000, false)
        ])
        .validate()
        .is_err());
        assert!(ramp(&[pt(0, 5, false), pt(1000, 1000, false)])
            .validate()
            .is_err());
        assert!(ramp(&[pt(0, 1000, false), pt(1000, 9000, false)])
            .validate()
            .is_err());
        assert!(ramp(&[pt(0, 1000, true), pt(1000, 1000, true)])
            .validate()
            .is_err());
        assert!(
            ramp(&[pt(0, 1000, true), pt(500, 10, false), pt(1000, 8000, false)])
                .validate()
                .is_ok()
        );
    }

    #[test]
    fn a_straight_line_ramp_matches_the_exact_integral() {
        // pace 0.2 -> 1.8 over the clip: the share read by the middle is 0.1 + 0.8 * 0.25 = 0.3 of the window
        let r = ramp(&[pt(0, 200, false), pt(1000, 1800, false)]);
        let off = r.source_offset(DUR / 2, DUR, SRC).unwrap();
        let want = SRC * 3 / 10;
        assert!((off - want).abs() <= SRC >> 18, "{off} vs {want}");
        // an eased segment is symmetric about its middle when both ends match: half the window at half the time
        let s = ramp(&[pt(0, 500, true), pt(1000, 500, false)]);
        let off = s.source_offset(DUR / 2, DUR, SRC).unwrap();
        assert!((off - SRC / 2).abs() <= SRC >> 18);
    }
}
