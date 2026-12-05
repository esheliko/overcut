//! Graphics (M3 T3-02, `docs/features/shapes.md`): rectangles, rounded rectangles, ellipses, lines and arrows as coverage (the same
//! `ab_glyph_rasterizer` the glyphs use: outlines of straight and cubic segments, a stroke as the ring between two outlines of opposite
//! winding), and SVG pictures through `resvg` (after `app_model::check_svg`). Same output as a title: sRGB, straight alpha, tight rows,
//! sized in canvas pixels x `scale`, so the compositor places it with the clip's transform and preview and every export match.

use ab_glyph_rasterizer::{point, Point, Rasterizer};
use app_model::{check_svg, Shape, ShapeKind};

/// The largest bitmap side drawn (pixels); a bigger graphic is drawn at this size and scaled up by the compositor.
pub const MAX_SIDE: f32 = 4096.0;
/// Cubic Bezier handle length for a quarter circle.
const K: f32 = 0.552_284_8;

/// A cubic segment: start, two handles, end.
type Cubic = ([f32; 2], [f32; 2], [f32; 2], [f32; 2]);

/// A drawn graphic: `(width, height, rgba)`; `(0, 0, [])` when there is nothing to draw (a document that does not render, a zero size).
pub fn render_shape(s: &Shape, canvas_h: f32, scale: f32) -> (u32, u32, Vec<u8>) {
    let unit = (canvas_h * scale).max(1.0); // pixels per canvas height
    match s.kind {
        ShapeKind::Svg => s.svg.as_deref().map_or((0, 0, Vec::new()), |src| {
            render_svg(src, s.width as f32 * unit, s.height as f32 * unit)
        }),
        _ => render_geometry(s, unit),
    }
}

/// Outline builder over the rasterizer, offset by the bitmap padding.
struct Pen<'r> {
    r: &'r mut Rasterizer,
}

impl Pen<'_> {
    fn poly(&mut self, pts: &[Point]) {
        for i in 0..pts.len() {
            self.r.draw_line(pts[i], pts[(i + 1) % pts.len()]);
        }
    }

    /// A rectangle `[x0, y0]..[x1, y1]` with corner radius `r`; `rev` = the opposite winding (a hole).
    fn rounded(&mut self, x0: f32, y0: f32, x1: f32, y1: f32, r: f32, rev: bool) {
        if x1 <= x0 || y1 <= y0 {
            return;
        }
        let r = r.clamp(0.0, (x1 - x0).min(y1 - y0) / 2.0);
        let k = r * (1.0 - K);
        // Clockwise (y down) from the top edge: each corner a cubic.
        let segs: [Cubic; 4] = [
            ([x1 - r, y0], [x1 - k, y0], [x1, y0 + k], [x1, y0 + r]),
            ([x1, y1 - r], [x1, y1 - k], [x1 - k, y1], [x1 - r, y1]),
            ([x0 + r, y1], [x0 + k, y1], [x0, y1 - k], [x0, y1 - r]),
            ([x0, y0 + r], [x0, y0 + k], [x0 + k, y0], [x0 + r, y0]),
        ];
        let p = |a: [f32; 2]| point(a[0], a[1]);
        let mut edges: Vec<(Point, Point, Point, Point)> = Vec::with_capacity(8);
        let mut prev = p(segs[3].3);
        for (a, b, c, d) in segs {
            edges.push((prev, prev, p(a), p(a))); // straight side (a degenerate cubic is a line)
            edges.push((p(a), p(b), p(c), p(d)));
            prev = p(d);
        }
        if rev {
            for &(a, b, c, d) in edges.iter().rev() {
                self.seg(d, c, b, a);
            }
        } else {
            for &(a, b, c, d) in &edges {
                self.seg(a, b, c, d);
            }
        }
    }

    fn seg(&mut self, a: Point, b: Point, c: Point, d: Point) {
        if a == b && c == d {
            self.r.draw_line(a, d);
        } else {
            self.r.draw_cubic(a, b, c, d);
        }
    }

    /// An ellipse centred at `c` with radii `rx`, `ry`; `rev` = the opposite winding.
    fn ellipse(&mut self, c: [f32; 2], rx: f32, ry: f32, rev: bool) {
        if rx <= 0.0 || ry <= 0.0 {
            return;
        }
        let (kx, ky) = (rx * K, ry * K);
        let [cx, cy] = c;
        let q = [
            (
                [cx + rx, cy],
                [cx + rx, cy + ky],
                [cx + kx, cy + ry],
                [cx, cy + ry],
            ),
            (
                [cx, cy + ry],
                [cx - kx, cy + ry],
                [cx - rx, cy + ky],
                [cx - rx, cy],
            ),
            (
                [cx - rx, cy],
                [cx - rx, cy - ky],
                [cx - kx, cy - ry],
                [cx, cy - ry],
            ),
            (
                [cx, cy - ry],
                [cx + kx, cy - ry],
                [cx + rx, cy - ky],
                [cx + rx, cy],
            ),
        ];
        let p = |a: [f32; 2]| point(a[0], a[1]);
        if rev {
            for (a, b, cc, d) in q.iter().rev() {
                self.r.draw_cubic(p(*d), p(*cc), p(*b), p(*a));
            }
        } else {
            for (a, b, cc, d) in q {
                self.r.draw_cubic(p(a), p(b), p(cc), p(d));
            }
        }
    }
}

