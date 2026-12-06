//! Golden-frame harness (S2 / M1-020, extended by M1-021). Renders scenes on every wgpu backend that has an adapter here and compares to PNG goldens
//! within a per-channel tolerance. Backends with no adapter are skipped with a message, never failed (CI containers may have no GPU/software driver).
//! Regenerate goldens: `UPDATE_GOLDENS=1 cargo test -p app-render --test golden` (renders on the first available backend).
#![cfg(not(target_arch = "wasm32"))]

use app_model::{Background, BackgroundMode, ImageFit};
use app_render::{
    headless_compositor, headless_compositor_with, rgb_to_yuv, AccumFormat, Layer, Pixels,
    YuvMatrix, YuvRange,
};
use std::path::PathBuf;

/// Per-channel tolerance in 8-bit code values: covers rasteriser and filtering differences between drivers; real regressions are far larger.
const TOL: u8 = 3;
/// The 8-bit sRGB accumulation fallback rounds every layer; allowed to be this far from the float path (documented in docs/features/render.md).
const TOL_FALLBACK: u8 = 3;

/// GPU tests run one at a time: they share one process-wide device per backend (see `headless_compositor_with`), and software rasterisers
/// (llvmpipe/lavapipe) already use every core, so parallel tests add contention and crash risk, not speed.
fn gpu() -> std::sync::MutexGuard<'static, ()> {
    static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    LOCK.lock().unwrap_or_else(|e| e.into_inner())
}

const BACKENDS: [(&str, wgpu::Backends); 2] = [
    ("vulkan", wgpu::Backends::VULKAN),
    ("gl", wgpu::Backends::GL),
];

struct Img {
    w: u32,
    h: u32,
    rgba: Vec<u8>,
}
impl Img {
    fn from_fn(w: u32, h: u32, f: impl Fn(u32, u32) -> [u8; 4]) -> Img {
        let mut rgba = Vec::with_capacity((w * h * 4) as usize);
        for y in 0..h {
            for x in 0..w {
                rgba.extend_from_slice(&f(x, y));
            }
        }
        Img { w, h, rgba }
    }
    fn layer(&self, center: [f32; 2], scale: [f32; 2], rotation: f32, opacity: f32) -> Layer<'_> {
        Layer {
            width: self.w,
            height: self.h,
            pixels: Pixels::Rgba8Srgb(&self.rgba),
            center,
            scale,
            rotation,
            opacity,
            display_rotation: 0,
            crop: [0.0; 4],
            flip: [false; 2],
            effects: &[],
            transition: None,
            blend: 0,
            depth: 0,
        }
    }
}

fn gradient(w: u32, h: u32) -> Img {
    Img::from_fn(w, h, |x, y| {
        [
            (x * 255 / (w - 1)) as u8,
            (y * 255 / (h - 1)) as u8,
            128,
            255,
        ]
    })
}
fn checker(w: u32, h: u32) -> Img {
    Img::from_fn(w, h, |x, y| {
        if ((x / 8) + (y / 8)) % 2 == 0 {
            [250, 250, 30, 255]
        } else {
            [20, 20, 200, 255]
        }
    })
}
fn disc(w: u32, h: u32) -> Img {
    Img::from_fn(w, h, |x, y| {
        let (dx, dy) = (x as f32 - w as f32 / 2.0, y as f32 - h as f32 / 2.0);
        let a = if (dx * dx + dy * dy).sqrt() < w as f32 / 2.0 - 1.0 {
            255
        } else {
            0
        };
        [255, 40, 40, a]
    })
}

// ---- Test chart (M1-021): colour bars, grey ramp, alpha edges -------------------------------------------------------------------------------
const CW: u32 = 320;
const CH: u32 = 180;
const BARS: [[u8; 3]; 8] = [
    [255, 255, 255],
    [255, 255, 0],
    [0, 255, 255],
    [0, 255, 0],
    [255, 0, 255],
    [255, 0, 0],
    [0, 0, 255],
    [0, 0, 0],
];
/// Opaque base: 8 colour bars (top 100 rows) over a 16-step grey ramp (next 40 rows) over a mid-grey strip for the alpha layers (last 40 rows).
fn chart_base() -> Img {
    Img::from_fn(CW, CH, |x, y| {
        if y < 100 {
            let b = BARS[(x * 8 / CW) as usize];
            [b[0], b[1], b[2], 255]
        } else if y < 140 {
            let g = ((x * 16 / CW) * 17) as u8;
            [g, g, g, 255]
        } else {
            [118, 118, 118, 255]
        }
    })
}
/// White with a horizontal alpha ramp 0..=255 (soft edge) over the bottom strip, left half; hard-edged half-alpha red block on the right.
fn chart_alpha() -> Img {
    Img::from_fn(CW, 40, |x, _| {
        if x < CW / 2 {
            [255, 255, 255, (x * 255 / (CW / 2 - 1)) as u8]
        } else if x < CW * 3 / 4 {
            [255, 0, 0, 128]
        } else {
            [0, 0, 0, 0]
        }
    })
}
fn chart_scene<'a>(base: &'a Img, alpha: &'a Img, dsc: &'a Img) -> Vec<Layer<'a>> {
    vec![
        base.layer([160.0, 90.0], [1.0, 1.0], 0.0, 1.0),
        alpha.layer([160.0, 160.0], [1.0, 1.0], 0.0, 1.0),
        dsc.layer([260.0, 50.0], [1.0, 1.0], 0.0, 0.8), // anti-aliased-by-sampling disc edge over the bars
    ]
}

fn golden_path(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(format!("tests/golden/{name}.png"))
}
fn read_png(p: &PathBuf) -> Vec<u8> {
    let d = png::Decoder::new(std::io::BufReader::new(
        std::fs::File::open(p).expect("golden missing: run with UPDATE_GOLDENS=1"),
    ));
    let mut r = d.read_info().unwrap();
    let mut b = vec![0; r.output_buffer_size().unwrap()];
    let i = r.next_frame(&mut b).unwrap();
    b.truncate(i.buffer_size());
    b
}
fn write_png(p: &PathBuf, w: u32, h: u32, rgba: &[u8]) {
    let mut e = png::Encoder::new(
        std::io::BufWriter::new(std::fs::File::create(p).unwrap()),
        w,
        h,
    );
    e.set_color(png::ColorType::Rgba);
    e.set_depth(png::BitDepth::Eight);
    e.write_header().unwrap().write_image_data(rgba).unwrap();
}
fn max_diff(a: &[u8], b: &[u8]) -> u8 {
    assert_eq!(a.len(), b.len());
    a.iter()
        .zip(b)
        .map(|(x, y)| x.abs_diff(*y))
        .max()
        .unwrap_or(0)
}

/// Render `layers` on every available backend (and, with `fallback`, also with the 8-bit accumulation) and compare to the named golden.
fn check_golden(name: &str, w: u32, h: u32, layers: &[Layer]) {
    check_golden_with(name, w, h, layers, Background::default());
}

