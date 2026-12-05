//! Text clips (M3 T1-03, TX-01, `docs/features/text.md`).
//!
//! A text clip is a clip on a [`crate::TrackKind::Text`] track whose `text` holds what to write and how it looks. Placement, scale,
//! rotation, opacity and their keyframes are the clip's ordinary `transform`, so text moves and animates like any picture. Sizes are
//! fractions of the canvas (like the transform), so a title keeps its look when the canvas changes. Style values are plain numbers
//! for now; text animations (TX-02) can turn them into `Animated` later with `#[serde(default)]`, as the transform did.

use crate::time::Time;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// Longest text a clip may hold, in characters.
pub const MAX_TEXT_CHARS: usize = 5_000;
/// Bounds of [`TextContent::size`] (fraction of the canvas height).
pub const MIN_TEXT_SIZE: f64 = 0.005;
pub const MAX_TEXT_SIZE: f64 = 1.0;

/// The bundled typefaces (`apps/web/public/fonts`, all SIL OFL). Hebrew, Arabic and Chinese/Japanese fall back to Noto by script.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum TextFont {
    /// Inter Bold.
    #[default]
    Sans,
    /// Lora Bold.
    Serif,
    /// Bebas Neue (capitals only by design).
    Display,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum TextAlign {
    Left,
    #[default]
    Center,
    Right,
}

/// An outline drawn around every letter, under the fill.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct TextStroke {
    pub colour: [u8; 3],
    /// Outline width as a fraction of the font size, `0..=0.3`.
    pub width: f64,
}

/// A soft copy of the letters behind them.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct TextShadow {
    pub colour: [u8; 3],
    /// `0..=1`.
    pub opacity: f64,
    /// Offset as a fraction of the font size, `-1..=1` each (+ right, + down).
    pub offset_x: f64,
    pub offset_y: f64,
    /// Blur radius as a fraction of the font size, `0..=1`.
    pub blur: f64,
}

/// A filled box behind the whole text block.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct TextBox {
    pub colour: [u8; 3],
    /// `0..=1`.
    pub opacity: f64,
    /// Space around the text as a fraction of the font size, `0..=2`.
    pub padding: f64,
}

fn default_size() -> f64 {
    0.08
}
fn white() -> [u8; 3] {
    [255, 255, 255]
}
fn default_line_spacing() -> f64 {
    1.2
}
fn default_wrap() -> f64 {
    0.9
}
fn is_zero(v: &f64) -> bool {
    *v == 0.0
}
fn is_false(v: &bool) -> bool {
    !*v
}

/// What a text clip writes and how it looks.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct TextContent {
    /// The text, as typed (any script; `\n` starts a new line). May be empty (draws nothing).
    pub text: String,
    #[serde(default)]
    pub font: TextFont,
    /// Font size (the em) as a fraction of the canvas height, `MIN_TEXT_SIZE..=MAX_TEXT_SIZE`. Default 0.08 (86 px on 1080p).
    #[serde(default = "default_size")]
    pub size: f64,
    /// Fill colour (sRGB).
    #[serde(default = "white")]
    pub colour: [u8; 3],
    #[serde(default)]
    pub align: TextAlign,
    /// Extra space after every letter as a fraction of the font size, `-0.5..=2`. Not written when 0.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub letter_spacing: f64,
    /// Distance between baselines as a multiple of the font size, `0.5..=4`.
    #[serde(default = "default_line_spacing")]
    pub line_spacing: f64,
    /// Lines wrap at this width, a fraction of the canvas width, `0.05..=4`.
    #[serde(default = "default_wrap")]
    pub wrap: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stroke: Option<TextStroke>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shadow: Option<TextShadow>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub background: Option<TextBox>,
    /// When each word of a subtitle cue is spoken (M3 T1-02 auto captions, schema 13, `docs/features/captions.md`), for the karaoke
    /// highlight (T1-06). Times are from the clip's start, in order, at most `MAX_CUE_WORDS`. Only on cue clips; absent everywhere else
    /// (a track style never carries it). Read only while the words still spell the cue's text (an edited cue falls back to plain text).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub words: Option<Vec<WordTime>>,
    /// Karaoke (M3 T1-06, schema 14, `docs/features/subtitles.md`): the word being spoken draws in this colour (from `words`); a cue without
    /// usable word times draws all its words in it. Absent: no highlight.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub highlight: Option<[u8; 3]>,
    /// Caption line breaks (M3 T1-06): at most `caption_chars` characters per line for this canvas, two lines balanced in width, and a word
    /// is never cut (a word wider than the box overflows it instead). Not written when false.
    #[serde(default, skip_serializing_if = "is_false")]
    pub balance: bool,
    /// How the text comes in, goes out and loops (M3 T2-01, schema 14, `docs/features/text.md`), evaluated by `app-text` at the clip's local
    /// time, the same in the preview and in export. Absent: still.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub motion: Option<TextMotion>,
    /// A graphic instead of words (M3 T3-02, schema 16, `docs/features/shapes.md`): a shape, line, arrow or SVG picture drawn by `app-text`
    /// like a title. The clip then writes no words (`text` empty, no cue word times or highlight). Absent: a title.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shape: Option<Box<crate::Shape>>,
}