/// Coverage of what `draw` outlines in a `w` x `h` bitmap (0..=1 per pixel).
fn coverage(w: usize, h: usize, draw: impl FnOnce(&mut Pen)) -> Vec<f32> {
    let mut r = Rasterizer::new(w, h);
    draw(&mut Pen { r: &mut r });
    let mut out = vec![0.0; w * h];
    r.for_each_pixel(|i, a| out[i] = a.min(1.0));
    out
}

fn render_geometry(s: &Shape, unit: f32) -> (u32, u32, Vec<u8>) {
    let sw = s.stroke.map_or(0.0, |st| st.width as f32 * unit);
    let line = matches!(s.kind, ShapeKind::Line | ShapeKind::Arrow);
    let bw = (s.width as f32 * unit).min(MAX_SIDE);
    // A line's box: its length by its thickness (an arrow: by its head's width).
    let thick = sw.max(1.0);
    let head = if s.kind == ShapeKind::Arrow {
        (thick * 3.0).max(6.0)
    } else {
        0.0
    };
    let bh = if line {
        thick.max(head)
    } else {
        (s.height as f32 * unit).min(MAX_SIDE)
    };
    let pad = if line { 1.0 } else { sw / 2.0 + 1.0 };
    let (w, h) = (
        (bw + 2.0 * pad).ceil() as usize,
        (bh + 2.0 * pad).ceil() as usize,
    );
    if bw < 0.5 || bh < 0.5 || w > MAX_SIDE as usize + 4 || h > MAX_SIDE as usize + 4 {
        return (0, 0, Vec::new());
    }
    let (x0, y0, x1, y1) = (pad, pad, pad + bw, pad + bh);
    let mut px = vec![[0.0f32; 4]; w * h]; // straight-alpha sRGB, composited stroke over fill
    let mut paint = |cov: &[f32], rgb: [u8; 3], alpha: f32| {
        let c = rgb.map(|v| f32::from(v) / 255.0);
        for (p, &a) in px.iter_mut().zip(cov) {
            let sa = a * alpha;
            if sa <= 0.0 {
                continue;
            }
            let oa = sa + p[3] * (1.0 - sa);
            for i in 0..3 {
                p[i] = (c[i] * sa + p[i] * p[3] * (1.0 - sa)) / oa;
            }
            p[3] = oa;
        }
    };
    if line {
        let colour = s.stroke.map_or([255; 3], |st| st.colour);
        let cy = y0 + bh / 2.0;
        let shaft_end = if head > 0.0 { (x1 - head).max(x0) } else { x1 };
        let cov = coverage(w, h, |p| {
            p.poly(&[
                point(x0, cy - thick / 2.0),
                point(shaft_end, cy - thick / 2.0),
                point(shaft_end, cy + thick / 2.0),
                point(x0, cy + thick / 2.0),
            ]);
            if head > 0.0 {
                p.poly(&[
                    point(shaft_end, cy - head / 2.0),
                    point(x1, cy),
                    point(shaft_end, cy + head / 2.0),
                ]);
            }
        });
        paint(&cov, colour, 1.0);
    } else {
        let r = if s.kind == ShapeKind::RoundedRect {
            s.corner as f32 * bw.min(bh)
        } else {
            0.0
        };
        let outline = |p: &mut Pen, grow: f32, rev: bool| match s.kind {
            ShapeKind::Ellipse => p.ellipse(
                [(x0 + x1) / 2.0, (y0 + y1) / 2.0],
                bw / 2.0 + grow,
                bh / 2.0 + grow,
                rev,
            ),
            _ => p.rounded(
                x0 - grow,
                y0 - grow,
                x1 + grow,
                y1 + grow,
                if r > 0.0 { (r + grow).max(0.0) } else { 0.0 },
                rev,
            ),
        };
        if let Some(fill) = s.fill {
            paint(
                &coverage(w, h, |p| outline(p, 0.0, false)),
                fill,
                s.fill_opacity as f32,
            );
        }
        if let Some(st) = s.stroke.filter(|_| sw > 0.0) {
            let cov = coverage(w, h, |p| {
                outline(p, sw / 2.0, false);
                outline(p, -sw / 2.0, true);
            });
            paint(&cov, st.colour, 1.0);
        }
    }
    let mut rgba = Vec::with_capacity(w * h * 4);
    for p in px {
        rgba.extend([p[0], p[1], p[2], p[3]].map(|v| (v * 255.0).round().clamp(0.0, 255.0) as u8));
    }
    (w as u32, h as u32, rgba)
}