/// [`check_golden`] with a project background (TL-19).
fn check_golden_with(name: &str, w: u32, h: u32, layers: &[Layer], bg: Background) {
    let mut frames: Vec<(String, Vec<u8>, u8)> = vec![];
    for (bname, b) in BACKENDS {
        for (label, force, tol) in [
            ("float", None, TOL),
            ("srgb8", Some(AccumFormat::Srgb8), TOL_FALLBACK),
        ] {
            match headless_compositor_with(b, force) {
                Some((mut c, info)) => {
                    eprintln!(
                        "[{name}/{bname}/{label}] adapter: {} ({:?}), accum {:?}",
                        info.name,
                        info.device_type,
                        c.accum_format()
                    );
                    c.set_background(bg);
                    frames.push((
                        format!("{bname}/{label}"),
                        c.render_to_rgba8(w, h, layers),
                        tol,
                    ));
                }
                None => {
                    eprintln!("[{name}/{bname}] SKIPPED: no adapter available in this environment")
                }
            }
        }
    }
    if frames.is_empty() {
        eprintln!("SKIPPED: no wgpu adapter on any backend (install mesa-vulkan-drivers / libgl1-mesa-dri to run the golden tests)");
        return;
    }
    if std::env::var("UPDATE_GOLDENS").is_ok() {
        write_png(&golden_path(name), w, h, &frames[0].1);
        eprintln!("golden {name} updated from {}", frames[0].0);
        return;
    }
    let golden = read_png(&golden_path(name));
    for (label, f, tol) in &frames {
        let d = max_diff(f, &golden);
        eprintln!("[{name}/{label}] max per-channel diff vs golden: {d} (tolerance {tol})");
        assert!(
            d <= *tol,
            "{name}/{label}: differs from golden by {d} > {tol}"
        );
    }
}

#[test]
fn three_layers_match_golden_on_every_available_backend() {
    let _gpu = gpu();
    let (g, c, d) = (gradient(64, 36), checker(64, 64), disc(64, 64));
    let scene = [
        g.layer([128.0, 72.0], [4.0, 4.0], 0.0, 1.0),
        c.layer([90.0, 80.0], [1.2, 1.2], 0.5, 0.7),
        d.layer([170.0, 70.0], [1.5, 1.0], -0.3, 0.5),
    ];
    check_golden("three_layers", 256, 144, &scene);
}

/// T1-07: a hard-edged opaque rectangle turned by 0.6 rad and placed between pixels. Its edge pixels are covered by the shader's own
/// geometry, so every rasterizer (Vulkan, GL, WebGL2, WebGPU) draws the same soft edge instead of its own stair-step.
#[test]
fn rotated_hard_edge_matches_golden_on_every_available_backend() {
    let _gpu = gpu();
    let (bg, white) = (
        Img::from_fn(8, 8, |x, y| [30 + x as u8 * 8, 40 + y as u8 * 8, 70, 255]),
        Img::from_fn(8, 8, |_, _| [255, 255, 255, 255]),
    );
    let scene = [
        bg.layer([48.0, 32.0], [8.0, 8.0], 0.0, 1.0),
        white.layer([47.3, 31.6], [5.2, 3.1], 0.6, 1.0),
    ];
    check_golden("rotated_hard_edge", 96, 64, &scene);
}

fn lin(c: u8) -> f64 {
    let c = f64::from(c) / 255.0;
    if c <= 0.04045 {
        c / 12.92
    } else {
        ((c + 0.055) / 1.055).powf(2.4)
    }
}

fn enc(l: f64) -> f64 {
    let l = l.clamp(0.0, 1.0);
    255.0
        * if l <= 0.0031308 {
            l * 12.92
        } else {
            1.055 * l.powf(1.0 / 2.4) - 0.055
        }
}

/// T1-07: every blend mode against its W3C formula (linear light, opaque layers) at the centre of two full-canvas solid layers.
#[test]
fn blend_modes_match_their_formulas() {
    let _gpu = gpu();
    let Some((mut c, _)) = headless_compositor_with(wgpu::Backends::all(), None) else {
        eprintln!("SKIPPED: no wgpu adapter");
        return;
    };
    let (bc, sc) = ([200u8, 100, 50], [80u8, 160, 240]);
    let base = Img::from_fn(8, 8, |_, _| [bc[0], bc[1], bc[2], 255]);
    let top = Img::from_fn(8, 8, |_, _| [sc[0], sc[1], sc[2], 255]);
    let f = |mode: u32, cb: f64, cs: f64| -> f64 {
        match mode {
            1 => cb * cs,
            2 => cb + cs - cb * cs,
            3 => {
                // hard light with the layers swapped
                if cb <= 0.5 {
                    2.0 * cb * cs
                } else {
                    cs + (2.0 * cb - 1.0) - cs * (2.0 * cb - 1.0)
                }
            }
            4 => cb.min(cs),
            5 => cb.max(cs),
            6 => (cb + cs).min(1.0),
            7 => {
                if cs <= 0.5 {
                    cb - (1.0 - 2.0 * cs) * cb * (1.0 - cb)
                } else {
                    let d = if cb <= 0.25 {
                        ((16.0 * cb - 12.0) * cb + 4.0) * cb
                    } else {
                        cb.sqrt()
                    };
                    cb + (2.0 * cs - 1.0) * (d - cb)
                }
            }
            8 => (cb - cs).abs(),
            _ => cs,
        }
    };
    for mode in 1..=8u32 {
        let mut t = top.layer([4.0, 4.0], [1.0, 1.0], 0.0, 1.0);
        t.blend = mode;
        let out = c.render_to_rgba8(8, 8, &[base.layer([4.0, 4.0], [1.0, 1.0], 0.0, 1.0), t]);
        let got = px(&out, 8, 4, 4);
        for ch in 0..3 {
            let want = enc(f(mode, lin(bc[ch]), lin(sc[ch])));
            assert!(
                (f64::from(got[ch]) - want).abs() <= 2.0,
                "mode {mode} channel {ch}: got {}, want {want:.1}",
                got[ch]
            );
        }
    }
    // half-opaque multiply over an opaque backdrop sits halfway (linear) between the backdrop and the product
    let mut t = top.layer([4.0, 4.0], [1.0, 1.0], 0.0, 0.5);
    t.blend = 1;
    let out = c.render_to_rgba8(8, 8, &[base.layer([4.0, 4.0], [1.0, 1.0], 0.0, 1.0), t]);
    let got = px(&out, 8, 4, 4);
    for ch in 0..3 {
        let (b, s) = (lin(bc[ch]), lin(sc[ch]));
        let want = enc(0.5 * b + 0.5 * b * s);
        assert!(
            (f64::from(got[ch]) - want).abs() <= 2.0,
            "half multiply channel {ch}: {}, want {want:.1}",
            got[ch]
        );
    }
}

#[test]
fn colour_chart_matches_golden() {
    let _gpu = gpu();
    let (base, alpha, dsc) = (chart_base(), chart_alpha(), disc(48, 48));
    check_golden("colour_chart", CW, CH, &chart_scene(&base, &alpha, &dsc));
}

fn px(frame: &[u8], w: u32, x: u32, y: u32) -> [u8; 3] {
    let i = ((y * w + x) * 4) as usize;
    [frame[i], frame[i + 1], frame[i + 2]]
}

