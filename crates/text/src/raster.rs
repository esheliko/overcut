//! Raster: glyph outlines -> coverage (ab_glyph_rasterizer) -> outline (distance transform), shadow (box blur), box -> RGBA.

use crate::layout::{layout, Faces, Glyph, Layout};
use crate::motion::{self, Highlight, Look, TextFrame};
use crate::{FontSlot, Fonts};
use ab_glyph_rasterizer::{point, Point, Rasterizer};
use app_model::TextContent;
use rustybuzz::ttf_parser::colr::{ClipBox, CompositeMode, Paint, Painter};
use rustybuzz::ttf_parser::{GlyphId, OutlineBuilder, RgbaColor, Transform};

/// A drawn text clip: sRGB, straight alpha, tight rows. `width` or `height` 0 = nothing to draw.
#[derive(Clone, Debug, PartialEq)]
pub struct Bitmap {
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
    pub layout: Layout,
}

/// Where a glyph's outline goes: font units -> bitmap pixels, then (per-unit motion) moved down by `dy` and scaled by `s` about `c`.
struct Place {
    k: f32,
    ox: f32,
    oy: f32,
    moved: Option<(f32, [f32; 2], f32)>,
    /// Top-left of the raster the pen draws into, in bitmap pixels (a colour layer draws into the box around its shape only).
    off: [f32; 2],
}

impl Place {
    /// A point already scaled to bitmap pixels, moved by the per-unit look.
    fn to(&self, px: f32, py: f32) -> [f32; 2] {
        match self.moved {
            None => [px, py],
            Some((dy, c, s)) => [c[0] + (px - c[0]) * s, c[1] + (py + dy - c[1]) * s],
        }
    }
}

struct Pen<'r> {
    r: &'r mut Rasterizer,
    at: Place,
    start: Point,
    last: Point,
}

impl Pen<'_> {
    fn p(&self, x: f32, y: f32) -> Point {
        let (px, py) = (self.at.ox + x * self.at.k, self.at.oy - y * self.at.k);
        let [px, py] = self.at.to(px, py);
        point(px - self.at.off[0], py - self.at.off[1])
    }
}

impl OutlineBuilder for Pen<'_> {
    fn move_to(&mut self, x: f32, y: f32) {
        self.start = self.p(x, y);
        self.last = self.start;
    }
    fn line_to(&mut self, x: f32, y: f32) {
        let p = self.p(x, y);
        self.r.draw_line(self.last, p);
        self.last = p;
    }
    fn quad_to(&mut self, x1: f32, y1: f32, x: f32, y: f32) {
        let (c, p) = (self.p(x1, y1), self.p(x, y));
        self.r.draw_quad(self.last, c, p);
        self.last = p;
    }
    fn curve_to(&mut self, x1: f32, y1: f32, x2: f32, y2: f32, x: f32, y: f32) {
        let (a, b, p) = (self.p(x1, y1), self.p(x2, y2), self.p(x, y));
        self.r.draw_cubic(self.last, a, b, p);
        self.last = p;
    }
    fn close(&mut self) {
        if self.last != self.start {
            self.r.draw_line(self.last, self.start);
        }
        self.last = self.start;
    }
}

/// Coverage `0..=1` of the given glyphs (each with its per-unit move, if any), `w * h`.
fn fill_mask<'g>(
    faces: &Faces,
    l: &Layout,
    w: usize,
    h: usize,
    glyphs: impl Iterator<Item = (&'g Glyph, Option<(f32, [f32; 2], f32)>)>,
) -> Vec<f32> {
    let mut r = Rasterizer::new(w, h);
    for (g, moved) in glyphs {
        let Some(face) = faces.get(g.slot) else {
            continue;
        };
        let k = l.px / face.units_per_em().max(1) as f32;
        let mut pen = Pen {
            r: &mut r,
            at: Place {
                k,
                ox: g.x,
                oy: g.y,
                moved,
                off: [0.0, 0.0],
            },
            start: point(0.0, 0.0),
            last: point(0.0, 0.0),
        };
        face.outline_glyph(GlyphId(g.id), &mut pen);
    }
    let mut out = vec![0.0f32; w * h];
    r.for_each_pixel(|i, a| out[i] = a.clamp(0.0, 1.0));
    out
}

/// A glyph the font draws in its own colours (COLR v0: layers of outlines, each in a palette colour), e.g. an emoji.
fn is_colour(faces: &Faces, g: &Glyph) -> bool {
    g.slot == FontSlot::Emoji
        && faces
            .get(g.slot)
            .is_some_and(|f| f.is_color_glyph(GlyphId(g.id)))
}

