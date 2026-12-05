//! A text clip at one moment (M3 T1-06 karaoke, T2-01 text animations; `docs/features/text.md`, `docs/features/subtitles.md`).
//!
//! [`frame`] turns a clip's content, its local time and its length (ticks, ADR 0010) into what to draw: a whole-layer look (opacity, offset,
//! size) the compositor applies to the cached bitmap, and, only for per-word or per-character animations and the karaoke word, the state the
//! raster needs per glyph. Pure and deterministic: the preview and every exporter ask the same function, so they draw the same frame.

use app_model::{Motion, MotionPreset, MotionUnit, TextContent};
use std::fmt::Write as _;
use std::ops::Range;
use unicode_linebreak::linebreaks;
use unicode_script::{Script, UnicodeScript};

/// Which part of an animation is playing.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Phase {
    In,
    Out,
    Loop,
}

/// An animation playing now. `progress`: in and out run 0 (hidden) -> 1 (at rest) (out plays backwards in time); a loop is the position
/// `0..1` inside its period.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Active {
    pub motion: Motion,
    pub phase: Phase,
    pub progress: f32,
}

/// How one unit (the whole text, a word or a character) looks: opacity `0..=1`, vertical offset in font sizes (+ down), size factor.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Look {
    pub alpha: f32,
    pub dy: f32,
    pub scale: f32,
}

impl Look {
    pub const REST: Look = Look {
        alpha: 1.0,
        dy: 0.0,
        scale: 1.0,
    };
}

/// The karaoke state: no highlight, every word, or the bytes of the word being spoken.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Highlight {
    None,
    All,
    Word { index: usize, bytes: Range<usize> },
}

/// What to draw at one moment.
#[derive(Clone, Debug, PartialEq)]
pub struct TextFrame {
    /// Applied to the whole bitmap by the compositor (`dy` here is a fraction of the canvas height, + down).
    pub layer: Look,
    /// A per-word or per-character animation the raster draws glyph by glyph.
    pub glyphs: Option<Active>,
    pub highlight: Highlight,
}

impl TextFrame {
    /// A title at rest: no animation, no highlight.
    pub fn still() -> TextFrame {
        TextFrame {
            layer: Look::REST,
            glyphs: None,
            highlight: Highlight::None,
        }
    }

    /// Names the bitmap this frame needs (empty: the still bitmap). Equal keys draw equal pixels for the same content, canvas and scale.
    pub fn key(&self, content: &TextContent) -> String {
        let mut k = String::new();
        match &self.highlight {
            Highlight::None => {}
            Highlight::All => k.push_str("hA"),
            Highlight::Word { index, .. } => {
                let _ = write!(k, "h{index}");
            }
        }
        if let Some(a) = self.glyphs {
            let phase = match a.phase {
                Phase::In => 'i',
                Phase::Out => 'o',
                Phase::Loop => 'l',
            };
            if stepped(a.motion.preset) {
                // Typewriter and word reveal only change when one more unit shows: cacheable.
                let (_, n) = units(&content.text, a.motion.unit());
                let _ = write!(k, "s{phase}{}", revealed(a, n));
            } else {
                let _ = write!(k, "m{phase}{}", (a.progress * 4096.0).round() as i32);
            }
        }
        k
    }

    /// Worth keeping in a cache: a still or karaoke bitmap, or a typewriter step (smooth per-glyph motion changes every frame).
    pub fn cacheable(&self) -> bool {
        self.glyphs.is_none_or(|a| stepped(a.motion.preset))
    }
}

fn stepped(p: MotionPreset) -> bool {
    matches!(p, MotionPreset::Typewriter | MotionPreset::WordReveal)
}

