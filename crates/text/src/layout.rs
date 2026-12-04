//! Layout: paragraphs -> font runs -> shaping -> line breaks -> bidi reordering -> positioned glyphs.

use crate::{FontSlot, Fonts};
use app_model::{TextAlign, TextContent};
use rustybuzz::{Direction, Face, UnicodeBuffer};
use std::ops::Range;
use unicode_bidi::BidiInfo;
use unicode_linebreak::linebreaks;
use unicode_script::{Script, UnicodeScript};

/// One glyph to draw. Positions are in bitmap pixels; `y` is the baseline.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Glyph {
    pub slot: FontSlot,
    pub id: u16,
    pub x: f32,
    pub y: f32,
    /// Byte offset in `TextContent::text` of the character this glyph came from (its cluster).
    pub cluster: usize,
}

/// One line as drawn.
#[derive(Clone, Debug, PartialEq)]
pub struct Line {
    /// Bytes of `TextContent::text` on this line (trailing spaces excluded).
    pub range: Range<usize>,
    /// Drawn width in pixels (letter spacing included).
    pub width: f32,
    /// Left edge of the line inside the text block.
    pub x: f32,
    pub baseline: f32,
}

/// The positioned text. The text block (all lines) starts at `(margin, margin)` inside a `width` x `height` bitmap.
#[derive(Clone, Debug, PartialEq)]
pub struct Layout {
    pub width: u32,
    pub height: u32,
    /// Empty space around the text block for the outline, shadow and box (pixels, every side).
    pub margin: f32,
    /// Font size in pixels.
    pub px: f32,
    pub block_width: f32,
    pub block_height: f32,
    pub lines: Vec<Line>,
    pub glyphs: Vec<Glyph>,
    /// Fonts the text needed that were not loaded (drawn with the typeface instead).
    pub missing: Vec<FontSlot>,
}

/// Parsed faces of the loaded fonts.
pub(crate) struct Faces<'a> {
    faces: Vec<(FontSlot, Face<'a>)>,
}

impl<'a> Faces<'a> {
    pub(crate) fn new(fonts: &'a Fonts) -> Faces<'a> {
        let faces = FontSlot::ALL
            .into_iter()
            .filter_map(|s| Some((s, Face::from_slice(fonts.bytes(s)?, 0)?)))
            .collect();
        Faces { faces }
    }

    pub(crate) fn get(&self, slot: FontSlot) -> Option<&Face<'a>> {
        self.faces.iter().find(|(s, _)| *s == slot).map(|(_, f)| f)
    }

    fn covers(&self, slot: FontSlot, c: char) -> bool {
        self.get(slot).is_some_and(|f| f.glyph_index(c).is_some())
    }
}

/// A run of one paragraph that shapes as a unit: one font, one direction.
struct Run {
    range: Range<usize>,
    slot: FontSlot,
    rtl: bool,
}

/// Picks a font per character: its script's font when the script has one (Hebrew, Arabic, Han, kana), else the typeface; spaces,
/// punctuation and combining marks stay in the font of the character before them when it has them, so runs do not break needlessly.
fn font_per_char(
    faces: &Faces,
    primary: FontSlot,
    text: &str,
    missing: &mut Vec<FontSlot>,
) -> Vec<FontSlot> {
    let mut out = Vec::with_capacity(text.len());
    let mut prev = primary;
    for c in text.chars() {
        let slot = match c.script() {
            Script::Common | Script::Inherited
                if faces.covers(prev, c) || c.script() == Script::Inherited =>
            {
                prev
            }
            _ => match crate::FontSlot::for_script(c) {
                Some(s) if faces.get(s).is_some() => s,
                Some(s) => {
                    if !missing.contains(&s) {
                        missing.push(s);
                    }
                    primary
                }
                None if faces.covers(primary, c) => primary,
                // A Latin letter the display face lacks, a symbol only Sans has...: the first loaded font that has it.
                None => [
                    FontSlot::Sans,
                    FontSlot::Hebrew,
                    FontSlot::Arabic,
                    FontSlot::Cjk,
                ]
                .into_iter()
                .find(|s| faces.covers(*s, c))
                .unwrap_or(primary),
            },
        };
        prev = slot;
        out.extend(std::iter::repeat_n(slot, c.len_utf8()));
    }
    out
}