/// Paints COLR layers into a premultiplied sRGB `w * h` raster, each layer rasterized only inside its own box.
struct ColourPainter<'p, 'a> {
    face: &'p rustybuzz::Face<'a>,
    at: Place,
    w: usize,
    h: usize,
    glyph: GlyphId,
    out: &'p mut [[f32; 4]],
}

impl<'a> Painter<'a> for ColourPainter<'_, 'a> {
    fn outline_glyph(&mut self, glyph: GlyphId) {
        self.glyph = glyph;
    }
    fn paint(&mut self, paint: Paint<'a>) {
        // COLR v0 (Twemoji) is solid colours only; v1 gradients are not drawn.
        let Paint::Solid(c) = paint else {
            return;
        };
        let Some(b) = self.face.glyph_bounding_box(self.glyph) else {
            return;
        };
        let k = self.at.k;
        let corners = [
            (b.x_min, b.y_min),
            (b.x_max, b.y_max),
            (b.x_min, b.y_max),
            (b.x_max, b.y_min),
        ]
        .map(|(x, y)| {
            self.at
                .to(self.at.ox + f32::from(x) * k, self.at.oy - f32::from(y) * k)
        });
        let x0 = corners
            .iter()
            .map(|p| p[0])
            .fold(f32::MAX, f32::min)
            .floor()
            .max(0.0);
        let y0 = corners
            .iter()
            .map(|p| p[1])
            .fold(f32::MAX, f32::min)
            .floor()
            .max(0.0);
        let x1 = corners
            .iter()
            .map(|p| p[0])
            .fold(f32::MIN, f32::max)
            .ceil()
            .min(self.w as f32);
        let y1 = corners
            .iter()
            .map(|p| p[1])
            .fold(f32::MIN, f32::max)
            .ceil()
            .min(self.h as f32);
        if x1 <= x0 || y1 <= y0 {
            return;
        }
        let (bw, bh) = ((x1 - x0) as usize, (y1 - y0) as usize);
        let mut r = Rasterizer::new(bw, bh);
        let mut pen = Pen {
            r: &mut r,
            at: Place {
                off: [x0, y0],
                ..self.at
            },
            start: point(0.0, 0.0),
            last: point(0.0, 0.0),
        };
        self.face.outline_glyph(self.glyph, &mut pen);
        let ca = f32::from(c.alpha) / 255.0;
        let rgb = [lin(c.red), lin(c.green), lin(c.blue)];
        let (ox, oy, w) = (x0 as usize, y0 as usize, self.w);
        let out = &mut *self.out;
        r.for_each_pixel_2d(|x, y, a| {
            let a = a.clamp(0.0, 1.0) * ca;
            if a <= 0.0 {
                return;
            }
            let p = &mut out[(oy + y as usize) * w + ox + x as usize];
            let keep = 1.0 - a;
            p[0] = rgb[0] * a + p[0] * keep;
            p[1] = rgb[1] * a + p[1] * keep;
            p[2] = rgb[2] * a + p[2] * keep;
            p[3] = a + p[3] * keep;
        });
    }
    fn push_clip(&mut self) {}
    fn push_clip_box(&mut self, _: ClipBox) {}
    fn pop_clip(&mut self) {}
    fn push_layer(&mut self, _: CompositeMode) {}
    fn pop_layer(&mut self) {}
    fn push_transform(&mut self, _: Transform) {}
    fn pop_transform(&mut self) {}
}

/// The colour glyphs among `glyphs`, painted in their own colours (premultiplied sRGB, `w * h`); `None` when there are none.
fn paint_colour<'g>(
    faces: &Faces,
    l: &Layout,
    w: usize,
    h: usize,
    glyphs: impl Iterator<Item = (&'g Glyph, Option<(f32, [f32; 2], f32)>)>,
) -> Option<Vec<[f32; 4]>> {
    let mut out: Option<Vec<[f32; 4]>> = None;
    for (g, moved) in glyphs {
        let Some(face) = faces.get(g.slot) else {
            continue;
        };
        let buf = out.get_or_insert_with(|| vec![[0.0f32; 4]; w * h]);
        let mut p = ColourPainter {
            face,
            at: Place {
                k: l.px / face.units_per_em().max(1) as f32,
                ox: g.x,
                oy: g.y,
                moved,
                off: [0.0, 0.0],
            },
            w,
            h,
            glyph: GlyphId(g.id),
            out: buf,
        };
        face.paint_color_glyph(GlyphId(g.id), 0, RgbaColor::new(0, 0, 0, 255), &mut p);
    }
    out
}