/// An SVG document fitted inside `bw` x `bh` pixels (aspect kept, centred). Refused or unreadable documents draw nothing. Never reads
/// files or the network: images are refused by the sanitiser and the image resolver here answers nothing.
fn render_svg(src: &str, bw: f32, bh: f32) -> (u32, u32, Vec<u8>) {
    use resvg::{tiny_skia, usvg};
    let (bw, bh) = (bw.min(MAX_SIDE), bh.min(MAX_SIDE));
    if check_svg(src).is_err() || bw < 1.0 || bh < 1.0 {
        return (0, 0, Vec::new());
    }
    let opt = usvg::Options {
        resources_dir: None,
        image_href_resolver: usvg::ImageHrefResolver {
            resolve_data: Box::new(|_, _, _| None),
            resolve_string: Box::new(|_, _| None),
        },
        ..usvg::Options::default()
    };
    let Ok(tree) = usvg::Tree::from_str(src, &opt) else {
        return (0, 0, Vec::new());
    };
    let (w, h) = (bw.ceil() as u32, bh.ceil() as u32);
    let Some(mut pix) = tiny_skia::Pixmap::new(w, h) else {
        return (0, 0, Vec::new());
    };
    let size = tree.size();
    let k = (bw / size.width()).min(bh / size.height());
    let (dx, dy) = (
        (bw - size.width() * k) / 2.0,
        (bh - size.height() * k) / 2.0,
    );
    resvg::render(
        &tree,
        tiny_skia::Transform::from_row(k, 0.0, 0.0, k, dx, dy),
        &mut pix.as_mut(),
    );
    // tiny-skia is premultiplied: back to straight alpha like every other bitmap.
    let mut rgba = pix.take();
    for p in rgba.chunks_exact_mut(4) {
        let a = p[3];
        if a > 0 && a < 255 {
            for c in &mut p[..3] {
                *c = ((u16::from(*c) * 255 + u16::from(a) / 2) / u16::from(a)).min(255) as u8;
            }
        }
    }
    (w, h, rgba)
}

#[cfg(test)]
mod tests {
    use super::*;
    use app_model::ShapeStroke;

    fn shape(kind: ShapeKind) -> Shape {
        Shape {
            kind,
            width: 0.5,
            height: 0.25,
            fill: Some([255, 0, 0]),
            fill_opacity: 1.0,
            stroke: None,
            corner: 0.0,
            svg: None,
        }
    }
    fn at(b: &(u32, u32, Vec<u8>), x: u32, y: u32) -> [u8; 4] {
        let i = ((y * b.0 + x) * 4) as usize;
        [b.2[i], b.2[i + 1], b.2[i + 2], b.2[i + 3]]
    }

    #[test]
    fn a_rectangle_fills_its_box_in_canvas_heights() {
        let b = render_shape(&shape(ShapeKind::Rect), 100.0, 2.0); // 200 px per canvas height: 100 x 50 + padding
        assert_eq!((b.0, b.1), (102, 52));
        assert_eq!(at(&b, 51, 26), [255, 0, 0, 255]);
        assert_eq!(at(&b, 0, 0)[3], 0);
        assert_eq!(
            at(&b, 1, 1),
            [255, 0, 0, 255],
            "the corner pixel is inside a square-cornered box"
        );
    }