#[test]
fn chart_values_are_colour_correct() {
    let _gpu = gpu();
    let Some((mut c, _)) = headless_compositor(wgpu::Backends::all()) else {
        eprintln!("SKIPPED: no wgpu adapter");
        return;
    };
    let (base, alpha, dsc) = (chart_base(), chart_alpha(), disc(48, 48));
    let f = c.render_to_rgba8(CW, CH, &chart_scene(&base, &alpha, &dsc));
    // Colour bars: opaque, so pure primaries survive exactly (disc covers x 236..284, y 26..74: sample bars left of it).
    for (i, b) in BARS.iter().enumerate().take(5) {
        let got = px(&f, CW, i as u32 * 40 + 20, 10);
        assert!(max_diff(&got, b) <= 1, "bar {i}: {got:?} vs {b:?}");
    }
    // Grey ramp: 16 steps, every step an exact sRGB round trip.
    for s in 0..16u32 {
        let g = (s * 17) as u8;
        let got = px(&f, CW, s * 20 + 10, 120);
        assert!(
            max_diff(&got, &[g, g, g]) <= 1,
            "grey step {s}: {got:?} vs {g}"
        );
    }
    // Alpha ramp over mid grey is monotonic and ends at the layer colour: x=0 -> base grey, right end of ramp -> white.
    let left = px(&f, CW, 0, 160);
    assert!(max_diff(&left, &[118, 118, 118]) <= 2, "{left:?}");
    let mut prev = 0;
    for x in (0..CW / 2).step_by(8) {
        let v = px(&f, CW, x, 160)[0];
        assert!(v >= prev, "alpha ramp not monotonic at x={x}");
        prev = v;
    }
    assert!(px(&f, CW, CW / 2 - 2, 160)[0] >= 250);
}

#[test]
fn compositing_is_linear_not_gamma() {
    let _gpu = gpu();
    let Some((mut c, _)) = headless_compositor(wgpu::Backends::all()) else {
        eprintln!("SKIPPED: no wgpu adapter");
        return;
    };
    // White at 50% over black: 0.5 in linear light encodes to ~188 (a gamma-space blend would give 128).
    let white = Img::from_fn(2, 2, |_, _| [255, 255, 255, 255]);
    let half = c.render_to_rgba8(4, 4, &[white.layer([2.0, 2.0], [2.0, 2.0], 0.0, 0.5)]);
    assert!((187..=189).contains(&half[0]), "got {}", half[0]);
    // 50% alpha in the pixel itself behaves like 50% opacity.
    let a = Img::from_fn(2, 2, |_, _| [255, 255, 255, 128]);
    let q = c.render_to_rgba8(4, 4, &[a.layer([2.0, 2.0], [2.0, 2.0], 0.0, 1.0)]);
    assert!((187..=190).contains(&q[0]), "got {}", q[0]);
}

#[test]
fn opacity_zero_layer_leaves_black_and_full_opacity_is_srgb_exact() {
    let _gpu = gpu();
    let Some((mut c, _)) = headless_compositor(wgpu::Backends::all()) else {
        eprintln!("SKIPPED: no wgpu adapter");
        return;
    };
    let img = Img::from_fn(2, 2, |_, _| [200, 100, 50, 255]);
    let mut px = |o: f32| {
        c.render_to_rgba8(4, 4, &[img.layer([2.0, 2.0], [2.0, 2.0], 0.0, o)])[..4].to_vec()
    };
    assert_eq!(px(0.0), vec![0, 0, 0, 255]);
    let full = px(1.0);
    assert!(
        max_diff(&full, &[200, 100, 50, 255]) <= 1,
        "opaque layer must round-trip sRGB, got {full:?}"
    );
}

/// M4 T2-06: transparent output has straight alpha, ignores the project background and leaves uncovered pixels at alpha 0.
#[test]
fn transparent_output_is_straight_alpha_and_ignores_the_background() {
    let _gpu = gpu();
    let Some((mut c, _)) = headless_compositor(wgpu::Backends::all()) else {
        eprintln!("SKIPPED: no wgpu adapter");
        return;
    };
    // A 2x2 half-transparent orange picture in the middle of a 4x4 canvas; a red flat project background that must not show.
    let img = Img::from_fn(2, 2, |_, _| [200, 100, 50, 128]);
    c.set_background(Background {
        mode: BackgroundMode::Colour,
        colour: [255, 0, 0],
        ..Background::default()
    });
    c.set_transparent(true);
    let f = c.render_to_rgba8(4, 4, &[img.layer([2.0, 2.0], [1.0, 1.0], 0.0, 1.0)]);
    let at = |x: usize, y: usize| f[(y * 4 + x) * 4..(y * 4 + x) * 4 + 4].to_vec();
    assert_eq!(at(0, 0), vec![0, 0, 0, 0], "outside the picture: alpha 0");
    assert_eq!(at(3, 3), vec![0, 0, 0, 0]);
    let m = at(1, 1);
    assert!((i32::from(m[3]) - 128).abs() <= 2, "alpha kept: {m:?}");
    assert!(
        max_diff(&m[..3], &[200, 100, 50]) <= 2,
        "colour is straight (not multiplied by alpha): {m:?}"
    );
    // Off again: the opaque path is back (the same scene over the red background is opaque).
    c.set_transparent(false);
    c.set_background(Background {
        mode: BackgroundMode::Colour,
        colour: [255, 0, 0],
        ..Background::default()
    });
    let g = c.render_to_rgba8(4, 4, &[img.layer([2.0, 2.0], [1.0, 1.0], 0.0, 1.0)]);
    assert_eq!(g[3], 255);
    assert!(
        g[0] > 240 && g[1] < 10,
        "red background again: {:?}",
        &g[..4]
    );
}

// ---- YUV (video frames) ------------------------------------------------------------------------------------------------------------------------
/// 8 BT.709 bars as a 4:2:0 frame (each bar is a flat block, so chroma subsampling is exact). Returns (y, u, v) planes for `w x h`, `w` multiple of 16.
fn yuv_bars(w: u32, h: u32, range: YuvRange, matrix: YuvMatrix) -> (Vec<u8>, Vec<u8>, Vec<u8>) {
    let (mut y, mut u, mut v) = (vec![], vec![], vec![]);
    let code = |x: u32| {
        let b = BARS[(x * 8 / w) as usize];
        rgb_to_yuv(
            [
                b[0] as f32 / 255.0,
                b[1] as f32 / 255.0,
                b[2] as f32 / 255.0,
            ],
            range,
            matrix,
        )
    };
    for _ in 0..h {
        for x in 0..w {
            y.push(code(x)[0]);
        }
    }
    for _ in 0..h / 2 {
        for x in 0..w / 2 {
            let c = code(x * 2);
            u.push(c[1]);
            v.push(c[2]);
        }
    }
    (y, u, v)
}