/// The outline of `mask` (coverage within `r` pixels of the letters, the letters included), computed only inside the box around the
/// letters (plus the outline): pixels further out are 0 either way, so the result equals a full-size pass.
fn outline_of(mask: &[f32], w: usize, h: usize, r: f32) -> Vec<f32> {
    let mut out = vec![0.0f32; w * h];
    let (mut x0, mut y0, mut x1, mut y1) = (w, h, 0, 0);
    for y in 0..h {
        for x in 0..w {
            if mask[y * w + x] > 0.0 {
                x0 = x0.min(x);
                y0 = y0.min(y);
                x1 = x1.max(x + 1);
                y1 = y1.max(y + 1);
            }
        }
    }
    if x1 <= x0 || y1 <= y0 {
        return out;
    }
    let pad = r.ceil() as usize + 2;
    let (x0, y0, x1, y1) = (
        x0.saturating_sub(pad),
        y0.saturating_sub(pad),
        (x1 + pad).min(w),
        (y1 + pad).min(h),
    );
    let (cw, ch) = (x1 - x0, y1 - y0);
    let mut sub = vec![0.0f32; cw * ch];
    for y in 0..ch {
        sub[y * cw..(y + 1) * cw].copy_from_slice(&mask[(y0 + y) * w + x0..(y0 + y) * w + x1]);
    }
    let d = distance_sq(&sub, cw, ch);
    for y in 0..ch {
        for x in 0..cw {
            let (i, j) = (y * cw + x, (y0 + y) * w + x0 + x);
            out[j] = (r + 0.5 - d[i].sqrt()).clamp(0.0, 1.0).max(sub[i]);
        }
    }
    out
}

/// Squared distance from every pixel to the nearest pixel with coverage >= 0.5 (Felzenszwalb & Huttenlocher, exact, O(n)).
fn distance_sq(mask: &[f32], w: usize, h: usize) -> Vec<f32> {
    const FAR: f32 = 1e12;
    let mut d: Vec<f32> = mask
        .iter()
        .map(|&a| if a >= 0.5 { 0.0 } else { FAR })
        .collect();
    let n = w.max(h);
    let (mut f, mut out, mut v, mut z) = (
        vec![0.0; n],
        vec![0.0; n],
        vec![0usize; n],
        vec![0.0f32; n + 1],
    );
    let mut pass = |get: &dyn Fn(usize) -> usize, len: usize, d: &mut Vec<f32>| {
        for i in 0..len {
            f[i] = d[get(i)];
        }
        let mut k = 0;
        v[0] = 0;
        z[0] = f32::NEG_INFINITY;
        z[1] = f32::INFINITY;
        for q in 1..len {
            let qf = q as f32;
            let mut s;
            loop {
                let p = v[k] as f32;
                s = ((f[q] + qf * qf) - (f[v[k]] + p * p)) / (2.0 * qf - 2.0 * p);
                if s <= z[k] && k > 0 {
                    k -= 1;
                } else {
                    break;
                }
            }
            if s <= z[k] {
                // k == 0 and the new parabola is lower everywhere.
                v[0] = q;
                z[0] = f32::NEG_INFINITY;
                z[1] = f32::INFINITY;
                continue;
            }
            k += 1;
            v[k] = q;
            z[k] = s;
            z[k + 1] = f32::INFINITY;
        }
        k = 0;
        for (q, o) in out.iter_mut().enumerate().take(len) {
            let qf = q as f32;
            while z[k + 1] < qf {
                k += 1;
            }
            let p = v[k] as f32;
            *o = (qf - p) * (qf - p) + f[v[k]];
        }
        for i in 0..len {
            d[get(i)] = out[i];
        }
    };
    for y in 0..h {
        pass(&|i| y * w + i, w, &mut d);
    }
    for x in 0..w {
        pass(&|i| i * w + x, h, &mut d);
    }
    d
}