/// Splits `range` of a paragraph into runs of one font and one bidi level (logical order).
fn runs(range: Range<usize>, levels: &[unicode_bidi::Level], fonts: &[FontSlot]) -> Vec<Run> {
    let mut out: Vec<Run> = Vec::new();
    for i in range {
        let (slot, rtl) = (fonts[i], levels[i].is_rtl());
        match out.last_mut() {
            Some(r) if r.slot == slot && r.rtl == rtl && r.range.end == i => r.range.end = i + 1,
            _ => out.push(Run {
                range: i..i + 1,
                slot,
                rtl,
            }),
        }
    }
    out
}

/// Glyphs of one run, in visual order (left to right), with advances in pixels and clusters as paragraph byte offsets.
struct Shaped {
    id: u16,
    cluster: usize,
    advance: f32,
    dx: f32,
    dy: f32,
}

fn shape(face: &Face, text: &str, run: &Run, scale: f32) -> Vec<Shaped> {
    let mut buf = UnicodeBuffer::new();
    buf.push_str(&text[run.range.clone()]);
    buf.guess_segment_properties();
    buf.set_direction(if run.rtl {
        Direction::RightToLeft
    } else {
        Direction::LeftToRight
    });
    let out = rustybuzz::shape(face, &[], buf);
    out.glyph_infos()
        .iter()
        .zip(out.glyph_positions())
        .map(|(i, p)| Shaped {
            id: u16::try_from(i.glyph_id).unwrap_or(0),
            cluster: run.range.start + i.cluster as usize,
            advance: p.x_advance as f32 * scale,
            dx: p.x_offset as f32 * scale,
            dy: p.y_offset as f32 * scale,
        })
        .collect()
}

/// Cursive scripts get no letter spacing (it would tear joined letters apart).
fn spaced(slot: FontSlot) -> bool {
    slot != FontSlot::Arabic
}

