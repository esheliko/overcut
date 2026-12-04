//! Raster: glyph outlines -> coverage (ab_glyph_rasterizer) -> outline (distance transform), shadow (box blur), box -> RGBA.

use crate::layout::{layout, Faces, Layout};
use crate::Fonts;
use ab_glyph_rasterizer::{point, Point, Rasterizer};
use app_model::TextContent;
use rustybuzz::ttf_parser::{GlyphId, OutlineBuilder};

/// A drawn text clip: sRGB, straight alpha, tight rows. `width` or `height` 0 = nothing to draw.
#[derive(Clone, Debug, PartialEq)]
pub struct Bitmap {
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
    pub layout: Layout,
}

struct Pen<'r> {
    r: &'r mut Rasterizer,
    k: f32,
    ox: f32,
    oy: f32,
    start: Point,
    last: Point,
}

impl Pen<'_> {
    fn p(&self, x: f32, y: f32) -> Point {
        point(self.ox + x * self.k, self.oy - y * self.k)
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

/// Coverage `0..=1` of every glyph, `w * h`.
fn fill_mask(fonts: &Fonts, l: &Layout, w: usize, h: usize) -> Vec<f32> {
    let faces = Faces::new(fonts);
    let mut r = Rasterizer::new(w, h);
    for g in &l.glyphs {
        let Some(face) = faces.get(g.slot) else {
            continue;
        };
        let k = l.px / face.units_per_em().max(1) as f32;
        let mut pen = Pen {
            r: &mut r,
            k,
            ox: g.x,
            oy: g.y,
            start: point(0.0, 0.0),
            last: point(0.0, 0.0),
        };
        face.outline_glyph(GlyphId(g.id), &mut pen);
    }
    let mut out = vec![0.0f32; w * h];
    r.for_each_pixel(|i, a| out[i] = a.clamp(0.0, 1.0));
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

/// Draws `content` for a canvas of `canvas_w` x `canvas_h` pixels at `scale` bitmap pixels per canvas pixel. Bottom to top: box, shadow,
/// outline, fill. Colours blend in sRGB space inside the bitmap (the compositor then blends the bitmap in linear light like any picture).
pub fn render(
    fonts: &Fonts,
    content: &TextContent,
    canvas_w: f32,
    canvas_h: f32,
    scale: f32,
) -> Bitmap {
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
    let fill = fill_mask(fonts, &l, w, h);
    let outline = match content.stroke {
        Some(s) if s.width > 0.0 => {
            let r = s.width as f32 * l.px;
            let d = distance_sq(&fill, w, h);
            let o: Vec<f32> = d
                .iter()
                .zip(&fill)
                .map(|(&d2, &a)| (r + 0.5 - d2.sqrt()).clamp(0.0, 1.0).max(a))
                .collect();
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
        let pad = b.padding as f32 * l.px;
        let (x0, y0) = (l.margin - pad, l.margin - pad);
        let (x1, y1) = (
            l.margin + l.block_width + pad,
            l.margin + l.block_height + pad,
        );
        let a = b.opacity as f32;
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
    for (i, &a) in fill.iter().enumerate() {
        over(&mut acc, i, content.colour, a);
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
}