/// Three box blurs of radius `r` (about a Gaussian of sigma `r`), in place.
fn blur(a: &mut [f32], w: usize, h: usize, r: usize) {
    if r == 0 {
        return;
    }
    let mut tmp = vec![0.0f32; a.len()];
    let norm = 1.0 / (2 * r + 1) as f32;
    let line = |src: &[f32], dst: &mut [f32], len: usize, idx: &dyn Fn(usize) -> usize| {
        let at = |i: isize| -> f32 {
            if i < 0 || i as usize >= len {
                0.0
            } else {
                src[idx(i as usize)]
            }
        };
        let mut sum: f32 = (-(r as isize)..=r as isize).map(at).sum();
        for i in 0..len {
            dst[idx(i)] = sum * norm;
            sum += at(i as isize + r as isize + 1) - at(i as isize - r as isize);
        }
    };
    for _ in 0..3 {
        for y in 0..h {
            line(a, &mut tmp, w, &|i| y * w + i);
        }
        for x in 0..w {
            line(&tmp, a, h, &|i| i * w + x);
        }
    }
}

fn lin(c: u8) -> f32 {
    f32::from(c) / 255.0
}

/// Draws `content` at rest for a canvas of `canvas_w` x `canvas_h` pixels at `scale` bitmap pixels per canvas pixel. Bottom to top: box,
/// shadow, outline, fill. Colours blend in sRGB space inside the bitmap (the compositor then blends the bitmap in linear light like any picture).
pub fn render(
    fonts: &Fonts,
    content: &TextContent,
    canvas_w: f32,
    canvas_h: f32,
    scale: f32,
) -> Bitmap {
    render_frame(
        fonts,
        content,
        canvas_w,
        canvas_h,
        scale,
        &TextFrame::still(),
    )
}