#[test]
fn yuv_bars_decode_to_the_original_colours_for_range_and_matrix() {
    let _gpu = gpu();
    let Some((mut c, _)) = headless_compositor(wgpu::Backends::all()) else {
        eprintln!("SKIPPED: no wgpu adapter");
        return;
    };
    let (w, h) = (64u32, 32u32);
    for range in [YuvRange::Limited, YuvRange::Full] {
        for matrix in [YuvMatrix::Bt709, YuvMatrix::Bt601] {
            let (y, u, v) = yuv_bars(w, h, range, matrix);
            let l = Layer {
                width: w,
                height: h,
                pixels: Pixels::Yuv420 {
                    y: &y,
                    u: &u,
                    v: &v,
                    range,
                    matrix,
                },
                center: [w as f32 / 2.0, h as f32 / 2.0],
                scale: [1.0, 1.0],
                rotation: 0.0,
                opacity: 1.0,
                display_rotation: 0,
                crop: [0.0; 4],
                flip: [false; 2],
                effects: &[],
                transition: None,
                blend: 0,
                depth: 0,
            };
            let f = c.render_to_rgba8(w, h, &[l]);
            for (i, b) in BARS.iter().enumerate() {
                let got = px(&f, w, i as u32 * 8 + 4, 16);
                assert!(
                    max_diff(&got, b) <= 3,
                    "{range:?} {matrix:?} bar {i}: got {got:?}, want {b:?}"
                );
            }
        }
    }
}

#[test]
fn yuv_range_flag_matters() {
    let _gpu = gpu();
    let Some((mut c, _)) = headless_compositor(wgpu::Backends::all()) else {
        eprintln!("SKIPPED: no wgpu adapter");
        return;
    };
    // Y=235 U=V=128: white if limited, merely light grey if full.
    let (y, u, v) = (vec![235u8; 4 * 4], vec![128u8; 4], vec![128u8; 4]);
    let mut out = |range| {
        let l = Layer {
            width: 4,
            height: 4,
            pixels: Pixels::Yuv420 {
                y: &y,
                u: &u,
                v: &v,
                range,
                matrix: YuvMatrix::Bt709,
            },
            center: [2.0, 2.0],
            scale: [1.0, 1.0],
            rotation: 0.0,
            opacity: 1.0,
            display_rotation: 0,
            crop: [0.0; 4],
            flip: [false; 2],
            effects: &[],
            transition: None,
            blend: 0,
            depth: 0,
        };
        c.render_to_rgba8(4, 4, &[l])[0]
    };
    assert!(out(YuvRange::Limited) >= 254);
    assert!((out(YuvRange::Full) as i32 - 235).abs() <= 1);
}

// ---- Hot path ----------------------------------------------------------------------------------------------------------------------------------
#[test]
fn steady_state_frames_create_no_gpu_objects() {
    let _gpu = gpu();
    for (bname, b) in BACKENDS {
        let Some((mut c, info)) = headless_compositor(b) else {
            eprintln!("[{bname}] SKIPPED: no adapter");
            continue;
        };
        let (w, h) = (1920u32, 1080u32);
        // 3 layers like the preview budget: two RGBA, one video (YUV 4:2:0), all 1080p.
        let a = Img::from_fn(w, h, |x, y| [(x % 256) as u8, (y % 256) as u8, 90, 255]);
        let b2 = Img::from_fn(w, h, |x, _| [30, (x % 256) as u8, 200, 200]);
        let (yp, up, vp) = (
            vec![90u8; (w * h) as usize],
            vec![120u8; (w / 2 * h / 2) as usize],
            vec![140u8; (w / 2 * h / 2) as usize],
        );
        let vid = Layer {
            width: w,
            height: h,
            pixels: Pixels::Yuv420 {
                y: &yp,
                u: &up,
                v: &vp,
                range: YuvRange::Limited,
                matrix: YuvMatrix::Bt709,
            },
            center: [960.0, 540.0],
            scale: [0.5, 0.5],
            rotation: 0.2,
            opacity: 0.8,
            display_rotation: 0,
            crop: [0.0; 4],
            flip: [false; 2],
            effects: &[],
            transition: None,
            blend: 0,
            depth: 0,
        };
        let layers = [
            a.layer([960.0, 540.0], [1.0, 1.0], 0.0, 1.0),
            b2.layer([700.0, 400.0], [0.6, 0.6], 0.3, 0.7),
            vid,
        ];
        // Warm-up frame creates everything; a 4th resize-free frame sequence must not create anything.
        c.render(w, h, &layers);
        let warm = c.alloc_stats();
        let n = 20;
        let t0 = std::time::Instant::now();
        for _ in 0..n {
            c.render(w, h, &layers);
            let _ = c.device().poll(wgpu::PollType::Wait);
        }
        let ms = t0.elapsed().as_secs_f64() * 1000.0 / n as f64;
        eprintln!(
            "[{bname}] {} ({:?}): 1080p, 3 layers, {ms:.1} ms/frame (submit+GPU wait, software rasteriser: not representative); GPU objects {warm:?}",
            info.name, info.device_type
        );
        assert_eq!(
            c.alloc_stats(),
            warm,
            "[{bname}] GPU objects created in steady state"
        );
        // Readback buffer is created once, then reused.
        let mut out = Vec::new();
        pollster::block_on(c.read_rgba8_into(w, h, &layers, &mut out)).unwrap();
        let after_first_read = c.alloc_stats();
        let cap = out.capacity();
        pollster::block_on(c.read_rgba8_into(w, h, &layers, &mut out)).unwrap();
        assert_eq!(
            c.alloc_stats(),
            after_first_read,
            "[{bname}] readback re-allocated"
        );
        assert_eq!(out.capacity(), cap);
        assert_eq!(out.len(), (w * h * 4) as usize);
    }
}

#[test]
fn changing_layer_count_or_size_only_rebuilds_what_changed() {
    let _gpu = gpu();
    let Some((mut c, _)) = headless_compositor(wgpu::Backends::all()) else {
        eprintln!("SKIPPED: no wgpu adapter");
        return;
    };
    let a = Img::from_fn(8, 8, |_, _| [255, 0, 0, 255]);
    let bigger = Img::from_fn(16, 16, |_, _| [0, 255, 0, 255]);
    fn l(i: &Img) -> Layer<'_> {
        i.layer([8.0, 8.0], [1.0, 1.0], 0.0, 1.0)
    }
    c.render(16, 16, &[l(&a)]);
    let s1 = c.alloc_stats();
    c.render(16, 16, &[l(&a), l(&a)]); // one more slot
    let s2 = c.alloc_stats();
    assert_eq!(s2.textures, s1.textures + 1);
    assert_eq!(s2.bind_groups, s1.bind_groups + 1);
    c.render(16, 16, &[l(&a)]); // fewer layers: nothing created
    assert_eq!(c.alloc_stats(), s2);
    c.render(16, 16, &[l(&bigger), l(&a)]); // slot 0 resized: one texture + one bind group
    let s3 = c.alloc_stats();
    assert_eq!(s3.textures, s2.textures + 1);
    assert_eq!(s3.bind_groups, s2.bind_groups + 1);
    let f = c.render_to_rgba8(16, 16, &[l(&bigger)]);
    assert_eq!(&f[..4], &[0, 255, 0, 255]);
}