/// Lays `content` out for a canvas of `canvas_w` x `canvas_h` pixels, drawn at `scale` bitmap pixels per canvas pixel.
pub fn layout(
    fonts: &Fonts,
    content: &TextContent,
    canvas_w: f32,
    canvas_h: f32,
    scale: f32,
) -> Layout {
    let faces = Faces::new(fonts);
    let primary = FontSlot::primary(content.font);
    let px = (content.size as f32 * canvas_h * scale).max(1.0);
    let max_width = content.wrap as f32 * canvas_w * scale;
    let spacing = content.letter_spacing as f32 * px;
    let line_h = content.line_spacing as f32 * px;
    let text = content.text.as_str();
    let mut missing = Vec::new();
    let fonts_of = font_per_char(&faces, primary, text, &mut missing);
    // Vertical metrics: the tallest ascent and deepest descent of the typeface and every font the text uses, so lines keep one rhythm
    // and no letter (a Hebrew point, an Arabic dot) reaches past the block.
    let (ascent, descent) = std::iter::once(primary)
        .chain(fonts_of.iter().copied())
        .fold(Vec::new(), |mut v, s| {
            if !v.contains(&s) {
                v.push(s);
            }
            v
        })
        .into_iter()
        .filter_map(|s| faces.get(s))
        .map(|f| {
            let k = px / f.units_per_em().max(1) as f32;
            (f32::from(f.ascender()) * k, -f32::from(f.descender()) * k)
        })
        .reduce(|a, b| (a.0.max(b.0), a.1.max(b.1)))
        .unwrap_or((px * 0.8, px * 0.2));
    let mut lines = Vec::new();
    let mut glyphs = Vec::new();
    // Glyphs of each line (parallel to `lines`).
    let mut spans: Vec<Range<usize>> = Vec::new();
    let mut para_start = 0;
    for para in text.split('\n') {
        let base = para_start;
        para_start += para.len() + 1;
        let para_fonts = &fonts_of[base..base + para.len()];
        let n = lines.len() as f32;
        let baseline = ascent + n * line_h;
        if para.trim().is_empty() {
            lines.push(Line {
                range: base..base,
                width: 0.0,
                x: 0.0,
                baseline,
            });
            spans.push(glyphs.len()..glyphs.len());
            continue;
        }
        let bidi = BidiInfo::new(para, None);
        let Some(info) = bidi.paragraphs.first() else {
            continue;
        };
        // Advance of every cluster (indexed by its first byte), from shaping each logical run once.
        let mut adv = vec![0.0f32; para.len() + 1];
        let mut starts = vec![false; para.len() + 1];
        for run in runs(0..para.len(), &bidi.levels, para_fonts) {
            let Some(face) = faces.get(run.slot) else {
                continue;
            };
            let k = px / face.units_per_em().max(1) as f32;
            for g in shape(face, para, &run, k) {
                if !starts[g.cluster] && spaced(run.slot) {
                    adv[g.cluster] += spacing;
                }
                starts[g.cluster] = true;
                adv[g.cluster] += g.advance;
            }
        }
        let mut prefix = vec![0.0f32; para.len() + 1];
        for i in 0..para.len() {
            prefix[i + 1] = prefix[i] + adv[i];
        }
        let trimmed_end = |a: usize, b: usize| a + para[a..b].trim_end().len();
        let width = |a: usize, b: usize| prefix[trimmed_end(a, b)] - prefix[a];
        // Greedy wrap at UAX #14 opportunities; a word wider than the box is cut between clusters.
        let mut breaks = Vec::new();
        let mut start = 0;
        let mut last_ok: Option<usize> = None;
        for (pos, _) in linebreaks(para) {
            loop {
                if width(start, pos) <= max_width {
                    last_ok = Some(pos);
                    break;
                }
                if let Some(b) = last_ok.filter(|b| *b > start) {
                    breaks.push(b);
                    start = b;
                    last_ok = None;
                    continue;
                }
                // Nothing fits: cut the run at the last cluster that fits (at least one cluster per line).
                let mut cut = start;
                for i in start + 1..pos {
                    if starts[i] {
                        if prefix[i] - prefix[start] > max_width && cut > start {
                            break;
                        }
                        cut = i;
                    }
                }
                if cut <= start || cut >= pos {
                    last_ok = Some(pos);
                    break;
                }
                breaks.push(cut);
                start = cut;
            }
        }
        breaks.push(para.len());
        let mut a = 0;
        for b in breaks {
            if b <= a && b != para.len() {
                continue;
            }
            let end = trimmed_end(a, b);
            let baseline = ascent + lines.len() as f32 * line_h;
            let mut x = 0.0f32;
            let first = glyphs.len();
            if end > a {
                let (levels, vruns) = bidi.visual_runs(info, a..end);
                for vr in vruns {
                    let rtl = levels[vr.start].is_rtl();
                    let mut parts = runs(vr.clone(), &bidi.levels, para_fonts);
                    if rtl {
                        parts.reverse();
                    }
                    for run in parts {
                        let Some(face) = faces.get(run.slot) else {
                            continue;
                        };
                        let k = px / face.units_per_em().max(1) as f32;
                        let shaped = shape(face, para, &run, k);
                        for (i, g) in shaped.iter().enumerate() {
                            glyphs.push(Glyph {
                                slot: run.slot,
                                id: g.id,
                                x: x + g.dx,
                                y: baseline - g.dy,
                                cluster: base + g.cluster,
                            });
                            x += g.advance;
                            let next = shaped.get(i + 1).map(|n| n.cluster);
                            if spaced(run.slot) && next != Some(g.cluster) {
                                x += spacing;
                            }
                        }
                    }
                }
            }
            lines.push(Line {
                range: base + a..base + end,
                width: x,
                x: 0.0,
                baseline,
            });
            spans.push(first..glyphs.len());
            a = b;
        }
    }
    let block_width = lines.iter().map(|l| l.width).fold(0.0, f32::max);
    let block_height = if lines.is_empty() {
        0.0
    } else {
        ascent + descent + (lines.len() - 1) as f32 * line_h
    };
    // Room for the outline, the shadow and the box on every side, so the bitmap's centre is the text block's centre.
    let stroke = content.stroke.map_or(0.0, |s| s.width as f32 * px);
    let shadow = content.shadow.map_or(0.0, |s| {
        (s.offset_x.abs().max(s.offset_y.abs()) as f32 + 3.0 * s.blur as f32) * px
    });
    let boxed = content.background.map_or(0.0, |b| b.padding as f32 * px);
    let margin = (stroke + shadow).max(boxed).ceil() + 2.0;
    // Alignment inside the block, then shift every glyph into the bitmap.
    for (line, span) in lines.iter_mut().zip(&spans) {
        line.x = match content.align {
            TextAlign::Left => 0.0,
            TextAlign::Center => (block_width - line.width) / 2.0,
            TextAlign::Right => block_width - line.width,
        };
        for g in &mut glyphs[span.clone()] {
            g.x += line.x + margin;
            g.y += margin;
        }
    }
    let empty = glyphs.is_empty() && content.background.is_none();
    let (width, height) = if empty {
        (0, 0)
    } else {
        (
            (block_width + 2.0 * margin).ceil() as u32,
            (block_height + 2.0 * margin).ceil() as u32,
        )
    };
    Layout {
        width,
        height,
        margin,
        px,
        block_width,
        block_height,
        lines,
        glyphs,
        missing,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_fonts;
    use app_model::TextFont;

    fn lay(text: &str, f: impl FnOnce(&mut TextContent)) -> Layout {
        let mut t = TextContent::new(text);
        f(&mut t);
        layout(&test_fonts::all(), &t, 1920.0, 1080.0, 1.0)
    }

    /// Text of each glyph's cluster, in visual (drawing) order.
    fn visual(l: &Layout, text: &str) -> String {
        let mut seen = Vec::new();
        for g in &l.glyphs {
            if !seen.contains(&g.cluster) {
                seen.push(g.cluster);
            }
        }
        seen.iter()
            .map(|&c| text[c..].chars().next().unwrap())
            .collect()
    }

    #[test]
    fn latin_shapes_left_to_right_with_kerning_and_one_line() {
        let l = lay("Hello", |_| {});
        assert_eq!(l.lines.len(), 1);
        assert_eq!(visual(&l, "Hello"), "Hello");
        assert!(l.glyphs.windows(2).all(|w| w[0].x < w[1].x));
        assert!(l
            .glyphs
            .iter()
            .all(|g| g.id != 0 && g.slot == FontSlot::Sans));
        assert!(l.missing.is_empty());
        // 8% of 1080 px.
        assert!((l.px - 86.4).abs() < 1e-3);
    }

    #[test]
    fn hebrew_runs_right_to_left_inside_a_latin_line() {
        let text = "Hello שלום";
        let l = lay(text, |_| {});
        // Visual order: the Latin word, then the Hebrew word reversed (its first letter drawn rightmost).
        assert_eq!(visual(&l, text), "Hello םולש");
        let shin = text.find('ש').unwrap();
        let g = l.glyphs.iter().find(|g| g.cluster == shin).unwrap();
        assert_eq!(g.slot, FontSlot::Hebrew);
        assert!(l.glyphs.iter().all(|o| o.x <= g.x));
    }

    #[test]
    fn a_hebrew_paragraph_puts_its_latin_word_on_the_left() {
        let text = "שלום abc";
        let l = lay(text, |_| {});
        assert_eq!(visual(&l, text), "abc םולש");
    }

    #[test]
    fn arabic_letters_join_and_are_not_letter_spaced() {
        let one = lay("ب", |_| {});
        let two = lay("بب", |_| {});
        assert!(two
            .glyphs
            .iter()
            .all(|g| g.slot == FontSlot::Arabic && g.id != 0));
        // Joined (initial + final) forms are other glyphs than the isolated letter twice.
        let ids = |l: &Layout| l.glyphs.iter().map(|g| g.id).collect::<Vec<_>>();
        assert_ne!(ids(&two), [ids(&one), ids(&one)].concat());
        let spaced = lay("بب", |t| t.letter_spacing = 0.5);
        assert_eq!(spaced.lines[0].width, two.lines[0].width);
        let latin = lay("ab", |_| {}).lines[0].width;
        let latin_spaced = lay("ab", |t| t.letter_spacing = 0.5).lines[0].width;
        assert!((latin_spaced - latin - 2.0 * 0.5 * 86.4).abs() < 0.5);
    }

    #[test]
    fn a_combining_mark_stays_on_its_letter() {
        let decomposed = lay("e\u{301}", |_| {});
        let precomposed = lay("é", |_| {});
        assert!((decomposed.lines[0].width - precomposed.lines[0].width).abs() < 0.5);
        // One cluster: the accent does not move the pen on.
        assert!(decomposed.glyphs.iter().all(|g| g.cluster == 0));
        // A Hebrew point stays with its letter in the Hebrew font.
        let l = lay("שָׁלוֹם", |_| {});
        assert!(l
            .glyphs
            .iter()
            .all(|g| g.slot == FontSlot::Hebrew && g.id != 0));
    }

    #[test]
    fn chinese_and_japanese_use_the_cjk_font_and_wrap_without_spaces() {
        let text = "你好世界".repeat(8);
        let l = lay(&text, |t| t.wrap = 0.3);
        assert!(l
            .glyphs
            .iter()
            .all(|g| g.slot == FontSlot::Cjk && g.id != 0));
        assert!(l.lines.len() > 1, "{} lines", l.lines.len());
        let max = 0.3 * 1920.0;
        assert!(l.lines.iter().all(|line| line.width <= max + 0.5));
        let kana = lay("ひらがなカタカナ", |_| {});
        assert!(kana
            .glyphs
            .iter()
            .all(|g| g.slot == FontSlot::Cjk && g.id != 0));
    }

    #[test]
    fn words_wrap_to_the_box_and_newlines_start_lines() {
        let text = "the quick brown fox jumps over the lazy dog";
        let l = lay(text, |t| t.wrap = 0.25);
        let max = 0.25 * 1920.0;
        assert!(l.lines.len() >= 3);
        assert!(l.lines.iter().all(|line| line.width <= max + 0.5));
        // Lines break between words: no line starts or ends inside one.
        for line in &l.lines {
            let s = &text[line.range.clone()];
            assert!(!s.starts_with(' ') && !s.ends_with(' '), "{s:?}");
        }
        let joined: Vec<&str> = l.lines.iter().map(|x| &text[x.range.clone()]).collect();
        assert_eq!(joined.join(" "), text);
        let two = lay("one\ntwo", |_| {});
        assert_eq!(two.lines.len(), 2);
        assert!((two.lines[1].baseline - two.lines[0].baseline - 1.2 * 86.4).abs() < 1e-3);
        // An empty line still takes its place.
        assert_eq!(lay("a\n\nb", |_| {}).lines.len(), 3);
    }

    #[test]
    fn a_word_longer_than_the_box_is_cut_between_letters() {
        let l = lay("Supercalifragilisticexpialidocious", |t| t.wrap = 0.1);
        assert!(l.lines.len() > 2);
        assert!(l.lines.iter().all(|x| x.width <= 0.1 * 1920.0 + 0.5));
    }

    #[test]
    fn alignment_moves_short_lines_inside_the_block() {
        for (align, want) in [
            (TextAlign::Left, 0.0),
            (TextAlign::Right, 1.0),
            (TextAlign::Center, 0.5),
        ] {
            let l = lay("a long first line\nab", |t| t.align = align);
            let gap = l.block_width - l.lines[1].width;
            assert!((l.lines[1].x - gap * want).abs() < 1e-3, "{align:?}");
            assert_eq!(l.lines[0].x, 0.0);
        }
    }

    #[test]
    fn missing_script_fonts_are_reported_and_the_typeface_draws() {
        let mut fonts = Fonts::new();
        let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/../../apps/web/public/fonts");
        fonts
            .insert(
                FontSlot::Sans,
                std::fs::read(format!("{dir}/Inter-Bold.ttf")).unwrap(),
            )
            .unwrap();
        let l = layout(&fonts, &TextContent::new("Hi 你好"), 1920.0, 1080.0, 1.0);
        assert_eq!(l.missing, vec![FontSlot::Cjk]);
        assert!(l.glyphs.iter().all(|g| g.slot == FontSlot::Sans));
    }

    #[test]
    fn empty_text_has_no_bitmap_and_scale_multiplies_the_size() {
        let l = lay("", |_| {});
        assert_eq!((l.width, l.height), (0, 0));
        let a = lay("Hi", |t| t.font = TextFont::Display);
        let mut t = TextContent::new("Hi");
        t.font = TextFont::Display;
        let b = layout(&test_fonts::all(), &t, 1920.0, 1080.0, 0.5);
        assert!((b.px * 2.0 - a.px).abs() < 1e-3);
        assert!(b.width < a.width);
    }
}
