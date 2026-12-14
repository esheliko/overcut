//! # app-text
//!
//! **Owns**: turning a text clip's [`TextContent`] into pixels the compositor draws (M3 T1-03/T1-04, `docs/features/text.md`): font
//! choice by script (bundled OFL fonts, Noto for Hebrew, Arabic and Chinese/Japanese), shaping with rustybuzz, the Unicode bidi algorithm
//! (Hebrew and Arabic right to left inside any paragraph), line breaking (UAX #14) and wrapping to a width, then a CPU raster with
//! outline, shadow and box. The same bitmap goes to the preview and to export, so both draw identical text.
//!
//! **Does not own**: where the text sits (that is the clip's transform, applied by the compositor like any picture) or how fonts are
//! fetched (the host hands their bytes in).
//!
//! **Rules**: pure and deterministic (no I/O, no clock, no randomness): same fonts + content + size = same pixels on every platform.
//! Sits beside `app-fx`, before `app-render` in the module map; depends only on `app-model`.

mod emoji;
mod layout;
pub mod motion;
mod raster;
pub mod shape;

pub use layout::{caption_chars, layout, Glyph, Layout, Line};
pub use motion::{frame, TextFrame};
pub use raster::{render, render_frame, Bitmap};

use app_model::{TextContent, TextFont};
use unicode_script::{Script, UnicodeScript};

/// One of the bundled font files. The host loads them (`file()` under its font folder) and hands the bytes to [`Fonts::insert`].
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum FontSlot {
    Sans,
    Serif,
    Display,
    Hebrew,
    Arabic,
    /// Chinese and Japanese (a subset of Noto Sans SC: GB2312 level 1, JIS level 1 kanji, kana, CJK punctuation). Loaded on demand.
    Cjk,
    /// Colour emoji (Twemoji, COLR v0 layers with a CPAL palette). Loaded on demand, only when a title has an emoji.
    Emoji,
}

impl FontSlot {
    pub const ALL: [FontSlot; 7] = [
        FontSlot::Sans,
        FontSlot::Serif,
        FontSlot::Display,
        FontSlot::Hebrew,
        FontSlot::Arabic,
        FontSlot::Cjk,
        FontSlot::Emoji,
    ];

    /// File name under the host's font folder (`apps/web/public/fonts`).
    pub fn file(self) -> &'static str {
        match self {
            FontSlot::Sans => "Inter-Bold.ttf",
            FontSlot::Serif => "Lora-Bold.ttf",
            FontSlot::Display => "BebasNeue-Regular.ttf",
            FontSlot::Hebrew => "NotoSansHebrew-Bold.ttf",
            FontSlot::Arabic => "NotoSansArabic-Bold.ttf",
            FontSlot::Cjk => "NotoSansSC-Bold-subset.ttf",
            FontSlot::Emoji => "Twemoji.Mozilla.ttf",
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            FontSlot::Sans => "sans",
            FontSlot::Serif => "serif",
            FontSlot::Display => "display",
            FontSlot::Hebrew => "hebrew",
            FontSlot::Arabic => "arabic",
            FontSlot::Cjk => "cjk",
            FontSlot::Emoji => "emoji",
        }
    }

    pub fn from_name(name: &str) -> Option<FontSlot> {
        FontSlot::ALL.into_iter().find(|s| s.name() == name)
    }

    fn primary(font: TextFont) -> FontSlot {
        match font {
            TextFont::Sans => FontSlot::Sans,
            TextFont::Serif => FontSlot::Serif,
            TextFont::Display => FontSlot::Display,
        }
    }

    /// The script font a character needs, if its script has one.
    fn for_script(c: char) -> Option<FontSlot> {
        match c.script() {
            Script::Hebrew => Some(FontSlot::Hebrew),
            Script::Arabic => Some(FontSlot::Arabic),
            Script::Han | Script::Hiragana | Script::Katakana | Script::Bopomofo => {
                Some(FontSlot::Cjk)
            }
            _ => None,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum TextError {
    /// The bytes are not a font this engine can read.
    BadFont(FontSlot),
}

impl std::fmt::Display for TextError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            TextError::BadFont(s) => write!(f, "{} is not a readable font", s.file()),
        }
    }
}

impl std::error::Error for TextError {}

/// The fonts the host has loaded so far. Owns the bytes; faces are parsed per layout (cheap: table lookups, no copies).
#[derive(Default)]
pub struct Fonts {
    data: Vec<(FontSlot, Vec<u8>)>,
}

impl Fonts {
    pub fn new() -> Fonts {
        Fonts::default()
    }

    /// Adds (or replaces) a font. Refuses bytes that do not parse.
    pub fn insert(&mut self, slot: FontSlot, bytes: Vec<u8>) -> Result<(), TextError> {
        if rustybuzz::Face::from_slice(&bytes, 0).is_none() {
            return Err(TextError::BadFont(slot));
        }
        self.data.retain(|(s, _)| *s != slot);
        self.data.push((slot, bytes));
        Ok(())
    }

    pub fn has(&self, slot: FontSlot) -> bool {
        self.data.iter().any(|(s, _)| *s == slot)
    }

    fn bytes(&self, slot: FontSlot) -> Option<&[u8]> {
        self.data
            .iter()
            .find(|(s, _)| *s == slot)
            .map(|(_, b)| b.as_slice())
    }
}

/// Every font `content` draws with: its typeface plus one per script it uses (Hebrew, Arabic, Chinese/Japanese). The host loads these
/// before it rasterizes (a missing one draws that script with the typeface, usually as empty boxes).
pub fn fonts_needed(content: &TextContent) -> Vec<FontSlot> {
    let mut out = vec![FontSlot::primary(content.font)];
    let mut chars = content.text.chars().peekable();
    while let Some(c) = chars.next() {
        let emoji = emoji::starts(c, chars.peek().copied()).then_some(FontSlot::Emoji);
        if let Some(s) = emoji.or_else(|| FontSlot::for_script(c)) {
            if !out.contains(&s) {
                out.push(s);
            }
        }
    }
    out
}

#[cfg(test)]
pub(crate) mod test_fonts {
    use super::*;

    /// Every bundled font, read from the web app's public folder (the same files the browser loads).
    pub fn all() -> Fonts {
        let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/../../apps/web/public/fonts");
        let mut f = Fonts::new();
        for s in FontSlot::ALL {
            let bytes = std::fs::read(format!("{dir}/{}", s.file()))
                .unwrap_or_else(|e| panic!("{}: {e}", s.file()));
            f.insert(s, bytes).unwrap();
        }
        f
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fonts_needed_lists_the_typeface_then_each_script_once() {
        let mut t = TextContent::new("Hello שלום עולם مرحبا 你好 かな");
        t.font = TextFont::Serif;
        assert_eq!(
            fonts_needed(&t),
            vec![
                FontSlot::Serif,
                FontSlot::Hebrew,
                FontSlot::Arabic,
                FontSlot::Cjk
            ]
        );
        assert_eq!(
            fonts_needed(&TextContent::new("plain")),
            vec![FontSlot::Sans]
        );
    }

    #[test]
    fn bad_font_bytes_are_refused_and_names_round_trip() {
        let mut f = Fonts::new();
        assert_eq!(
            f.insert(FontSlot::Sans, vec![1, 2, 3]),
            Err(TextError::BadFont(FontSlot::Sans))
        );
        assert!(!f.has(FontSlot::Sans));
        for s in FontSlot::ALL {
            assert_eq!(FontSlot::from_name(s.name()), Some(s));
        }
        assert!(test_fonts::all().has(FontSlot::Cjk));
    }
}