// ---- M1-023: display rotation, resident pixels, render into a caller's view (the preview surface path) -------------------------------------

/// 4x2 image: left half red, right half blue; top row has a green marker at x = 0.
fn rot_img() -> Img {
    Img::from_fn(4, 2, |x, y| {
        if x == 0 && y == 0 {
            [0, 255, 0, 255]
        } else if x < 2 {
            [255, 0, 0, 255]
        } else {
            [0, 0, 255, 255]
        }
    })
}

#[test]
fn display_rotation_makes_the_layer_upright_and_swaps_its_size() {
    let _gpu = gpu();
    let Some((mut c, _)) = headless_compositor(wgpu::Backends::all()) else {
        eprintln!("SKIPPED: no wgpu adapter");
        return;
    };
    let img = rot_img();
    let mut l = img.layer([2.0, 2.0], [1.0, 1.0], 0.0, 1.0);
    // Output 4x4: the 4x2 picture displayed at 90 is 2 wide x 4 tall, centred: columns 1..3 are covered, columns 0 and 3 stay black.
    l.display_rotation = 90;
    let f = c.render_to_rgba8(4, 4, &[l]);
    assert_eq!(px(&f, 4, 0, 1), [0, 0, 0]);
    assert_eq!(px(&f, 4, 3, 1), [0, 0, 0]);
    // Rotated clockwise by 90: the coded left half (red) ends up on top, the right half (blue) on the bottom; the coded top-left marker lands top-right.
    assert_eq!(
        px(&f, 4, 1, 0),
        [255, 0, 0].map(|v| v),
        "top-left of the upright picture"
    );
    assert_eq!(px(&f, 4, 2, 0), [0, 255, 0], "marker moved top-right");
    assert_eq!(px(&f, 4, 1, 3), [0, 0, 255]);
    // 180 and 270 and four quarter turns (360) behave: 360 equals 0.
    let mut a = img.layer([2.0, 1.0], [1.0, 1.0], 0.0, 1.0);
    let base = c.render_to_rgba8(4, 2, &[a]);
    a.display_rotation = 360;
    assert_eq!(c.render_to_rgba8(4, 2, &[a]), base);
    a.display_rotation = 180;
    let r = c.render_to_rgba8(4, 2, &[a]);
    assert_eq!(
        px(&r, 4, 3, 1),
        [0, 255, 0],
        "marker at bottom-right after 180"
    );
    assert_eq!(px(&r, 4, 0, 0), [0, 0, 255]);
}

#[test]
fn resident_layers_and_rendering_into_a_view_match_the_uploaded_readback_exactly() {
    let _gpu = gpu();
    for (name, backend) in BACKENDS {
        let Some((mut c, _)) = headless_compositor(backend) else {
            eprintln!("SKIPPED {name}: no adapter");
            continue;
        };
        let (w, h) = (96u32, 54u32);
        let g = gradient(64, 36);
        let k = checker(32, 32);
        let mk = |g: &Img, k: &Img| -> [Layer<'static>; 2] {
            let base = |i: &Img, center, scale, rotation, opacity| Layer {
                width: i.w,
                height: i.h,
                pixels: Pixels::Resident,
                center,
                scale,
                rotation,
                opacity,
                display_rotation: 0,
                crop: [0.0; 4],
                flip: [false; 2],
                effects: &[],
                transition: None,
                blend: 0,
                depth: 0,
            };
            [
                base(g, [48.0, 27.0], [1.5, 1.5], 0.0, 1.0),
                base(k, [60.0, 30.0], [1.0, 1.0], 0.4, 0.7),
            ]
        };
        // Reference: pixels uploaded by `render` (the export readback path).
        let reference = c.render_to_rgba8(
            w,
            h,
            &[
                g.layer([48.0, 27.0], [1.5, 1.5], 0.0, 1.0),
                k.layer([60.0, 30.0], [1.0, 1.0], 0.4, 0.7),
            ],
        );
        // Resident slots + render into a caller texture (stands in for the canvas surface of the preview).
        c.set_layer_rgba(0, g.w, g.h, &g.rgba);
        c.set_layer_rgba(1, k.w, k.h, &k.rgba);
        let target = c.device().create_texture(&wgpu::TextureDescriptor {
            label: Some("fake surface"),
            size: wgpu::Extent3d {
                width: w,
                height: h,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: app_render::OUTPUT_FORMAT,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
            view_formats: &[],
        });
        let view = target.create_view(&Default::default());
        c.render_to_view(w, h, &mk(&g, &k), &view);
        let bpr = (w * 4).next_multiple_of(wgpu::COPY_BYTES_PER_ROW_ALIGNMENT);
        let buf = c.device().create_buffer(&wgpu::BufferDescriptor {
            label: Some("rb"),
            size: (bpr * h) as u64,
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });
        let mut enc = c.device().create_command_encoder(&Default::default());
        enc.copy_texture_to_buffer(
            target.as_image_copy(),
            wgpu::TexelCopyBufferInfo {
                buffer: &buf,
                layout: wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(bpr),
                    rows_per_image: Some(h),
                },
            },
            wgpu::Extent3d {
                width: w,
                height: h,
                depth_or_array_layers: 1,
            },
        );
        c.queue().submit([enc.finish()]);
        buf.slice(..).map_async(wgpu::MapMode::Read, |r| r.unwrap());
        c.device().poll(wgpu::PollType::Wait).unwrap();
        let data = buf.slice(..).get_mapped_range();
        let mut got = Vec::new();
        for row in data.chunks(bpr as usize).take(h as usize) {
            got.extend_from_slice(&row[..(w * 4) as usize]);
        }
        assert_eq!(
            got, reference,
            "{name}: view path and readback path must be identical"
        );
    }
}

// ---- M2-024: crop, flip and the picture-in-picture matrix ------------------------------------------------------------------------------

#[test]
fn crop_keeps_the_visible_part_in_place_and_flip_mirrors_before_the_crop() {
    let _gpu = gpu();
    let Some((mut c, _)) = headless_compositor(wgpu::Backends::all()) else {
        eprintln!("SKIPPED: no wgpu adapter");
        return;
    };
    let img = rot_img(); // 4x2: left half red, right half blue, green marker at (0, 0)
    let mut l = img.layer([2.0, 1.0], [1.0, 1.0], 0.0, 1.0);
    // Crop the left half away: blue stays where it was (columns 2..4), the rest is black.
    l.crop = [0.5, 0.0, 0.0, 0.0];
    let f = c.render_to_rgba8(4, 2, &[l]);
    assert_eq!(px(&f, 4, 0, 0), [0, 0, 0]);
    assert_eq!(px(&f, 4, 1, 1), [0, 0, 0]);
    assert_eq!(px(&f, 4, 2, 0), [0, 0, 255]);
    assert_eq!(px(&f, 4, 3, 1), [0, 0, 255]);
    // Mirrored: blue | red with the marker top-right; the crop is on screen, so removing the left half now leaves the red (mirrored) half on the right.
    l.crop = [0.0; 4];
    l.flip = [true, false];
    let f = c.render_to_rgba8(4, 2, &[l]);
    assert_eq!(px(&f, 4, 0, 1), [0, 0, 255]);
    assert_eq!(
        px(&f, 4, 3, 0),
        [0, 255, 0],
        "marker moved to the top-right"
    );
    l.crop = [0.5, 0.0, 0.0, 0.0];
    let f = c.render_to_rgba8(4, 2, &[l]);
    assert_eq!(px(&f, 4, 1, 1), [0, 0, 0]);
    assert_eq!(px(&f, 4, 2, 1), [255, 0, 0]);
    // Vertical flip moves the marker to the bottom-left.
    l.crop = [0.0; 4];
    l.flip = [false, true];
    let f = c.render_to_rgba8(4, 2, &[l]);
    assert_eq!(px(&f, 4, 0, 1), [0, 255, 0]);
    assert_eq!(px(&f, 4, 0, 0), [255, 0, 0]);
}