    #[test]
    fn rounded_corners_and_ellipses_leave_their_corners_empty() {
        let r = render_shape(
            &Shape {
                kind: ShapeKind::RoundedRect,
                corner: 0.5,
                ..shape(ShapeKind::Rect)
            },
            100.0,
            2.0,
        );
        assert_eq!(at(&r, 2, 2)[3], 0);
        assert_eq!(at(&r, 51, 26)[3], 255);
        let e = render_shape(&shape(ShapeKind::Ellipse), 100.0, 2.0);
        assert_eq!(at(&e, 3, 3)[3], 0);
        assert_eq!(at(&e, 51, 26)[3], 255);
        assert_eq!(at(&e, 51, 2)[3], 255, "top of the ellipse");
        // Area: pi/4 of the box (antialiased), within 1%.
        let area: f32 = e.2.chunks(4).map(|p| f32::from(p[3]) / 255.0).sum();
        assert!(
            (area / (100.0 * 50.0) - std::f32::consts::FRAC_PI_4).abs() < 0.01,
            "{area}"
        );
    }

    #[test]
    fn a_stroke_is_a_ring_over_the_fill() {
        let s = Shape {
            stroke: Some(ShapeStroke {
                colour: [0, 0, 255],
                width: 0.05,
            }),
            fill_opacity: 0.5,
            ..shape(ShapeKind::Rect)
        };
        let b = render_shape(&s, 100.0, 2.0); // stroke 10 px centred on the edge
        assert_eq!((b.0, b.1), (112, 62));
        assert_eq!(at(&b, 3, 30), [0, 0, 255, 255], "on the edge: stroke");
        assert_eq!(
            at(&b, 56, 31),
            [255, 0, 0, 128],
            "inside: half-transparent fill"
        );
        let none = Shape { fill: None, ..s };
        assert_eq!(
            at(&render_shape(&none, 100.0, 2.0), 56, 31)[3],
            0,
            "no fill: the middle is empty"
        );
    }

    #[test]
    fn lines_and_arrows_are_their_length_by_their_stroke() {
        let st = Some(ShapeStroke {
            colour: [255, 255, 0],
            width: 0.02,
        }); // 4 px at 200 px per height
        let l = render_shape(
            &Shape {
                stroke: st,
                fill: None,
                ..shape(ShapeKind::Line)
            },
            100.0,
            2.0,
        );
        assert_eq!((l.0, l.1), (102, 6));
        assert_eq!(at(&l, 50, 3), [255, 255, 0, 255]);
        let a = render_shape(
            &Shape {
                stroke: st,
                fill: None,
                ..shape(ShapeKind::Arrow)
            },
            100.0,
            2.0,
        );
        assert_eq!((a.0, a.1), (102, 14), "the head is 3 strokes wide");
        assert_eq!(at(&a, 90, 4)[3], 255, "the head is wider than the shaft");
        assert_eq!(at(&a, 40, 2)[3], 0);
        assert_eq!(at(&a, 97, 7)[3], 255, "near the tip");
    }

    #[test]
    fn svg_pictures_fit_their_box_and_unsafe_ones_draw_nothing() {
        let src = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10"><rect width="10" height="10" fill="#00ff00"/><circle cx="15" cy="5" r="5" fill="#0000ff" fill-opacity="0.5"/></svg>"##;
        let s = Shape {
            kind: ShapeKind::Svg,
            svg: Some(src.into()),
            height: 0.5,
            ..shape(ShapeKind::Rect)
        };
        let b = render_shape(&s, 100.0, 2.0); // a 100 x 100 box, the picture 2:1 -> 100 x 50 centred
        assert_eq!((b.0, b.1), (100, 100));
        assert_eq!(at(&b, 20, 50), [0, 255, 0, 255]);
        let half = at(&b, 75, 50);
        assert!(
            half[..3] == [0, 0, 255] && (127..=128).contains(&half[3]),
            "straight alpha: {half:?}"
        );
        assert_eq!(at(&b, 20, 10)[3], 0, "letterboxed");
        // Re-rasterised at any size: twice the scale, twice the pixels, same picture.
        let big = render_shape(&s, 100.0, 4.0);
        assert_eq!((big.0, big.1), (200, 200));
        assert_eq!(at(&big, 40, 100), [0, 255, 0, 255]);
        let bad = Shape {
            svg: Some(r#"<svg xmlns="http://www.w3.org/2000/svg"><script>x</script></svg>"#.into()),
            ..s.clone()
        };
        assert_eq!(render_shape(&bad, 100.0, 2.0).0, 0);
        let broken = Shape {
            svg: Some("<svg".into()),
            ..s
        };
        assert_eq!(render_shape(&broken, 100.0, 2.0).0, 0);
    }

    #[test]
    fn huge_graphics_are_capped() {
        let b = render_shape(
            &Shape {
                width: 4.0,
                height: 4.0,
                ..shape(ShapeKind::Rect)
            },
            2160.0,
            2.0,
        );
        assert!(b.0 <= MAX_SIDE as u32 + 4 && b.1 <= MAX_SIDE as u32 + 4);
    }
}