/// [`render`] at one moment (M3 T1-06, T2-01): the karaoke word in the highlight colour and, for a per-word or per-character animation,
/// every unit with its own opacity, offset and size. Glyphs of one opacity and colour are rasterized together; the outline is one per
/// opacity, so a half-faded letter keeps a half-faded outline. `f.layer` is not drawn here: the compositor applies it to the bitmap.
pub fn render_frame(
    fonts: &Fonts,
    content: &TextContent,
    canvas_w: f32,
    canvas_h: f32,
    scale: f32,
    f: &TextFrame,
) -> Bitmap {
    // A graphic (M3 T3-02): drawn by `shape.rs` into the same kind of bitmap; whole-layer looks still apply in the compositor.
    if let Some(shape) = &content.shape {
        let (width, height, rgba) = crate::shape::render_shape(shape, canvas_h, scale);
        let layout = Layout {
            width,
            height,
            margin: 0.0,
            px: 0.0,
            block_width: width as f32,
            block_height: height as f32,
            lines: Vec::new(),
            glyphs: Vec::new(),
            missing: Vec::new(),
        };
        return Bitmap {
            width,
            height,
            rgba,
            layout,
        };
    }
    let l = layout(fonts, content, canvas_w, canvas_h, scale);
    let (w, h) = (l.width as usize, l.height as usize);
    if w == 0 || h == 0 {
        return Bitmap {
            width: 0,
            height: 0,
            rgba: Vec::new(),
            layout: l,
        };
    }
    let faces = Faces::new(fonts);
    // Per glyph: its unit's look (per-unit motion only) and whether it is the karaoke word.
    let units = f
        .glyphs
        .map(|a| motion::units(&content.text, a.motion.unit()));
    let unit_of = |g: &Glyph| {
        units.as_ref().map_or(0, |(of, _)| {
            of.get(g.cluster).copied().unwrap_or(0) as usize
        })
    };
    // Centre of each unit (pop scales a word about its own middle): the span of its glyphs on their baseline.
    let mut centres: Vec<[f32; 3]> = Vec::new();
    if let Some((_, n)) = &units {
        centres = vec![[f32::MAX, f32::MIN, 0.0]; *n];
        for g in &l.glyphs {
            let c = &mut centres[unit_of(g).min(n - 1)];
            c[0] = c[0].min(g.x);
            c[1] = c[1].max(g.x + 0.5 * l.px);
            c[2] = g.y - 0.35 * l.px;
        }
    }
    let looks: Vec<(Look, bool)> = l
        .glyphs
        .iter()
        .map(|g| {
            let look = match (f.glyphs, &units) {
                (Some(a), Some((_, n))) => motion::look(a, unit_of(g), *n),
                _ => Look::REST,
            };
            let lit = match &f.highlight {
                Highlight::None => false,
                Highlight::All => true,
                Highlight::Word { bytes, .. } => bytes.contains(&g.cluster),
            };
            (look, lit)
        })
        .collect();
    // Opacity in 32 steps: few distinct groups even mid-stagger.
    let level = |a: f32| (a.clamp(0.0, 1.0) * 32.0).round() as u8;
    let mut groups: Vec<(u8, bool)> = Vec::new();
    for (look, lit) in &looks {
        let key = (level(look.alpha), *lit);
        if key.0 > 0 && !groups.contains(&key) {
            groups.push(key);
        }
    }
    groups.sort_unstable();
    let in_group = |a: u8, lit: bool| {
        l.glyphs
            .iter()
            .zip(&looks)
            .filter(move |(_, (look, gl))| level(look.alpha) == a && *gl == lit)
            .map(|(g, (look, _))| {
                let moved = (look.dy != 0.0 || look.scale != 1.0).then(|| {
                    let c = centres[unit_of(g).min(centres.len() - 1)];
                    (look.dy * l.px, [(c[0] + c[1]) / 2.0, c[2]], look.scale)
                });
                (g, moved)
            })
    };
    // Per group: the letters drawn in the text colour, and the emoji drawn in their own colours (outline and shadow take both shapes).
    let colours: Vec<Option<Vec<[f32; 4]>>> = groups
        .iter()
        .map(|&(a, lit)| {
            paint_colour(
                &faces,
                &l,
                w,
                h,
                in_group(a, lit).filter(|(g, _)| is_colour(&faces, g)),
            )
        })
        .collect();
    let letters: Vec<Vec<f32>> = groups
        .iter()
        .map(|&(a, lit)| {
            fill_mask(
                &faces,
                &l,
                w,
                h,
                in_group(a, lit).filter(|(g, _)| !is_colour(&faces, g)),
            )
        })
        .collect();
    let masks: Vec<Vec<f32>> = letters
        .iter()
        .zip(&colours)
        .map(|(m, c)| match c {
            None => m.clone(),
            Some(c) => m.iter().zip(c).map(|(&v, p)| v.max(p[3])).collect(),
        })
        .collect();
    let alpha_of = |a: u8| f32::from(a) / 32.0;
    // Everything the letters cover, each at its opacity (the shadow's shape when there is no outline).
    let mut fill = vec![0.0f32; w * h];
    for ((a, _), m) in groups.iter().zip(&masks) {
        let k = alpha_of(*a);
        for (o, &v) in fill.iter_mut().zip(m) {
            *o = o.max(v * k);
        }
    }
    let outline = match content.stroke {
        Some(s) if s.width > 0.0 => {
            let r = s.width as f32 * l.px;
            let mut o = vec![0.0f32; w * h];
            let mut done: Vec<u8> = Vec::new();
            for &(a, _) in &groups {
                if done.contains(&a) {
                    continue;
                }
                done.push(a);
                // Letters of this opacity, highlighted or not, share one outline.
                let mut m = vec![0.0f32; w * h];
                for ((ga, _), gm) in groups.iter().zip(&masks) {
                    if *ga == a {
                        for (x, &v) in m.iter_mut().zip(gm) {
                            *x = x.max(v);
                        }
                    }
                }
                let k = alpha_of(a);
                for (x, v) in o.iter_mut().zip(outline_of(&m, w, h, r)) {
                    *x = x.max(v * k);
                }
            }
            Some((o, s.colour))
        }
        _ => None,
    };
    // Premultiplied sRGB accumulation.
    let mut acc = vec![[0.0f32; 4]; w * h];
    let over = |acc: &mut [[f32; 4]], i: usize, c: [u8; 3], a: f32| {
        if a <= 0.0 {
            return;
        }
        let p = &mut acc[i];
        let k = 1.0 - a;
        p[0] = lin(c[0]) * a + p[0] * k;
        p[1] = lin(c[1]) * a + p[1] * k;
        p[2] = lin(c[2]) * a + p[2] * k;
        p[3] = a + p[3] * k;
    };
    if let Some(b) = content.background {
        // Under per-unit motion the box is as visible as the most visible letter (no box before the first letter comes).
        let shown = if f.glyphs.is_some() {
            looks.iter().map(|(l, _)| l.alpha).fold(0.0, f32::max)
        } else {
            1.0
        };
        let pad = b.padding as f32 * l.px;
        let (x0, y0) = (l.margin - pad, l.margin - pad);
        let (x1, y1) = (
            l.margin + l.block_width + pad,
            l.margin + l.block_height + pad,
        );
        let a = b.opacity as f32 * shown;
        for y in 0..h {
            let cy = ((y as f32 + 1.0).min(y1) - (y as f32).max(y0)).clamp(0.0, 1.0);
            if cy <= 0.0 {
                continue;
            }
            for x in 0..w {
                let cx = ((x as f32 + 1.0).min(x1) - (x as f32).max(x0)).clamp(0.0, 1.0);
                over(&mut acc, y * w + x, b.colour, a * cx * cy);
            }
        }
    }
    let shape = outline.as_ref().map_or(&fill, |(o, _)| o);
    if let Some(s) = content.shadow {
        let mut m = shape.clone();
        blur(&mut m, w, h, (s.blur as f32 * l.px).round() as usize);
        let dx = (s.offset_x as f32 * l.px).round() as isize;
        let dy = (s.offset_y as f32 * l.px).round() as isize;
        let a = s.opacity as f32;
        for y in 0..h as isize {
            let sy = y - dy;
            if sy < 0 || sy >= h as isize {
                continue;
            }
            for x in 0..w as isize {
                let sx = x - dx;
                if sx < 0 || sx >= w as isize {
                    continue;
                }
                let v = m[sy as usize * w + sx as usize];
                over(&mut acc, y as usize * w + x as usize, s.colour, a * v);
            }
        }
    }
    if let Some((o, c)) = &outline {
        for (i, &a) in o.iter().enumerate() {
            over(&mut acc, i, *c, a);
        }
    }
    for (((a, lit), m), painted) in groups.iter().zip(&letters).zip(&colours) {
        let k = alpha_of(*a);
        let colour = match (lit, content.highlight) {
            (true, Some(c)) => c,
            _ => content.colour,
        };
        for (i, &v) in m.iter().enumerate() {
            over(&mut acc, i, colour, v * k);
        }
        if let Some(painted) = painted {
            for (p, e) in acc.iter_mut().zip(painted) {
                let keep = 1.0 - e[3] * k;
                for c in 0..4 {
                    p[c] = e[c] * k + p[c] * keep;
                }
            }
        }
    }
    let mut rgba = vec![0u8; w * h * 4];
    for (px, p) in rgba.chunks_exact_mut(4).zip(&acc) {
        let a = p[3];
        let a8 = (a * 255.0).round().clamp(0.0, 255.0) as u8;
        if a8 == 0 {
            continue; // fully transparent pixels are all zero
        }
        let q = |v: f32| (v / a * 255.0).round().clamp(0.0, 255.0) as u8;
        px[0] = q(p[0]);
        px[1] = q(p[1]);
        px[2] = q(p[2]);
        px[3] = a8;
    }
    Bitmap {
        width: l.width,
        height: l.height,
        rgba,
        layout: l,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_fonts;
    use app_model::{TextBox, TextShadow, TextStroke};

    fn draw(text: &str, f: impl FnOnce(&mut TextContent)) -> Bitmap {
        let mut t = TextContent::new(text);
        f(&mut t);
        render(&test_fonts::all(), &t, 1920.0, 1080.0, 1.0)
    }

    fn alpha_sum(b: &Bitmap) -> u64 {
        b.rgba.chunks_exact(4).map(|p| u64::from(p[3])).sum()
    }

    #[test]
    fn text_draws_in_its_colour_and_the_margin_stays_clear() {
        let b = draw("Hello שלום", |t| t.colour = [255, 0, 0]);
        assert_eq!(b.rgba.len(), (b.width * b.height * 4) as usize);
        let solid: Vec<&[u8]> = b.rgba.chunks_exact(4).filter(|p| p[3] == 255).collect();
        assert!(solid.len() > 1000);
        assert!(solid.iter().all(|p| p[0] == 255 && p[1] == 0 && p[2] == 0));
        // The first and last rows are margin: nothing drawn there without outline, shadow or box.
        let row = (b.width * 4) as usize;
        assert!(b.rgba[..row].iter().all(|&v| v == 0));
        assert!(b.rgba[b.rgba.len() - row..].iter().all(|&v| v == 0));
    }

    #[test]
    fn an_outline_grows_the_letters_and_takes_its_colour() {
        let plain = draw("O", |_| {});
        let stroked = draw("O", |t| {
            t.stroke = Some(TextStroke {
                colour: [0, 0, 255],
                width: 0.1,
            })
        });
        assert!(alpha_sum(&stroked) > alpha_sum(&plain) * 3 / 2);
        assert!(stroked.rgba.chunks_exact(4).any(|p| p == [0, 0, 255, 255]));
        assert!(stroked
            .rgba
            .chunks_exact(4)
            .any(|p| p == [255, 255, 255, 255]));
    }

    #[test]
    fn a_box_fills_the_padding_and_a_shadow_falls_below_right() {
        let boxed = draw("Hi", |t| {
            t.background = Some(TextBox {
                colour: [0, 0, 0],
                opacity: 0.5,
                padding: 0.25,
            })
        });
        fn px(b: &Bitmap, x: u32, y: u32) -> &[u8] {
            &b.rgba[((y * b.width + x) * 4) as usize..][..4]
        }
        let m = boxed.layout.margin as u32;
        // Inside the padding, outside the letters: the half-transparent box.
        assert_eq!(px(&boxed, m - 2, m - 2), [0, 0, 0, 128]);
        // The bitmap's corner is outside the box.
        assert_eq!(px(&boxed, 0, 0)[3], 0);
        let shadowed = draw("I", |t| {
            t.shadow = Some(TextShadow {
                colour: [0, 0, 0],
                opacity: 1.0,
                offset_x: 0.2,
                offset_y: 0.2,
                blur: 0.0,
            })
        });
        let dark = shadowed
            .rgba
            .chunks_exact(4)
            .filter(|p| p[3] == 255 && p[0] == 0)
            .count();
        assert!(dark > 100, "{dark} shadow pixels");
    }

    #[test]
    fn emoji_draw_in_their_own_colours_with_the_outline_around_them() {
        // White text: a birthday cake must still show its own colours (not a white silhouette, not a box).
        let b = draw("🎂", |t| {
            t.colour = [255, 255, 255];
            t.size = 0.2;
        });
        assert!(b.width > 0);
        let mut colourful = 0;
        let mut white = 0;
        for p in b.rgba.chunks_exact(4).filter(|p| p[3] == 255) {
            let (mx, mn) = (p[0].max(p[1]).max(p[2]), p[0].min(p[1]).min(p[2]));
            if mx - mn > 60 {
                colourful += 1;
            }
            if mn > 245 {
                white += 1;
            }
        }
        assert!(colourful > 500, "the cake's colours: {colourful} px");
        assert!(
            white < colourful,
            "not drawn in the text colour: {white} white px"
        );
        // An outline goes around the emoji's shape too.
        let plain = alpha_sum(&b);
        let outlined = alpha_sum(&draw("🎂", |t| {
            t.size = 0.2;
            t.stroke = Some(TextStroke {
                colour: [0, 0, 0],
                width: 0.08,
            });
        }));
        assert!(outlined > plain + plain / 10, "{outlined} vs {plain}");
        assert_eq!(
            b,
            draw("🎂", |t| {
                t.colour = [255, 255, 255];
                t.size = 0.2;
            })
        );
    }

    #[test]
    fn drawing_is_deterministic() {
        let a = draw("Hello שלום مرحبا 你好", |t| {
            t.stroke = Some(TextStroke {
                colour: [0, 0, 0],
                width: 0.05,
            })
        });
        let b = draw("Hello שלום مرحبا 你好", |t| {
            t.stroke = Some(TextStroke {
                colour: [0, 0, 0],
                width: 0.05,
            })
        });
        assert_eq!(a, b);
    }

    #[test]
    fn distance_transform_is_exact_on_a_point() {
        let (w, h) = (7, 5);
        let mut m = vec![0.0; w * h];
        m[2 * w + 3] = 1.0;
        let d = distance_sq(&m, w, h);
        for y in 0..h {
            for x in 0..w {
                let want = (x as f32 - 3.0).powi(2) + (y as f32 - 2.0).powi(2);
                assert_eq!(d[y * w + x], want, "{x},{y}");
            }
        }
    }

    #[test]
    fn empty_text_draws_nothing() {
        let b = draw("", |_| {});
        assert_eq!((b.width, b.height, b.rgba.len()), (0, 0, 0));
    }

    fn at(t: &TextContent, tick: i64, len: i64) -> Bitmap {
        crate::render_frame(
            &test_fonts::all(),
            t,
            1920.0,
            1080.0,
            1.0,
            &crate::frame(t, tick, len),
        )
    }

    /// Mean colour of the fully covered pixels of the glyphs of `bytes`.
    fn colour_of(b: &Bitmap, bytes: std::ops::Range<usize>) -> [u8; 3] {
        let g = b
            .layout
            .glyphs
            .iter()
            .filter(|g| bytes.contains(&g.cluster))
            .collect::<Vec<_>>();
        let (x0, x1) = (
            g.iter().map(|g| g.x).fold(f32::MAX, f32::min) as u32,
            g.iter().map(|g| g.x).fold(0.0, f32::max) as u32 + 10,
        );
        let y = g[0].y as u32 - (0.3 * b.layout.px) as u32;
        let mut best = [0u8; 3];
        for x in x0..x1 {
            let i = ((y * b.width + x) * 4) as usize;
            if b.rgba[i + 3] == 255 {
                best = [b.rgba[i], b.rgba[i + 1], b.rgba[i + 2]];
                break;
            }
        }
        best
    }

    #[test]
    fn karaoke_draws_the_spoken_word_in_the_highlight_colour() {
        use app_model::{Time, WordTime};
        let s = 705_600_000;
        let mut t = TextContent::new("Hello world");
        t.highlight = Some([255, 212, 0]);
        t.words = Some(vec![
            WordTime {
                text: "Hello".into(),
                start: Time::from_ticks(0),
                end: Time::from_ticks(s / 2),
            },
            WordTime {
                text: " world".into(),
                start: Time::from_ticks(s / 2),
                end: Time::from_ticks(s),
            },
        ]);
        let early = at(&t, 0, s);
        let late = at(&t, s / 2, s);
        assert_eq!(colour_of(&early, 0..5), [255, 212, 0]);
        assert_eq!(colour_of(&early, 6..11), [255, 255, 255]);
        assert_eq!(colour_of(&late, 0..5), [255, 255, 255]);
        assert_eq!(colour_of(&late, 6..11), [255, 212, 0]);
        // Same size and place as the still title: only the colours change.
        assert_eq!((early.width, early.height), (late.width, late.height));
        // Edited words: the whole cue is highlighted.
        t.text = "Hello there".into();
        let all = at(&t, 0, s);
        assert_eq!(colour_of(&all, 6..11), [255, 212, 0]);
    }

    #[test]
    fn a_typewriter_frame_draws_only_the_letters_typed_so_far() {
        use app_model::{Motion, MotionPreset, MotionUnit, TextMotion, Time};
        let s = 705_600_000;
        let mut t = TextContent::new("ABCD");
        t.stroke = Some(TextStroke {
            colour: [0, 0, 0],
            width: 0.1,
        });
        t.motion = Some(TextMotion {
            enter: Some(Motion {
                preset: MotionPreset::Typewriter,
                by: MotionUnit::Whole,
                duration: Time::from_ticks(s),
            }),
            ..TextMotion::default()
        });
        let full = at(&t, s, 2 * s);
        let half = at(&t, s / 2, 2 * s);
        assert_eq!((full.width, full.height), (half.width, half.height));
        let sum = |b: &Bitmap, x0: f32, x1: f32| -> u64 {
            let mut n = 0u64;
            for y in 0..b.height {
                for x in x0 as u32..x1 as u32 {
                    n += u64::from(b.rgba[((y * b.width + x) * 4 + 3) as usize]);
                }
            }
            n
        };
        let gx = |b: &Bitmap, i: usize| b.layout.glyphs[i].x;
        // "AB" drawn the same as at rest; "CD" (and its outline) not drawn yet.
        let mid = gx(&full, 2) + 0.05 * full.layout.px;
        assert_eq!(sum(&half, 0.0, gx(&half, 1)), sum(&full, 0.0, gx(&full, 1)));
        assert_eq!(sum(&half, mid + 0.2 * full.layout.px, full.width as f32), 0);
        assert!(sum(&full, mid + 0.2 * full.layout.px, full.width as f32) > 0);
    }

    #[test]
    fn a_mid_animation_word_fade_is_partly_transparent_and_deterministic() {
        use app_model::{Motion, MotionPreset, MotionUnit, TextMotion, Time};
        let s = 705_600_000;
        let mut t = TextContent::new("one two three");
        t.motion = Some(TextMotion {
            enter: Some(Motion {
                preset: MotionPreset::Fade,
                by: MotionUnit::Word,
                duration: Time::from_ticks(s),
            }),
            ..TextMotion::default()
        });
        let a = at(&t, s / 6, 2 * s);
        assert_eq!(a, at(&t, s / 6, 2 * s));
        let max_a = a.rgba.chunks_exact(4).map(|p| p[3]).max().unwrap();
        let rest = at(&t, s, 2 * s);
        assert_eq!(rest.rgba.chunks_exact(4).map(|p| p[3]).max().unwrap(), 255);
        assert!(max_a > 0 && max_a < 255, "{max_a}");
    }
}