#[test]
fn picture_in_picture_matches_golden_on_every_available_backend() {
    let _gpu = gpu();
    let (base, pip) = (gradient(64, 36), checker(64, 64));
    // A background filling the frame and a rotated, cropped, mirrored, half-transparent inset.
    let mut inset = pip.layer([190.0, 40.0], [1.0, 1.0], 0.35, 0.8);
    inset.crop = [0.1, 0.0, 0.25, 0.15];
    inset.flip = [true, false];
    let scene = [base.layer([128.0, 72.0], [4.0, 4.0], 0.0, 1.0), inset];
    check_golden("pip_crop_flip_rotate", 256, 144, &scene);
}

// ---- Project background (TL-19) ----------------------------------------------------------------------------------------------------------

/// A 16:9 picture on a 9:16 canvas (90 x 160): contain-fit, so it covers the middle band and leaves the top and bottom bands empty.
fn landscape_on_portrait() -> (Img, [f32; 2], [f32; 2]) {
    // Warm left, cool right, bright stripe: something that blurs into a visible, non-uniform backdrop.
    let img = Img::from_fn(64, 36, |x, y| {
        let t = x as f32 / 63.0;
        if (10..14).contains(&(y)) {
            [250, 250, 250, 255]
        } else {
            [
                (230.0 * (1.0 - t)) as u8 + 20,
                80,
                (230.0 * t) as u8 + 20,
                255,
            ]
        }
    });
    (img, [45.0, 80.0], [90.0 / 64.0, 90.0 / 64.0])
}

fn bg(mode: BackgroundMode, colour: [u8; 3], blur: u8) -> Background {
    Background {
        mode,
        colour,
        blur,
        ..Background::default()
    }
}

/// The compositor state for an image background (T3-02): fill and fit are an ordinary bottom layer over black; a blurred image is the bottom
/// layer blurred into the backdrop and not drawn itself.
fn image_bg(fit: ImageFit, blur: u8) -> Background {
    Background {
        mode: if fit == ImageFit::Blur {
            BackgroundMode::Image
        } else {
            BackgroundMode::Black
        },
        blur,
        image_fit: fit,
        ..Background::default()
    }
}

/// A square picture (the "backdrop image" of the image-background tests): a ring of colours with a light centre.
fn backdrop_square() -> Img {
    Img::from_fn(48, 48, |x, y| {
        let (dx, dy) = (x as f32 - 23.5, y as f32 - 23.5);
        let r = (dx * dx + dy * dy).sqrt();
        if r < 8.0 {
            [240, 230, 200, 255]
        } else {
            [(x * 5) as u8 + 10, 140, (y * 5) as u8 + 10, 255]
        }
    })
}

#[test]
fn colour_background_fills_the_uncovered_canvas_exactly_and_leaves_the_layer_alone() {
    let _gpu = gpu();
    let (img, centre, scale) = landscape_on_portrait();
    let layers = [img.layer(centre, scale, 0.0, 1.0)];
    for (_, b) in BACKENDS {
        let Some((mut c, _)) = headless_compositor_with(b, None) else {
            continue;
        };
        c.set_background(Background::default());
        let black = c.render_to_rgba8(90, 160, &layers);
        c.set_background(bg(BackgroundMode::Colour, [200, 40, 90], 50));
        let coloured = c.render_to_rgba8(90, 160, &layers);
        // top and bottom bands: the colour (sRGB-exact through the linear accumulation), the middle band: unchanged
        assert_eq!(px(&coloured, 90, 3, 3), [200, 40, 90]);
        assert_eq!(px(&coloured, 90, 86, 156), [200, 40, 90]);
        assert_eq!(px(&black, 90, 3, 3), [0, 0, 0]);
        for y in 60..100u32 {
            for x in 0..90u32 {
                assert_eq!(px(&coloured, 90, x, y), px(&black, 90, x, y), "({x},{y})");
            }
        }
        // an empty frame is the colour everywhere
        let empty = c.render_to_rgba8(8, 8, &[]);
        assert_eq!(px(&empty, 8, 4, 4), [200, 40, 90]);
    }
}

#[test]
fn blur_background_shows_the_picture_smeared_into_the_empty_bands_and_follows_the_strength() {
    let _gpu = gpu();
    let (img, centre, scale) = landscape_on_portrait();
    let layers = [img.layer(centre, scale, 0.0, 1.0)];
    for (name, b) in BACKENDS {
        let Some((mut c, _)) = headless_compositor_with(b, None) else {
            continue;
        };
        c.set_background(Background::default());
        let black = c.render_to_rgba8(90, 160, &layers);
        c.set_background(bg(BackgroundMode::Blur, [0; 3], 50));
        let f = c.render_to_rgba8(90, 160, &layers);
        let again = c.render_to_rgba8(90, 160, &layers);
        assert_eq!(f, again, "{name}: deterministic");
        // the bands are no longer black and are not flat: the left is warmer than the right (the picture's own gradient)
        let (tl, tr) = (px(&f, 90, 6, 6), px(&f, 90, 83, 6));
        assert!(
            tl.iter().map(|&v| u32::from(v)).sum::<u32>() > 90,
            "{name}: top band is black: {tl:?}"
        );
        assert!(
            tl[0] > tr[0] + 20 && tr[2] > tl[2] + 20,
            "{name}: {tl:?} vs {tr:?}"
        );
        // the picture itself is drawn on top, untouched
        for y in 60..100u32 {
            for x in 0..90u32 {
                assert_eq!(px(&f, 90, x, y), px(&black, 90, x, y), "({x},{y})");
            }
        }
        // a stronger blur is smoother: less change between neighbouring columns across the brightest stripe's row
        let rough = |frame: &[u8]| -> u32 {
            (0..89u32)
                .map(|x| {
                    let (a, b) = (px(frame, 90, x, 40), px(frame, 90, x + 1, 40));
                    u32::from(a[0].abs_diff(b[0]))
                })
                .sum()
        };
        c.set_background(bg(BackgroundMode::Blur, [0; 3], 100));
        let strong = c.render_to_rgba8(90, 160, &layers);
        assert!(
            rough(&strong) <= rough(&f) + 4,
            "{name}: stronger blur is not smoother"
        );
    }
}