/// The animation playing at `t` (ticks from the clip's start) in a clip `length` ticks long. In and out are shortened in proportion when
/// they do not both fit; the loop runs between them, its period starting when `in` ends.
pub fn active(content: &TextContent, t: i64, length: i64) -> Option<Active> {
    let m = content.motion?;
    let mut d_in = m.enter.map_or(0, |a| a.duration.ticks().max(1));
    let mut d_out = m.out.map_or(0, |a| a.duration.ticks().max(1));
    if length > 0 && d_in + d_out > length {
        let sum = i128::from(d_in + d_out);
        d_in = (i128::from(d_in) * i128::from(length) / sum) as i64;
        d_out = length - d_in;
    }
    if let Some(a) = m.enter {
        if t < d_in {
            return Some(Active {
                motion: a,
                phase: Phase::In,
                progress: (t.max(0) as f64 / d_in as f64) as f32,
            });
        }
    }
    if let Some(a) = m.out {
        if length > 0 && d_out > 0 && t >= length - d_out {
            return Some(Active {
                motion: a,
                phase: Phase::Out,
                progress: ((length - t).max(0) as f64 / d_out as f64).min(1.0) as f32,
            });
        }
    }
    let a = m.repeat?;
    let period = a.duration.ticks().max(1);
    Some(Active {
        motion: a,
        phase: Phase::Loop,
        progress: ((t - d_in).rem_euclid(period) as f64 / period as f64) as f32,
    })
}

fn ease_out_cubic(x: f32) -> f32 {
    1.0 - (1.0 - x).powi(3)
}

/// Overshoots to about 1.1 before settling at 1.
fn ease_out_back(x: f32) -> f32 {
    const C1: f32 = 1.70158;
    const C3: f32 = C1 + 1.0;
    1.0 + C3 * (x - 1.0).powi(3) + C1 * (x - 1.0).powi(2)
}

/// Share of a loop period spent revealing (typewriter, word reveal); the rest holds the whole text.
const LOOP_REVEAL: f32 = 0.7;

/// How many of `n` units a stepped animation shows.
pub fn revealed(a: Active, n: usize) -> usize {
    let p = match a.phase {
        Phase::Loop => (a.progress / LOOP_REVEAL).min(1.0),
        _ => a.progress,
    };
    if p >= 1.0 {
        n
    } else {
        ((p * n as f32).ceil() as usize).min(n)
    }
}

/// Progress `0..=1` of unit `i` of `n` when the whole animation is at `p`: units start one after another, each taking a window of the time
/// (a third or more), so a word or a letter overlaps its neighbours.
pub fn unit_progress(p: f32, i: usize, n: usize) -> f32 {
    if n <= 1 {
        return p.clamp(0.0, 1.0);
    }
    let w = (1.0 / n as f32).max(0.35);
    let a = (1.0 - w) * i as f32 / (n - 1) as f32;
    ((p - a) / w).clamp(0.0, 1.0)
}

/// The look of unit `i` of `n` under `a`.
pub fn look(a: Active, i: usize, n: usize) -> Look {
    let preset = a.motion.preset;
    if stepped(preset) {
        let shown = i < revealed(a, n);
        return Look {
            alpha: if shown { 1.0 } else { 0.0 },
            ..Look::REST
        };
    }
    if a.phase == Phase::Loop {
        // A wave across the units: each one a little later in the period.
        let x = (a.progress - i as f32 / n.max(1) as f32).rem_euclid(1.0);
        let wave = (x * std::f32::consts::TAU).sin();
        return match preset {
            MotionPreset::Fade => Look {
                alpha: 0.675 + 0.325 * (x * std::f32::consts::TAU).cos(),
                ..Look::REST
            },
            MotionPreset::SlideUp => Look {
                dy: -0.12 * wave,
                ..Look::REST
            },
            _ => Look {
                scale: 1.0 + 0.08 * wave,
                ..Look::REST
            },
        };
    }
    // In and out: out walks the units from the last back, so the first one to come is the first to go.
    let j = if a.phase == Phase::Out {
        n - 1 - i.min(n - 1)
    } else {
        i
    };
    let q = unit_progress(a.progress, j, n);
    let e = ease_out_cubic(q);
    match preset {
        MotionPreset::Fade => Look {
            alpha: e,
            ..Look::REST
        },
        MotionPreset::SlideUp => Look {
            alpha: e,
            dy: 0.6 * (1.0 - e),
            scale: 1.0,
        },
        _ => Look {
            alpha: (q * 3.0).min(1.0),
            dy: 0.0,
            scale: ease_out_back(q).max(0.0),
        },
    }
}