/// A text animation preset (M3 T2-01).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum MotionPreset {
    /// Opacity 0 -> 1 (in), 1 -> 0 (out); a loop pulses it.
    Fade,
    /// Rises from below while fading in; a loop bobs it.
    SlideUp,
    /// Grows from small with a little overshoot; a loop breathes the size.
    Pop,
    /// One character after another (always per character).
    Typewriter,
    /// One word after another (always per word).
    WordReveal,
}

/// What moves as one: the whole text, each word (UAX #14 segments, so Chinese and Japanese go per character) or each character.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum MotionUnit {
    #[default]
    Whole,
    Word,
    Character,
}

/// One animation: a preset, what it moves, and how long it takes (ticks, ADR 0010; a loop's period).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct Motion {
    pub preset: MotionPreset,
    #[serde(default)]
    pub by: MotionUnit,
    pub duration: Time,
}

impl Motion {
    /// The unit the preset really moves (typewriter is always per character, word reveal per word).
    pub fn unit(&self) -> MotionUnit {
        match self.preset {
            MotionPreset::Typewriter => MotionUnit::Character,
            MotionPreset::WordReveal => MotionUnit::Word,
            _ => self.by,
        }
    }
}

/// Shortest and longest animation (and loop period): one tick to 30 seconds.
pub const MAX_MOTION_TICKS: i64 = 30 * crate::time::TICKS_PER_SECOND;

/// The animations of a text clip. `in` plays from the clip's start, `out` ends at its end (both shortened in proportion when the clip is
/// shorter than the two together), `loop` repeats in between.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct TextMotion {
    #[serde(rename = "in", default, skip_serializing_if = "Option::is_none")]
    pub enter: Option<Motion>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub out: Option<Motion>,
    #[serde(rename = "loop", default, skip_serializing_if = "Option::is_none")]
    pub repeat: Option<Motion>,
}

/// One spoken word of a cue: its text (with the leading space the recogniser gave it, if any) and when it is said, from the clip's start.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct WordTime {
    pub text: String,
    pub start: Time,
    pub end: Time,
}

/// The most words a cue may time (a cue holds at most `MAX_TEXT_CHARS` characters anyway).
pub const MAX_CUE_WORDS: usize = 1000;

impl TextContent {
    /// The style a new title starts with: white sans at 8% of the canvas height, centred.
    pub fn new(text: &str) -> TextContent {
        TextContent {
            text: text.to_string(),
            font: TextFont::Sans,
            size: default_size(),
            colour: white(),
            align: TextAlign::Center,
            letter_spacing: 0.0,
            line_spacing: default_line_spacing(),
            wrap: default_wrap(),
            stroke: None,
            shadow: None,
            background: None,
            words: None,
            highlight: None,
            balance: false,
            motion: None,
            shape: None,
        }
    }