#[test]
fn blur_is_skipped_when_the_bottom_layer_already_fills_the_canvas_and_ignores_the_layers_animation()
{
    let _gpu = gpu();
    let full = gradient(64, 36);
    let covering = [full.layer([128.0, 72.0], [4.0, 4.0], 0.0, 1.0)];
    let (img, _, _) = landscape_on_portrait();
    let (small_a, small_b) = (
        [img.layer([45.0, 80.0], [0.5, 0.5], 0.0, 1.0)],
        [img.layer([60.0, 120.0], [0.5, 0.5], 0.0, 1.0)],
    );
    for (_, b) in BACKENDS {
        let Some((mut c, _)) = headless_compositor_with(b, None) else {
            continue;
        };
        c.set_background(Background::default());
        let black = c.render_to_rgba8(256, 144, &covering);
        c.set_background(bg(BackgroundMode::Blur, [0; 3], 50));
        assert_eq!(
            c.render_to_rgba8(256, 144, &covering),
            black,
            "nothing to show behind a covering layer"
        );
        // the backdrop does not move with the layer: a corner far from both placements is the same
        let (a, bb) = (
            c.render_to_rgba8(90, 160, &small_a),
            c.render_to_rgba8(90, 160, &small_b),
        );
        assert_eq!(px(&a, 90, 2, 2), px(&bb, 90, 2, 2));
        assert_eq!(px(&a, 90, 87, 157), px(&bb, 90, 87, 157));
    }
}

#[test]
fn blur_background_matches_golden_on_every_available_backend() {
    let _gpu = gpu();
    let (img, centre, scale) = landscape_on_portrait();
    let layers = [img.layer(centre, scale, 0.0, 1.0)];
    check_golden_with(
        "background_blur_9x16",
        90,
        160,
        &layers,
        bg(BackgroundMode::Blur, [0; 3], 50),
    );
}

#[test]
fn colour_background_matches_golden_on_every_available_backend() {
    let _gpu = gpu();
    let (img, centre, scale) = landscape_on_portrait();
    let layers = [img.layer(centre, scale, 0.0, 0.8)];
    check_golden_with(
        "background_colour_9x16",
        90,
        160,
        &layers,
        bg(BackgroundMode::Colour, [24, 130, 200], 50),
    );
}

// ---- Image background (T3-02): the picture is the bottom layer, placed like a clip (cover / contain) or blurred ---------------------------

#[test]
fn image_background_fill_fit_and_blurred_match_goldens_on_every_available_backend() {
    let _gpu = gpu();
    let (clip, centre, scale) = landscape_on_portrait();
    let sq = backdrop_square();
    // cover-fit on 90 x 160: 160 / 48; contain-fit: 90 / 48
    let cover = sq.layer([45.0, 80.0], [160.0 / 48.0, 160.0 / 48.0], 0.0, 1.0);
    let contain = sq.layer([45.0, 80.0], [90.0 / 48.0, 90.0 / 48.0], 0.0, 1.0);
    let on_top = clip.layer(centre, scale, 0.0, 1.0);
    check_golden_with(
        "background_image_fill_9x16",
        90,
        160,
        &[cover, on_top],
        image_bg(ImageFit::Fill, 50),
    );
    check_golden_with(
        "background_image_fit_9x16",
        90,
        160,
        &[contain, on_top],
        image_bg(ImageFit::Fit, 50),
    );
    check_golden_with(
        "background_image_blur_9x16",
        90,
        160,
        &[cover, on_top],
        image_bg(ImageFit::Blur, 50),
    );
}

#[test]
fn a_blurred_image_background_is_blurred_never_drawn_sharp_and_leaves_the_clip_alone() {
    let _gpu = gpu();
    let (clip, centre, scale) = landscape_on_portrait();
    let sq = backdrop_square();
    let cover = sq.layer([45.0, 80.0], [160.0 / 48.0, 160.0 / 48.0], 0.0, 1.0);
    let on_top = clip.layer(centre, scale, 0.0, 1.0);
    for (name, b) in BACKENDS {
        let Some((mut c, _)) = headless_compositor_with(b, None) else {
            continue;
        };
        c.set_background(Background::default());
        let plain = c.render_to_rgba8(90, 160, &[on_top]);
        let sharp = c.render_to_rgba8(90, 160, &[cover, on_top]);
        c.set_background(image_bg(ImageFit::Blur, 50));
        let f = c.render_to_rgba8(90, 160, &[cover, on_top]);
        assert_eq!(
            f,
            c.render_to_rgba8(90, 160, &[cover, on_top]),
            "{name}: deterministic"
        );
        // the clip on top is untouched
        for y in 60..100u32 {
            for x in 0..90u32 {
                assert_eq!(px(&f, 90, x, y), px(&plain, 90, x, y), "{name} ({x},{y})");
            }
        }
        // the bands show the picture, lit, but not the sharp picture
        // the largest jump between neighbouring pixels of a row (the sharp picture's light centre has a hard edge)
        let rough = |frame: &[u8], y: u32| -> u32 {
            (0..89u32)
                .map(|x| {
                    let (a, b) = (px(frame, 90, x, y), px(frame, 90, x + 1, y));
                    (0..3).map(|i| u32::from(a[i].abs_diff(b[i]))).sum::<u32>()
                })
                .max()
                .unwrap_or(0)
        };
        assert!(
            px(&f, 90, 45, 20)
                .iter()
                .map(|&v| u32::from(v))
                .sum::<u32>()
                > 90,
            "{name}: band is black"
        );
        assert_ne!(
            px(&f, 90, 45, 20),
            px(&sharp, 90, 45, 20),
            "{name}: not blurred"
        );
        // with only the backdrop it is all blur (the hard edge of its light centre is gone); without a picture (missing media: the host passes
        // none) only black is left
        c.set_background(Background::default());
        let sharp_only = c.render_to_rgba8(90, 160, &[cover]);
        c.set_background(image_bg(ImageFit::Blur, 50));
        let only = c.render_to_rgba8(90, 160, &[cover]);
        assert!(
            px(&only, 90, 45, 80)
                .iter()
                .map(|&v| u32::from(v))
                .sum::<u32>()
                > 90
        );
        assert!(
            rough(&sharp_only, 80) > 90 && rough(&only, 80) < 40,
            "{name}: the backdrop is drawn sharp: {} vs {}",
            rough(&only, 80),
            rough(&sharp_only, 80)
        );
        let none = c.render_to_rgba8(90, 160, &[]);
        assert!(
            none.chunks(4).all(|p| p[..3] == [0, 0, 0]),
            "{name}: no layers = black"
        );
    }
}