/// The unit of every byte of `text` and how many units there are: all 0 for the whole text; per word, the UAX #14 segments (a word and
/// the spaces after it; Chinese and Japanese break between characters); per character, each letter with its combining marks, spaces
/// joining the letter before them.
pub fn units(text: &str, unit: MotionUnit) -> (Vec<u32>, usize) {
    let mut of = vec![0u32; text.len()];
    match unit {
        MotionUnit::Whole => (of, 1),
        MotionUnit::Word => {
            let mut start = 0;
            let mut n = 0u32;
            for (pos, _) in linebreaks(text) {
                if pos > start {
                    if !text[start..pos].trim().is_empty() {
                        of[start..pos].fill(n);
                        n += 1;
                    } else {
                        of[start..pos].fill(n.saturating_sub(1));
                    }
                }
                start = pos;
            }
            (of, (n as usize).max(1))
        }
        MotionUnit::Character => {
            let mut n = 0u32;
            for (b, c) in text.char_indices() {
                let joins = c.is_whitespace() || c.script() == Script::Inherited;
                if !joins {
                    n += 1;
                }
                of[b..b + c.len_utf8()].fill(n.saturating_sub(1));
            }
            (of, (n as usize).max(1))
        }
    }
}

/// The karaoke state at `t`: the word whose start is the latest at or before `t` (none before the first word), while the cue's words still
/// spell its text; a cue without them highlights every word.
pub fn highlight(content: &TextContent, t: i64) -> Highlight {
    if content.highlight.is_none() {
        return Highlight::None;
    }
    let words = match &content.words {
        Some(w) if !w.is_empty() && w.iter().map(|w| w.text.as_str()).eq_joined(&content.text) => w,
        _ => return Highlight::All,
    };
    let Some(index) = words.iter().rposition(|w| w.start.ticks() <= t) else {
        return Highlight::None;
    };
    let start: usize = words[..index].iter().map(|w| w.text.len()).sum();
    let word = &words[index].text;
    let lead = word.len() - word.trim_start().len();
    let bytes = start + lead..start + word.trim_end().len();
    Highlight::Word { index, bytes }
}

trait EqJoined {
    fn eq_joined(self, text: &str) -> bool;
}

impl<'a, I: Iterator<Item = &'a str>> EqJoined for I {
    fn eq_joined(self, text: &str) -> bool {
        let mut rest = text;
        for part in self {
            match rest.strip_prefix(part) {
                Some(r) => rest = r,
                None => return false,
            }
        }
        rest.is_empty()
    }
}

/// The frame of `content` at `t` ticks from the clip's start, in a clip `length` ticks long.
pub fn frame(content: &TextContent, t: i64, length: i64) -> TextFrame {
    let mut out = TextFrame {
        highlight: highlight(content, t),
        ..TextFrame::still()
    };
    if let Some(a) = active(content, t, length) {
        if a.motion.unit() == MotionUnit::Whole {
            let l = look(a, 0, 1);
            out.layer = Look {
                dy: l.dy * content.size as f32,
                ..l
            };
        } else {
            out.glyphs = Some(a);
        }
    }
    out
}