    /// Every number finite and in range, the text not too long.
    pub fn validate(&self) -> Result<(), &'static str> {
        let within = |v: f64, lo: f64, hi: f64| v.is_finite() && v >= lo && v <= hi;
        if self.text.chars().count() > MAX_TEXT_CHARS {
            return Err("text is longer than 5000 characters");
        }
        if !within(self.size, MIN_TEXT_SIZE, MAX_TEXT_SIZE) {
            return Err("text size is out of range");
        }
        if !within(self.letter_spacing, -0.5, 2.0) || !within(self.line_spacing, 0.5, 4.0) {
            return Err("text spacing is out of range");
        }
        if !within(self.wrap, 0.05, 4.0) {
            return Err("text wrap width is out of range");
        }
        if let Some(s) = self.stroke {
            if !within(s.width, 0.0, 0.3) {
                return Err("text outline width is out of range");
            }
        }
        if let Some(s) = self.shadow {
            if !within(s.opacity, 0.0, 1.0)
                || !within(s.offset_x, -1.0, 1.0)
                || !within(s.offset_y, -1.0, 1.0)
                || !within(s.blur, 0.0, 1.0)
            {
                return Err("text shadow is out of range");
            }
        }
        if let Some(words) = &self.words {
            if words.len() > MAX_CUE_WORDS {
                return Err("a cue times more than 1000 words");
            }
            let mut prev = Time::ZERO;
            for w in words {
                if w.start < prev || w.end < w.start || w.text.chars().count() > MAX_TEXT_CHARS {
                    return Err("cue word times are out of order");
                }
                prev = w.start;
            }
        }
        if let Some(m) = &self.motion {
            for a in [m.enter, m.out, m.repeat].into_iter().flatten() {
                if a.duration.ticks() < 1 || a.duration.ticks() > MAX_MOTION_TICKS {
                    return Err("text animation length is out of range");
                }
            }
        }
        if let Some(b) = self.background {
            if !within(b.opacity, 0.0, 1.0) || !within(b.padding, 0.0, 2.0) {
                return Err("text box is out of range");
            }
        }
        if let Some(s) = &self.shape {
            if !self.text.is_empty() || self.words.is_some() || self.highlight.is_some() {
                return Err("a graphic writes no words");
            }
            s.validate()?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_minimal_document_gets_the_defaults_and_round_trips() {
        let t: TextContent = serde_json::from_str(r#"{"text":"Hi"}"#).unwrap();
        assert_eq!(t, TextContent::new("Hi"));
        let json = serde_json::to_string(&t).unwrap();
        assert!(!json.contains("letter_spacing") && !json.contains("stroke"));
        assert_eq!(serde_json::from_str::<TextContent>(&json).unwrap(), t);
        assert!(t.validate().is_ok());
    }

    #[test]
    fn out_of_range_values_are_refused() {
        let mut t = TextContent::new("x");
        t.size = 0.0;
        assert!(t.validate().is_err());
        t.size = f64::NAN;
        assert!(t.validate().is_err());
        let mut t = TextContent::new("x");
        t.stroke = Some(TextStroke {
            colour: [0, 0, 0],
            width: 0.5,
        });
        assert!(t.validate().is_err());
        let mut t = TextContent::new("x");
        t.shadow = Some(TextShadow {
            colour: [0, 0, 0],
            opacity: 2.0,
            offset_x: 0.0,
            offset_y: 0.0,
            blur: 0.0,
        });
        assert!(t.validate().is_err());
        let t = TextContent::new(&"a".repeat(MAX_TEXT_CHARS + 1));
        assert!(t.validate().is_err());
        let mut t = TextContent::new("x");
        let m = |ticks| Motion {
            preset: MotionPreset::Fade,
            by: MotionUnit::Whole,
            duration: Time::from_ticks(ticks),
        };
        t.motion = Some(TextMotion {
            enter: Some(m(0)),
            ..TextMotion::default()
        });
        assert!(t.validate().is_err());
        t.motion = Some(TextMotion {
            out: Some(m(MAX_MOTION_TICKS + 1)),
            ..TextMotion::default()
        });
        assert!(t.validate().is_err());
        t.motion = Some(TextMotion {
            repeat: Some(m(MAX_MOTION_TICKS)),
            ..TextMotion::default()
        });
        assert!(t.validate().is_ok());
    }

    #[test]
    fn motion_and_caption_fields_use_short_json_and_presets_force_their_unit() {
        let t: TextContent = serde_json::from_str(
            r#"{"text":"Hi","highlight":[255,212,0],"balance":true,"motion":{"in":{"preset":"typewriter","duration":352800000},"loop":{"preset":"pop","by":"word","duration":705600000}}}"#,
        )
        .unwrap();
        let m = t.motion.unwrap();
        assert_eq!(m.enter.unwrap().unit(), MotionUnit::Character);
        assert_eq!(m.repeat.unwrap().unit(), MotionUnit::Word);
        assert!(m.out.is_none());
        let json = serde_json::to_string(&t).unwrap();
        assert!(
            json.contains(r#""in":"#) && json.contains(r#""loop":"#) && !json.contains("\"out\"")
        );
        assert_eq!(serde_json::from_str::<TextContent>(&json).unwrap(), t);
        let plain = serde_json::to_string(&TextContent::new("x")).unwrap();
        assert!(
            !plain.contains("balance") && !plain.contains("motion") && !plain.contains("highlight")
        );
    }
}