#[test]
fn blur_background_is_the_same_picture_at_the_preview_size_and_at_the_export_size() {
    let _gpu = gpu();
    let (img, centre, scale) = landscape_on_portrait();
    for (name, b) in BACKENDS {
        let Some((mut c, _)) = headless_compositor_with(b, None) else {
            continue;
        };
        c.set_background(bg(BackgroundMode::Blur, [0; 3], 50));
        let small = c.render_to_rgba8(90, 160, &[img.layer(centre, scale, 0.0, 1.0)]);
        let big = c.render_to_rgba8(
            360,
            640,
            &[img.layer(
                [centre[0] * 4.0, centre[1] * 4.0],
                [scale[0] * 4.0, scale[1] * 4.0],
                0.0,
                1.0,
            )],
        );
        // average the big frame 4 x 4 down to the small one's size and compare (a different size samples the picture differently: allow a few codes)
        let mut worst = 0u8;
        // only the empty bands (the picture itself has hard edges that a different size samples differently)
        for y in (0..50u32).chain(112..160) {
            for x in 0..90u32 {
                for ch in 0..3usize {
                    let mut sum = 0u32;
                    for dy in 0..4 {
                        for dx in 0..4 {
                            sum += u32::from(
                                big[(((y * 4 + dy) * 360 + x * 4 + dx) * 4) as usize + ch],
                            );
                        }
                    }
                    let v = (sum / 16) as u8;
                    worst = worst.max(v.abs_diff(small[((y * 90 + x) * 4) as usize + ch]));
                }
            }
        }
        eprintln!("[{name}] blur at 90x160 vs 360x640, worst channel difference: {worst}");
        assert!(
            worst <= 6,
            "{name}: the blur differs between sizes by {worst}"
        );
    }
}

/// Frame cost of the blurred background (measurement, not a gate): `cargo test -p app-render --test golden --release blur_background_cost -- --ignored --nocapture`.
/// One 1080p layer on a 1080x1920 canvas (the case that shows the blur: a landscape clip on a vertical canvas), GPU work only (waits for the queue, no readback).
/// A software rasteriser in a container is far slower than a laptop GPU: it bounds the cost from above and shows the blur's share.
#[test]
#[ignore]
fn blur_background_cost() {
    let _gpu = gpu();
    let img = gradient(1920, 1080);
    for (name, b) in BACKENDS {
        let Some((mut c, info)) = headless_compositor_with(b, None) else {
            continue;
        };
        let clip = img.layer([540.0, 960.0], [0.5625, 0.5625], 0.0, 1.0);
        // T3-02: an image background is one more layer, the same 1080p picture cover-fit (fill) or blurred into the backdrop.
        let backdrop = img.layer([540.0, 960.0], [1920.0 / 1080.0, 1920.0 / 1080.0], 0.0, 1.0);
        let mut run = |b: Background, layers: &[Layer]| -> f64 {
            c.set_background(b);
            for _ in 0..3 {
                c.render(1080, 1920, layers);
            }
            let n = 20;
            let t0 = std::time::Instant::now();
            for _ in 0..n {
                c.render(1080, 1920, layers);
                c.device().poll(wgpu::PollType::Wait).ok();
            }
            t0.elapsed().as_secs_f64() * 1000.0 / n as f64
        };
        let one = [clip];
        let two = [backdrop, clip];
        let black = run(bg(BackgroundMode::Black, [30, 60, 90], 50), &one);
        let colour = run(bg(BackgroundMode::Colour, [30, 60, 90], 50), &one);
        let blur = run(bg(BackgroundMode::Blur, [30, 60, 90], 50), &one);
        let fill = run(image_bg(ImageFit::Fill, 50), &two);
        let image_blur = run(image_bg(ImageFit::Blur, 50), &two);
        eprintln!(
            "[{name}] {} 1 layer 1080x1920: black {black:.2} ms, colour {colour:.2} ms, blur {blur:.2} ms (+{:.2} ms), image fill {fill:.2} ms (+{:.2} ms vs colour), image blurred {image_blur:.2} ms (+{:.2} ms vs colour)",
            info.name,
            blur - black,
            fill - colour,
            image_blur - colour
        );
    }
}

/// M3 W1-05: a still title is uploaded once per change, not once per frame. The flow `crates/wasm` follows: `layer_holds` -> draw resident,
/// else `set_layer_rgba_tagged`. A video frame under it is uploaded every frame as before; the pixels equal an every-frame upload.
#[test]
fn a_tagged_layer_is_uploaded_once_while_unchanged_and_again_when_it_changes_or_moves() {
    let _gpu = gpu();
    for (name, backend) in BACKENDS {
        let Some((mut c, _)) = headless_compositor(backend) else {
            eprintln!("SKIPPED {name}: no adapter");
            continue;
        };
        let (w, h) = (96u32, 54u32);
        let video = gradient(96, 54);
        let title = checker(32, 32);
        let other = gradient(32, 32);
        let resident = |i: &Img, center: [f32; 2]| Layer {
            pixels: Pixels::Resident,
            effects: &[],
            ..i.layer(center, [1.0, 1.0], 0.0, 0.8)
        };
        // Every frame: the video in slot 0 (uploaded), then the title in slot 1 (uploaded only when the slot does not hold `tag`).
        let frame = |c: &mut app_render::Compositor, t: &Img, tag: u64| -> Vec<u8> {
            if !c.layer_holds(1, t.w, t.h, tag) {
                c.set_layer_rgba_tagged(1, t.w, t.h, &t.rgba, tag);
            }
            c.render_to_rgba8(
                w,
                h,
                &[
                    video.layer([48.0, 27.0], [1.0, 1.0], 0.0, 1.0),
                    resident(t, [40.0, 30.0]),
                ],
            )
        };
        let reference = c.render_to_rgba8(
            w,
            h,
            &[
                video.layer([48.0, 27.0], [1.0, 1.0], 0.0, 1.0),
                title.layer([40.0, 30.0], [1.0, 1.0], 0.0, 0.8),
            ],
        );
        let start = c.upload_count();
        for _ in 0..60 {
            assert_eq!(
                frame(&mut c, &title, 7),
                reference,
                "{name}: same pixels as uploading every frame"
            );
        }
        assert_eq!(
            c.upload_count() - start,
            60 + 1,
            "{name}: 60 video uploads + the title once"
        );

        // A changed title (a new tag) is uploaded once more, then stays.
        let start = c.upload_count();
        for _ in 0..10 {
            frame(&mut c, &title, 8);
        }
        assert_eq!(
            c.upload_count() - start,
            10 + 1,
            "{name}: changed title uploaded once"
        );

        // Anything else written into the slot forgets the tag: the next frame with the title uploads it again.
        c.set_layer_rgba(1, other.w, other.h, &other.rgba);
        assert!(
            !c.layer_holds(1, title.w, title.h, 8),
            "{name}: an untagged write clears the tag"
        );
        let start = c.upload_count();
        assert_eq!(
            frame(&mut c, &title, 8),
            reference,
            "{name}: the title is back, not the other picture"
        );
        assert_eq!(
            c.upload_count() - start,
            2,
            "{name}: the video and the title uploaded again"
        );
        // Another slot, another size or tag 0 never counts as held.
        assert!(!c.layer_holds(0, title.w, title.h, 8));
        assert!(!c.layer_holds(1, title.w + 1, title.h, 8));
        assert!(!c.layer_holds(1, title.w, title.h, 0));
        assert!(!c.layer_holds(9, title.w, title.h, 8));
    }
}