/// Extra room around the text block for per-unit motion (a letter sliding up from below, a word popping past its size), in font sizes.
pub fn motion_room(content: &TextContent) -> f32 {
    let Some(m) = content.motion else {
        return 0.0;
    };
    if [m.enter, m.out, m.repeat]
        .into_iter()
        .flatten()
        .any(|a| a.unit() != MotionUnit::Whole && !stepped(a.preset))
    {
        0.7
    } else {
        0.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use app_model::{TextMotion, Time, WordTime};

    const S: i64 = 705_600_000;

    fn motion(preset: MotionPreset, by: MotionUnit, secs: f64) -> Motion {
        Motion {
            preset,
            by,
            duration: Time::from_ticks((secs * S as f64) as i64),
        }
    }

    fn titled(m: TextMotion) -> TextContent {
        let mut c = TextContent::new("Hello big world");
        c.motion = Some(m);
        c
    }

    #[test]
    fn in_out_and_loop_take_their_turns_and_shrink_to_fit() {
        let c = titled(TextMotion {
            enter: Some(motion(MotionPreset::Fade, MotionUnit::Whole, 1.0)),
            out: Some(motion(MotionPreset::Fade, MotionUnit::Whole, 1.0)),
            repeat: Some(motion(MotionPreset::Pop, MotionUnit::Whole, 2.0)),
        });
        let at = |t: f64, len: i64| active(&c, (t * S as f64) as i64, len * S);
        let a = at(0.5, 4).unwrap();
        assert_eq!((a.phase, a.progress), (Phase::In, 0.5));
        let a = at(1.5, 4).unwrap();
        assert_eq!((a.phase, a.progress), (Phase::Loop, 0.25));
        let a = at(3.25, 4).unwrap();
        assert_eq!((a.phase, a.progress), (Phase::Out, 0.75));
        // A 1 s clip: in and out get half a second each.
        let a = at(0.25, 1).unwrap();
        assert_eq!((a.phase, a.progress), (Phase::In, 0.5));
        let a = at(0.75, 1).unwrap();
        assert_eq!((a.phase, a.progress), (Phase::Out, 0.5));
        assert!(active(&TextContent::new("x"), 0, S).is_none());
    }

    #[test]
    fn whole_text_curves_at_given_ticks() {
        let fade = titled(TextMotion {
            enter: Some(motion(MotionPreset::Fade, MotionUnit::Whole, 1.0)),
            ..TextMotion::default()
        });
        // Ease-out cubic: halfway in time is 7/8 of the way in opacity.
        let f = frame(&fade, S / 2, 3 * S);
        assert!((f.layer.alpha - 0.875).abs() < 1e-6);
        assert!(f.glyphs.is_none());
        assert_eq!(frame(&fade, 0, 3 * S).layer.alpha, 0.0);
        assert_eq!(frame(&fade, S, 3 * S).layer, Look::REST);
        let slide = titled(TextMotion {
            enter: Some(motion(MotionPreset::SlideUp, MotionUnit::Whole, 1.0)),
            ..TextMotion::default()
        });
        // 0.6 font sizes below at the start, as a fraction of the canvas height (size 0.08).
        assert!((frame(&slide, 0, 3 * S).layer.dy - 0.6 * 0.08).abs() < 1e-6);
        let pop = titled(TextMotion {
            enter: Some(motion(MotionPreset::Pop, MotionUnit::Whole, 1.0)),
            ..TextMotion::default()
        });
        assert_eq!(frame(&pop, 0, 3 * S).layer.scale, 0.0);
        // Overshoots past full size before settling.
        let peak = (1..100)
            .map(|k| frame(&pop, k * S / 100, 3 * S).layer.scale)
            .fold(0.0, f32::max);
        assert!(peak > 1.05 && peak < 1.15, "{peak}");
        let out = titled(TextMotion {
            out: Some(motion(MotionPreset::Fade, MotionUnit::Whole, 1.0)),
            ..TextMotion::default()
        });
        assert!(frame(&out, 3 * S - 1, 3 * S).layer.alpha < 1e-6);
        assert_eq!(frame(&out, S, 3 * S).layer, Look::REST);
    }

    #[test]
    fn typewriter_reveals_one_character_at_a_time_in_logical_order() {
        let mut c = TextContent::new("Hi שלום");
        c.motion = Some(TextMotion {
            enter: Some(motion(MotionPreset::Typewriter, MotionUnit::Whole, 1.0)),
            ..TextMotion::default()
        });
        let (of, n) = units(&c.text, MotionUnit::Character);
        assert_eq!(n, 6);
        // The space joins the letter before it; Hebrew letters count in reading order.
        assert_eq!(of[2], 1);
        assert_eq!(of[c.text.find('ש').unwrap()], 2);
        let f = frame(&c, S / 2, 3 * S);
        let a = f.glyphs.unwrap();
        assert_eq!(revealed(a, n), 3);
        assert_eq!(look(a, 2, n).alpha, 1.0);
        assert_eq!(look(a, 3, n).alpha, 0.0);
        // Same step = same bitmap key; the next step another.
        let k = f.key(&c);
        assert_eq!(frame(&c, S / 2 - S / 50, 3 * S).key(&c), k);
        assert_ne!(frame(&c, S * 2 / 3, 3 * S).key(&c), k);
        assert!(f.cacheable());
        assert_eq!(frame(&c, S, 3 * S).key(&c), "");
    }

    #[test]
    fn word_units_follow_uax14_and_cjk_goes_per_character() {
        let (of, n) = units("one two  three", MotionUnit::Word);
        assert_eq!(n, 3);
        assert_eq!((of[0], of[4], of[9]), (0, 1, 2));
        let (_, n) = units("你好世界", MotionUnit::Word);
        assert_eq!(n, 4);
        let (_, n) = units("שלום עולם", MotionUnit::Word);
        assert_eq!(n, 2);
    }

    #[test]
    fn per_word_motion_staggers_and_out_leaves_first_to_last() {
        let c = titled(TextMotion {
            enter: Some(motion(MotionPreset::SlideUp, MotionUnit::Word, 1.0)),
            out: Some(motion(MotionPreset::Fade, MotionUnit::Word, 1.0)),
            ..TextMotion::default()
        });
        let a = frame(&c, S / 4, 4 * S).glyphs.unwrap();
        let (l0, l2) = (look(a, 0, 3), look(a, 2, 3));
        assert!(l0.alpha > l2.alpha && l0.dy < l2.dy);
        assert_eq!(l2.alpha, 0.0);
        assert!(!frame(&c, S / 4, 4 * S).cacheable());
        let o = frame(&c, 4 * S - S / 2, 4 * S).glyphs.unwrap();
        assert_eq!(o.phase, Phase::Out);
        assert!(look(o, 0, 3).alpha < look(o, 2, 3).alpha);
        assert!(motion_room(&c) > 0.0);
    }

    #[test]
    fn loops_wave_across_units() {
        let c = titled(TextMotion {
            repeat: Some(motion(MotionPreset::SlideUp, MotionUnit::Character, 1.0)),
            ..TextMotion::default()
        });
        let a = frame(&c, S / 4, 4 * S).glyphs.unwrap();
        assert_eq!(a.phase, Phase::Loop);
        assert!((look(a, 0, 4).dy + 0.12).abs() < 1e-5);
        assert!(look(a, 1, 4).dy.abs() < 1e-5);
    }

    fn cue() -> TextContent {
        let mut c = TextContent::new("שלום עולם");
        c.highlight = Some([255, 212, 0]);
        c.words = Some(vec![
            WordTime {
                text: "שלום".into(),
                start: Time::from_ticks(0),
                end: Time::from_ticks(S / 2),
            },
            WordTime {
                text: " עולם".into(),
                start: Time::from_ticks(S / 2),
                end: Time::from_ticks(S),
            },
        ]);
        c
    }

    #[test]
    fn karaoke_highlights_the_word_spoken_at_a_tick() {
        let c = cue();
        assert_eq!(
            highlight(&c, 0),
            Highlight::Word {
                index: 0,
                bytes: 0..8
            }
        );
        assert_eq!(
            highlight(&c, S / 2 - 1),
            Highlight::Word {
                index: 0,
                bytes: 0..8
            }
        );
        // The leading space is not part of the highlight.
        assert_eq!(
            highlight(&c, S / 2),
            Highlight::Word {
                index: 1,
                bytes: 9..17
            }
        );
        assert_eq!(highlight(&c, 5 * S), highlight(&c, S / 2));
        assert_eq!(frame(&c, S / 2, S).key(&c), "h1");
        let mut late = cue();
        late.words.as_mut().unwrap()[0].start = Time::from_ticks(S / 4);
        assert_eq!(highlight(&late, 0), Highlight::None);
    }

    #[test]
    fn a_cue_without_usable_words_highlights_all_of_it() {
        let mut edited = cue();
        edited.text = "שלום חבר".into();
        assert_eq!(highlight(&edited, 0), Highlight::All);
        let mut none = cue();
        none.words = None;
        assert_eq!(highlight(&none, 0), Highlight::All);
        none.highlight = None;
        assert_eq!(highlight(&none, 0), Highlight::None);
    }
}
