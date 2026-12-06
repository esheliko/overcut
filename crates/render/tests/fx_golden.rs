//! EF-20 golden frames (ADR 0022): every effect's scenes (`crates/fx/effects/<name>/golden.json`, PNGs in its `golden/` folder; output size,
//! tolerance and shared inputs in `tests/golden/fx_setup.json`) rendered on every native backend that has an adapter here (Vulkan, GL = the GLES
//! path WebGL2 uses) and compared at 2/255 per channel. `tests/smoke/fx-golden.spec.ts` renders the same scenes against the same PNGs in Chromium
//! on WebGL2 and WebGPU, so one set of goldens holds every backend to the same pixels. Every built-in must appear in at least one scene.
//! Regenerate goldens and inputs: `UPDATE_GOLDENS=1 cargo test -p app-render --test fx_golden` (first available backend).
#![cfg(not(target_arch = "wasm32"))]

use app_render::{headless_compositor, Compositor, FxUse, Layer, LutHandle, Pixels};
use serde_json::Value;
use std::path::PathBuf;

fn gpu() -> std::sync::MutexGuard<'static, ()> {
    static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    LOCK.lock().unwrap_or_else(|e| e.into_inner())
}

const BACKENDS: [(&str, wgpu::Backends); 2] = [
    ("vulkan", wgpu::Backends::VULKAN),
    ("gl", wgpu::Backends::GL),
];

/// An input picture: width, height, RGBA8 (sRGB, straight alpha).
type Pic = (u32, u32, Vec<u8>);

fn dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/golden")
}
fn read_png(p: &PathBuf) -> Pic {
    let d = png::Decoder::new(std::io::BufReader::new(
        std::fs::File::open(p)
            .unwrap_or_else(|_| panic!("{p:?} missing: run with UPDATE_GOLDENS=1")),
    ));
    let mut r = d.read_info().unwrap();
    let mut b = vec![0; r.output_buffer_size().unwrap()];
    let i = r.next_frame(&mut b).unwrap();
    b.truncate(i.buffer_size());
    (i.width, i.height, b)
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

/// The inputs, made here so they can be regenerated; stored as PNG so the browser test reads the very same bytes.
fn make_input(name: &str) -> Pic {
    let mut v = Vec::new();
    let (w, h) = match name {
        "photo" => (128, 72),
        "tiles" => (128, 72),
        _ => (64, 64),
    };
    for y in 0..h {
        for x in 0..w {
            let (fx, fy) = (x as f32 / (w - 1) as f32, y as f32 / (h - 1) as f32);
            let px = match name {
                // smooth, photo-like: warm-to-cool gradient with soft bands
                "photo" => {
                    let band = ((fx * 9.0 + fy * 4.0).sin() * 0.5 + 0.5) * 60.0;
                    [
                        (40.0 + 180.0 * fx + band * 0.3) as u8,
                        (60.0 + 120.0 * fy + band) as u8,
                        (200.0 - 150.0 * fx) as u8,
                        255,
                    ]
                }
                // hard edges: 16 px tiles in four colours
                "tiles" => {
                    let c = [[230, 60, 50], [40, 170, 90], [50, 90, 220], [240, 220, 60]]
                        [((x / 16) + 2 * ((y / 16) % 2)) as usize % 4];
                    [c[0], c[1], c[2], 255]
                }
                // a soft-edged disc with soft stripes, transparent around it (a title-like layer). Soft on purpose: this layer is rotated and
                // resampled twice, and hard edges under fractional resampling differ by texture-filter precision between GPU implementations
                // (up to 8/255 SwiftShader vs llvmpipe, measured), which is not what this test is about (ADR 0022).
                _ => {
                    let d = ((fx - 0.5).powi(2) + (fy - 0.5).powi(2)).sqrt() * 2.0;
                    let a = ((1.0 - d) * 4.0).clamp(0.0, 1.0);
                    let s = 0.5 + 0.5 * (x as f32 * std::f32::consts::TAU / 12.0).sin();
                    let mix = |p: f32, q: f32| (p + (q - p) * s).round() as u8;
                    [
                        mix(250.0, 250.0),
                        mix(120.0, 250.0),
                        mix(20.0, 250.0),
                        (a * 255.0).round() as u8,
                    ]
                }
            };
            v.extend_from_slice(&px);
        }
    }
    (w, h, v)
}

struct Scenes {
    width: u32,
    height: u32,
    tol: u8,
    inputs: Vec<(String, Pic)>,
    /// Each scene with the folder its golden PNG lives in.
    scenes: Vec<(PathBuf, Value)>,
}

fn effects_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../fx/effects")
}

fn scenes() -> Scenes {
    let j: Value =
        serde_json::from_str(&std::fs::read_to_string(dir().join("fx_setup.json")).unwrap())
            .unwrap();
    let update = std::env::var("UPDATE_GOLDENS").is_ok();
    let inputs = j["inputs"]
        .as_object()
        .unwrap()
        .iter()
        .map(|(name, file)| {
            let p = dir().join(file.as_str().unwrap());
            if update {
                let (w, h, px) = make_input(name);
                write_png(&p, w, h, &px);
            }
            (name.clone(), read_png(&p))
        })
        .collect();
    Scenes {
        width: j["width"].as_u64().unwrap() as u32,
        height: j["height"].as_u64().unwrap() as u32,
        tol: j["tolerance"].as_u64().unwrap() as u8,
        inputs,
        scenes: effect_scenes(),
    }
}

fn effect_scenes() -> Vec<(PathBuf, Value)> {
    let mut folders: Vec<PathBuf> = std::fs::read_dir(effects_dir())
        .unwrap()
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.join("golden.json").is_file())
        .collect();
    folders.sort();
    folders
        .into_iter()
        .flat_map(|f| {
            let j: Value =
                serde_json::from_str(&std::fs::read_to_string(f.join("golden.json")).unwrap())
                    .unwrap();
            let golden = f.join("golden");
            j["scenes"]
                .as_array()
                .unwrap()
                .iter()
                .map(|s| (golden.clone(), s.clone()))
                .collect::<Vec<_>>()
        })
        .collect()
}

#[test]
fn every_builtin_has_a_golden_scene() {
    let used: Vec<String> = effect_scenes()
        .iter()
        .flat_map(|(_, s)| s["layers"].as_array().unwrap().clone())
        .flat_map(|l| {
            let mut ids: Vec<String> = l["effects"]
                .as_array()
                .map(|a| {
                    a.iter()
                        .map(|e| e["id"].as_str().unwrap().to_string())
                        .collect()
                })
                .unwrap_or_default();
            if let Some(t) = l["transition"]["id"].as_str() {
                ids.push(t.to_string());
            }
            ids
        })
        .collect();
    for e in app_fx::builtins() {
        assert!(
            used.iter().any(|u| u == e.id()),
            "{} has no golden scene (crates/fx/effects/<name>/golden.json)",
            e.id()
        );
    }
}

fn f32s(v: &Value) -> Vec<f32> {
    v.as_array()
        .map(|a| a.iter().map(|x| x.as_f64().unwrap() as f32).collect())
        .unwrap_or_default()
}

/// LUTs a compositor has been given, by file (uploaded once, like the app does: a steady-state frame uploads nothing).
type Luts = Vec<(PathBuf, LutHandle)>;

/// One effect use from the scene JSON, through the engine path: built-in lookup, registration, parameter packing, and for `"lut": "<file>"` (a
/// .cube in the scene's golden folder) the parsed LUT.
fn fx_use(c: &mut Compositor, luts: &mut Luts, folder: &std::path::Path, v: &Value) -> FxUse {
    let e = app_fx::builtin(v["id"].as_str().unwrap()).expect("built-in effect");
    let h = c.register_effect(e);
    let vals: Vec<f64> = v["params"]
        .as_array()
        .map(|a| a.iter().map(|x| x.as_f64().unwrap()).collect())
        .unwrap_or_default();
    let mut p = [0f32; app_fx::PARAM_FLOATS];
    e.pack_params(&vals, &mut p);
    let lut = v["lut"].as_str().map(|f| {
        let path = folder.join(f);
        if let Some((_, h)) = luts.iter().find(|(p, _)| *p == path) {
            return *h;
        }
        let text = std::fs::read_to_string(&path).unwrap_or_else(|_| panic!("{path:?}"));
        let h = c.create_lut(&app_fx::parse_cube(&text).unwrap());
        luts.push((path, h));
        h
    });
    FxUse {
        fx: h,
        params: p,
        time: 0.0,
        progress: v["progress"].as_f64().unwrap_or(0.0) as f32,
        lut,
    }
}

fn render_scene(
    c: &mut Compositor,
    luts: &mut Luts,
    s: &Scenes,
    folder: &std::path::Path,
    scene: &Value,
) -> Vec<u8> {
    let ls = scene["layers"].as_array().unwrap();
    let effects: Vec<Vec<FxUse>> = ls
        .iter()
        .map(|l| {
            l["effects"]
                .as_array()
                .map(|a| a.iter().map(|e| fx_use(c, luts, folder, e)).collect())
                .unwrap_or_default()
        })
        .collect();
    let transitions: Vec<Option<FxUse>> = ls
        .iter()
        .map(|l| (!l["transition"].is_null()).then(|| fx_use(c, luts, folder, &l["transition"])))
        .collect();
    let layers: Vec<Layer> = ls
        .iter()
        .enumerate()
        .map(|(i, l)| {
            // `"kind": "adjust"` (an adjustment layer) and `"kind": "group"` (a nested clip's picture: the deeper layers before it) have no
            // input; their size is the scene's (M4 T2-03).
            let (w, h, pixels) = match l["kind"].as_str() {
                Some("adjust") => (s.width, s.height, Pixels::Accumulation),
                Some("group") => (s.width, s.height, Pixels::Group),
                _ => {
                    let (_, (w, h, px)) = s
                        .inputs
                        .iter()
                        .find(|(n, _)| n == l["input"].as_str().unwrap())
                        .unwrap();
                    (*w, *h, Pixels::Rgba8Srgb(px))
                }
            };
            let center = f32s(&l["center"]);
            let scale = f32s(&l["scale"]);
            let center = if center.len() == 2 {
                [center[0], center[1]]
            } else {
                [s.width as f32 / 2.0, s.height as f32 / 2.0]
            };
            let scale = if scale.len() == 2 {
                [scale[0], scale[1]]
            } else {
                [1.0, 1.0]
            };
            Layer {
                width: w,
                height: h,
                pixels,
                center,
                scale,
                rotation: l["rotation"].as_f64().unwrap_or(0.0) as f32,
                opacity: l["opacity"].as_f64().unwrap_or(1.0) as f32,
                display_rotation: 0,
                crop: [0.0; 4],
                flip: [false; 2],
                effects: &effects[i],
                transition: transitions[i],
                blend: match l["blend"].as_str().unwrap_or("normal") {
                    "multiply" => 1,
                    "screen" => 2,
                    "overlay" => 3,
                    "darken" => 4,
                    "lighten" => 5,
                    "add" => 6,
                    "soft_light" => 7,
                    "difference" => 8,
                    _ => 0,
                },
                depth: l["depth"].as_u64().unwrap_or(0) as u8,
            }
        })
        .collect();
    c.render_to_rgba8(s.width, s.height, &layers)
}

#[test]
fn effect_scenes_match_goldens_on_every_available_backend() {
    let _gpu = gpu();
    let s = scenes();
    let mut ran = 0;
    for (name, backend) in BACKENDS {
        let Some((mut c, info)) = headless_compositor(backend) else {
            eprintln!("SKIPPED {name}: no adapter");
            continue;
        };
        let mut luts = Luts::new();
        for (folder, scene) in &s.scenes {
            let sname = scene["name"].as_str().unwrap();
            let got = render_scene(&mut c, &mut luts, &s, folder, scene);
            let p = folder.join(format!("{sname}.png"));
            if std::env::var("UPDATE_GOLDENS").is_ok() && ran == 0 {
                let _ = std::fs::create_dir_all(folder);
                write_png(&p, s.width, s.height, &got);
            }
            let (_, _, want) = read_png(&p);
            let d = max_diff(&got, &want);
            eprintln!(
                "{sname} on {name} ({}, accum {:?}): max diff {d}",
                info.name,
                c.accum_format()
            );
            if d > s.tol {
                write_png(
                    &std::env::temp_dir().join(format!("{sname}-{name}.png")),
                    s.width,
                    s.height,
                    &got,
                );
            }
            assert!(d <= s.tol, "{sname} on {name}: max diff {d} > {}", s.tol);
        }
        ran += 1;
    }
}

fn plain(
    c: &mut Compositor,
    img: &Pic,
    effects: &[FxUse],
    crop: [f32; 4],
    flip: [bool; 2],
) -> Vec<u8> {
    let l = Layer {
        width: img.0,
        height: img.1,
        pixels: Pixels::Rgba8Srgb(&img.2),
        center: [80.0, 45.0],
        scale: [1.25, 1.25],
        rotation: 0.0,
        opacity: 0.8,
        display_rotation: 0,
        crop,
        flip,
        effects,
        transition: None,
        blend: 0,
        depth: 0,
    };
    c.render_to_rgba8(160, 90, &[l])
}

#[test]
fn an_effect_that_changes_nothing_leaves_an_aligned_layer_as_it_was_with_crop_and_mirror() {
    // The chain draws the upright, cropped, mirrored picture at its on-screen size and places it 1:1, so a no-op effect is invisible.
    let _gpu = gpu();
    let photo = make_input("photo");
    for (name, backend) in BACKENDS {
        let Some((mut c, _)) = headless_compositor(backend) else {
            continue;
        };
        let v = app_fx::builtin("overcut.vignette").unwrap();
        let h = c.register_effect(v);
        let mut p = [0f32; app_fx::PARAM_FLOATS];
        v.pack_params(&[0.0], &mut p); // amount 0
        let noop = [FxUse::new(h, p)];
        for (crop, flip) in [
            ([0.0; 4], [false; 2]),
            ([0.1, 0.2, 0.25, 0.0], [true, false]),
        ] {
            let direct = plain(&mut c, &photo, &[], crop, flip);
            let through = plain(&mut c, &photo, &noop, crop, flip);
            assert!(
                max_diff(&direct, &through) <= 1,
                "{name} crop {crop:?}: {}",
                max_diff(&direct, &through)
            );
        }
    }
}

fn full(img: &Pic) -> Layer<'_> {
    Layer {
        width: img.0,
        height: img.1,
        pixels: Pixels::Rgba8Srgb(&img.2),
        center: [80.0, 45.0],
        scale: [1.25, 1.25],
        rotation: 0.0,
        opacity: 1.0,
        display_rotation: 0,
        crop: [0.0; 4],
        flip: [false; 2],
        effects: &[],
        transition: None,
        blend: 0,
        depth: 0,
    }
}

#[test]
fn a_transition_at_0_and_1_is_exactly_the_outgoing_and_incoming_picture() {
    let _gpu = gpu();
    let (a, b) = (make_input("photo"), make_input("tiles"));
    for (name, backend) in BACKENDS {
        let Some((mut c, _)) = headless_compositor(backend) else {
            continue;
        };
        let wipe = app_fx::builtin("overcut.wipe").unwrap();
        let h = c.register_effect(wipe);
        let mut p = [0f32; app_fx::PARAM_FLOATS];
        wipe.pack_params(&[33.0, 0.2], &mut p);
        for (progress, alone) in [(0.0f32, &a), (1.0, &b)] {
            let t = FxUse {
                progress,
                ..FxUse::new(h, p)
            };
            let l = full;
            let with = c.render_to_rgba8(
                160,
                90,
                &[
                    l(&a),
                    Layer {
                        transition: Some(t),
                        ..l(&b)
                    },
                ],
            );
            let want = c.render_to_rgba8(160, 90, &[l(alone)]);
            assert!(
                max_diff(&with, &want) <= 1,
                "{name} progress {progress}: {}",
                max_diff(&with, &want)
            );
        }
    }
}

#[test]
fn steady_state_frames_with_effects_and_a_transition_create_no_gpu_objects() {
    let _gpu = gpu();
    let s = scenes();
    for (name, backend) in BACKENDS {
        let Some((mut c, _)) = headless_compositor(backend) else {
            continue;
        };
        let mut luts = Luts::new();
        for (folder, scene) in &s.scenes {
            render_scene(&mut c, &mut luts, &s, folder, scene);
            let before = c.alloc_stats();
            let pipes = c.effect_count();
            for _ in 0..3 {
                render_scene(&mut c, &mut luts, &s, folder, scene);
            }
            assert_eq!(c.alloc_stats(), before, "{name} {}", scene["name"]);
            assert_eq!(c.effect_count(), pipes, "{name}: an effect compiled twice");
        }
    }
}

/// Cost of an effect pass (not a budget: software rasteriser). `cargo test -p app-render --release --test fx_golden -- --ignored --nocapture`.
#[test]
#[ignore]
fn effect_pass_cost_at_1080p() {
    let _gpu = gpu();
    let photo = make_input("photo");
    for (name, backend) in BACKENDS {
        let Some((mut c, info)) = headless_compositor(backend) else {
            continue;
        };
        let v = app_fx::builtin("overcut.vignette").unwrap();
        let r = app_fx::builtin("overcut.rgb-split").unwrap();
        let (hv, hr) = (c.register_effect(v), c.register_effect(r));
        let mut pv = [0f32; app_fx::PARAM_FLOATS];
        let mut pr = [0f32; app_fx::PARAM_FLOATS];
        v.pack_params(&[], &mut pv);
        r.pack_params(&[], &mut pr);
        let four = [
            FxUse::new(hv, pv),
            FxUse::new(hr, pr),
            FxUse::new(hv, pv),
            FxUse::new(hr, pr),
        ];
        // format 2: the three-pass blur (two passes at half size) and a 33-cube LUT
        let blur = app_fx::builtin("overcut.blur-gaussian").unwrap();
        let lut = app_fx::builtin("overcut.lut").unwrap();
        let (hb, hl) = (c.register_effect(blur), c.register_effect(lut));
        let (mut pb, mut pl) = ([0f32; app_fx::PARAM_FLOATS], [0f32; app_fx::PARAM_FLOATS]);
        blur.pack_params(&[0.05], &mut pb);
        lut.pack_params(&[], &mut pl);
        let cube = c.create_lut(&app_fx::Lut::identity(3, 33).unwrap());
        let blur_fx = [FxUse::new(hb, pb)];
        // masks (M4 T2-02): a feathered ellipse, and a ten-corner star
        let shape = app_fx::builtin("overcut.mask-shape").unwrap();
        let polygon = app_fx::builtin("overcut.mask-polygon").unwrap();
        let (hs, hp) = (c.register_effect(shape), c.register_effect(polygon));
        let (mut ps, mut pp) = ([0f32; app_fx::PARAM_FLOATS], [0f32; app_fx::PARAM_FLOATS]);
        shape.pack_params(&[1.0, 0.5, 0.5, 0.6, 0.6, 20.0, 0.05, 0.0, 1.0], &mut ps);
        let star: Vec<f64> = (0..10)
            .flat_map(|i| {
                let r = if i % 2 == 0 { 0.5 } else { 0.21 };
                let a = -std::f64::consts::FRAC_PI_2 + f64::from(i) * std::f64::consts::PI / 5.0;
                [r * a.cos(), r * a.sin()]
            })
            .collect();
        let mut pv = vec![0.5, 0.5, 0.8, 0.8, 0.0, 0.03, 0.0, 1.0];
        pv.extend(star);
        polygon.pack_params(&pv, &mut pp);
        let mask_fx = [FxUse::new(hs, ps)];
        let star_fx = [FxUse::new(hp, pp)];
        let lut_fx = [FxUse {
            lut: Some(cube),
            ..FxUse::new(hl, pl)
        }];
        for (label, fx) in [
            ("0 effects", &four[..0]),
            ("1 effect", &four[..1]),
            ("4 effects", &four[..]),
            ("gaussian blur", &blur_fx[..]),
            ("ellipse mask", &mask_fx[..]),
            ("star mask", &star_fx[..]),
            ("33-cube LUT", &lut_fx[..]),
        ] {
            let l = Layer {
                width: photo.0,
                height: photo.1,
                pixels: Pixels::Resident,
                center: [960.0, 540.0],
                scale: [15.0, 15.0],
                rotation: 0.0,
                opacity: 1.0,
                display_rotation: 0,
                crop: [0.0; 4],
                flip: [false; 2],
                effects: fx,
                transition: None,
                blend: 0,
                depth: 0,
            };
            c.set_layer_rgba(0, photo.0, photo.1, &photo.2);
            c.render_to_rgba8(1920, 1080, &[l]);
            let t = std::time::Instant::now();
            for _ in 0..10 {
                c.render_to_rgba8(1920, 1080, &[l]);
            }
            eprintln!(
                "{name} ({}): {label}: {:.1} ms/frame",
                info.name,
                t.elapsed().as_secs_f64() * 100.0
            );
        }
    }
}

#[test]
fn parameters_reach_the_shader_in_the_right_slots_on_every_backend() {
    // A full-strength red vignette with no inner size: every pixel but the very centre is the colour. Wrong packing or a misread uniform block
    // (the WebGL2 std140 trap of ADR 0022) shows up as the picture or black instead of exact red.
    let _gpu = gpu();
    let photo = make_input("photo");
    for (name, backend) in BACKENDS {
        let Some((mut c, _)) = headless_compositor(backend) else {
            continue;
        };
        let v = app_fx::builtin("overcut.vignette").unwrap();
        let h = c.register_effect(v);
        let mut p = [0f32; app_fx::PARAM_FLOATS];
        v.pack_params(&[1.0, 0.0, 0.01, 0.0, 1.0, 0.0, 0.0, 1.0], &mut p);
        let mut l = full(&photo);
        let fx = [FxUse::new(h, p)];
        l.effects = &fx;
        let out = c.render_to_rgba8(160, 90, &[l]);
        for (x, y) in [(2usize, 2usize), (150, 80), (20, 45)] {
            let i = (y * 160 + x) * 4;
            assert_eq!(&out[i..i + 3], &[255, 0, 0], "{name} at {x},{y}");
        }
    }
}

#[test]
fn an_effect_with_bleed_draws_outside_the_picture() {
    // RGB split declares bleed: its red and blue fringes land outside a white square instead of being cut at the square's edge.
    let _gpu = gpu();
    let white = (20u32, 20u32, vec![255u8; 20 * 20 * 4]);
    for (name, backend) in BACKENDS {
        let Some((mut c, _)) = headless_compositor(backend) else {
            continue;
        };
        let r = app_fx::builtin("overcut.rgb-split").unwrap();
        let h = c.register_effect(r);
        let mut p = [0f32; app_fx::PARAM_FLOATS];
        r.pack_params(&[0.1, 0.0], &mut p); // 2 px at 20 px high, along x
        let fx = [FxUse::new(h, p)];
        let mut l = full(&white);
        l.scale = [1.0, 1.0];
        l.effects = &fx;
        let out = c.render_to_rgba8(160, 90, &[l]);
        let px = |x: usize| &out[(45 * 160 + x) * 4..(45 * 160 + x) * 4 + 3];
        // the square spans x 70..90; red is read from the right (+o), so left of the square there is red, right of it blue
        assert!(px(68)[0] > 200 && px(68)[2] < 30, "{name}: {:?}", px(68));
        assert!(px(91)[2] > 200 && px(91)[0] < 30, "{name}: {:?}", px(91));
        assert_eq!(px(60), &[0, 0, 0], "{name}: nothing beyond the bleed");
    }
}

/// A test-only effect (not a built-in): same format, same checks, same renderer path.
fn test_effect(
    c: &mut Compositor,
    manifest: &str,
    body: &str,
) -> (app_fx::Effect, app_render::FxHandle) {
    let e = app_fx::Effect::new(manifest, body).unwrap();
    let h = c.register_effect(&e);
    (e, h)
}

#[test]
fn a_reduced_scale_pass_reads_back_at_the_same_picture_points() {
    // Format 2: pass 0 writes a function of `uv` at a quarter size, the last pass reads it back with `oc_prev(uv)`. A linear function survives
    // bilinear upsampling exactly, so the result matches drawing it at full size, which it only does if `uv` means the same point at both
    // scales (fragment mapping and `oc_at`). Away from the picture's edge (clamping there is expected).
    let _gpu = gpu();
    let photo = make_input("photo");
    let ramp = "fn ramp(uv: vec2<f32>) -> vec4<f32> { return vec4<f32>(0.2 + 0.6 * uv.x, 0.2 + 0.6 * uv.y, 0.5, 1.0) * oc_src(uv).a; }";
    for (name, backend) in BACKENDS {
        let Some((mut c, _)) = headless_compositor(backend) else {
            continue;
        };
        let (_, two) = test_effect(
            &mut c,
            r#"{"format":2,"id":"test.two","version":"1.0.0","kind":"effect","name":"Two","category":"test","passes":[{"entry":"ramp","scale":0.25},{"entry":"effect"}]}"#,
            &format!("{ramp}\nfn effect(uv: vec2<f32>) -> vec4<f32> {{ return oc_prev(uv); }}"),
        );
        let (_, one) = test_effect(
            &mut c,
            r#"{"format":1,"id":"test.one","version":"1.0.0","kind":"effect","name":"One","category":"test"}"#,
            &format!("{ramp}\nfn effect(uv: vec2<f32>) -> vec4<f32> {{ return ramp(uv); }}"),
        );
        let p = [0f32; app_fx::PARAM_FLOATS];
        let render = |c: &mut Compositor, h| {
            let fx = [FxUse::new(h, p)];
            let mut l = full(&photo);
            l.effects = &fx;
            c.render_to_rgba8(160, 90, &[l])
        };
        let (a, b) = (render(&mut c, two), render(&mut c, one));
        let mut worst = 0u8;
        for y in 8..82 {
            for x in 8..152 {
                let i = (y * 160 + x) * 4;
                worst = worst.max(max_diff(&a[i..i + 4], &b[i..i + 4]));
            }
        }
        assert!(worst <= 1, "{name}: {worst}");
    }
}

#[test]
fn an_identity_lut_changes_nothing_and_a_lut_update_allocates_nothing() {
    let _gpu = gpu();
    let photo = make_input("photo");
    for (name, backend) in BACKENDS {
        let Some((mut c, _)) = headless_compositor(backend) else {
            continue;
        };
        let e = app_fx::builtin("overcut.lut").unwrap();
        let h = c.register_effect(e);
        let mut p = [0f32; app_fx::PARAM_FLOATS];
        e.pack_params(&[1.0], &mut p);
        let plain = c.render_to_rgba8(160, 90, &[full(&photo)]);
        let run = |c: &mut Compositor, lut: Option<LutHandle>| {
            let fx = [FxUse {
                lut,
                ..FxUse::new(h, p)
            }];
            let mut l = full(&photo);
            l.effects = &fx;
            c.render_to_rgba8(160, 90, &[l])
        };
        // no LUT bound, and an identity cube: the picture as it was
        assert!(max_diff(&plain, &run(&mut c, None)) <= 1, "{name}: unbound");
        let id = c.create_lut(&app_fx::Lut::identity(3, 17).unwrap());
        let with_id = run(&mut c, Some(id));
        assert!(
            max_diff(&plain, &with_id) <= 1,
            "{name}: identity {}",
            max_diff(&plain, &with_id)
        );
        // the same handle with other data of the same size: written in place
        let warm = app_fx::parse_cube(include_str!(
            "../../fx/effects/lut/golden/warm-film-17.cube"
        ))
        .unwrap();
        let before = c.alloc_stats();
        c.update_lut(id, &warm);
        let graded = run(&mut c, Some(id));
        assert_eq!(
            c.alloc_stats(),
            before,
            "{name}: an update of the same size creates nothing"
        );
        assert!(
            max_diff(&plain, &graded) > 4,
            "{name}: the new data is used"
        );
        // a 1D LUT on a 3D parameter is ignored (identity), not misread
        let curves = c.create_lut(&app_fx::Lut::identity(1, 4).unwrap());
        c.update_lut(
            curves,
            &app_fx::Lut::new(1, 2, vec![1.0, 1.0, 1.0, 1.0, 0.0, 0.0, 0.0, 0.0]).unwrap(),
        );
        assert!(
            max_diff(&plain, &run(&mut c, Some(curves))) <= 1,
            "{name}: wrong dims"
        );
    }
}

#[test]
fn curves_read_through_a_1d_lut_reach_every_channel() {
    // Four 1D curves (red, green, blue, master), as T1-03 curves will upload them: red inverted, green as is, blue flat at 0.5.
    let _gpu = gpu();
    let white = (20u32, 20u32, vec![255u8; 20 * 20 * 4]);
    for (name, backend) in BACKENDS {
        let Some((mut c, _)) = headless_compositor(backend) else {
            continue;
        };
        let (_, h) = test_effect(
            &mut c,
            r#"{"format":2,"id":"test.curves","version":"1.0.0","kind":"effect","name":"Curves","category":"test","params":[{"id":"curves","name":"C","type":"lut","dims":1,"default":"identity"}]}"#,
            "fn effect(uv: vec2<f32>) -> vec4<f32> { let c = oc_src(uv); return vec4<f32>(oc_lut_1d(c.r).r, oc_lut_1d(c.g).g, oc_lut_1d(c.b).b, 1.0) * c.a; }",
        );
        let n = 1100u32; // more than one texture row (1024 entries a row)
        let data = (0..n)
            .flat_map(|i| {
                let x = i as f32 / (n - 1) as f32;
                [1.0 - x, x, 0.5, x]
            })
            .collect();
        let lut = c.create_lut(&app_fx::Lut::new(1, n, data).unwrap());
        let fx = [FxUse {
            lut: Some(lut),
            ..FxUse::new(h, [0f32; app_fx::PARAM_FLOATS])
        }];
        let mut l = full(&white);
        l.scale = [1.0, 1.0];
        l.effects = &fx;
        let out = c.render_to_rgba8(160, 90, &[l]);
        let i = (45 * 160 + 80) * 4;
        // linear 0.5 is sRGB 188
        let got = &out[i..i + 3];
        assert!(
            got[0] <= 1 && got[1] >= 254 && got[2].abs_diff(188) <= 1,
            "{name}: {got:?}"
        );
    }
}

/// A layer with no picture of its own (M4 T2-03) at the 160 x 90 output: an adjustment layer or a nested clip's group, full size.
fn synthetic(pixels: Pixels<'static>, depth: u8) -> Layer<'static> {
    Layer {
        width: 160,
        height: 90,
        pixels,
        center: [80.0, 45.0],
        scale: [1.0, 1.0],
        rotation: 0.0,
        opacity: 1.0,
        display_rotation: 0,
        crop: [0.0; 4],
        flip: [false; 2],
        effects: &[],
        transition: None,
        blend: 0,
        depth,
    }
}

#[test]
fn a_nested_clip_at_identity_is_its_own_layers_and_an_empty_adjustment_layer_changes_nothing() {
    let _gpu = gpu();
    let (photo, tiles, badge) = (
        make_input("photo"),
        make_input("tiles"),
        make_input("badge"),
    );
    for (name, backend) in BACKENDS {
        let Some((mut c, _)) = headless_compositor(backend) else {
            continue;
        };
        let pip = Layer {
            center: [110.0, 40.0],
            scale: [0.6, 0.6],
            ..full(&badge)
        };
        let direct = c.render_to_rgba8(160, 90, &[full(&tiles), pip]);
        // the badge alone inside a nested clip: transparent around it, so the tiles show through
        let nested = c.render_to_rgba8(
            160,
            90,
            &[
                full(&tiles),
                Layer { depth: 1, ..pip },
                synthetic(Pixels::Group, 0),
            ],
        );
        assert!(
            max_diff(&direct, &nested) <= 1,
            "{name} nested: {}",
            max_diff(&direct, &nested)
        );
        let adjusted = c.render_to_rgba8(
            160,
            90,
            &[full(&tiles), pip, synthetic(Pixels::Accumulation, 0)],
        );
        assert!(
            max_diff(&direct, &adjusted) <= 1,
            "{name} adjust: {}",
            max_diff(&direct, &adjusted)
        );
        // a no-op effect on an adjustment layer: the copy of what is below goes through the chain and back exactly
        let v = app_fx::builtin("overcut.vignette").unwrap();
        let h = c.register_effect(v);
        let mut p = [0f32; app_fx::PARAM_FLOATS];
        v.pack_params(&[0.0], &mut p);
        let noop = [FxUse::new(h, p)];
        let through = c.render_to_rgba8(
            160,
            90,
            &[
                full(&tiles),
                pip,
                Layer {
                    effects: &noop,
                    ..synthetic(Pixels::Accumulation, 0)
                },
            ],
        );
        assert!(
            max_diff(&direct, &through) <= 1,
            "{name} adjust no-op: {}",
            max_diff(&direct, &through)
        );
        // a transition at 0 between two nested clips is exactly the first one
        let wipe = app_fx::builtin("overcut.wipe").unwrap();
        let hw = c.register_effect(wipe);
        let mut pw = [0f32; app_fx::PARAM_FLOATS];
        wipe.pack_params(&[33.0, 0.2], &mut pw);
        let t = FxUse {
            progress: 0.0,
            ..FxUse::new(hw, pw)
        };
        let with = c.render_to_rgba8(
            160,
            90,
            &[
                Layer {
                    depth: 1,
                    ..full(&photo)
                },
                synthetic(Pixels::Group, 0),
                Layer {
                    depth: 1,
                    ..full(&tiles)
                },
                Layer {
                    transition: Some(t),
                    ..synthetic(Pixels::Group, 0)
                },
            ],
        );
        let want = c.render_to_rgba8(160, 90, &[full(&photo)]);
        assert!(
            max_diff(&with, &want) <= 1,
            "{name} nested transition: {}",
            max_diff(&with, &want)
        );
    }
}

/// Cost of an adjustment layer and of a nested clip at 1080p (not a budget: software rasteriser; for `docs/features/nested.md`).
/// `cargo test -p app-render --release --test fx_golden nested_cost -- --ignored --nocapture`.
#[test]
#[ignore]
fn nested_cost_at_1080p() {
    let _gpu = gpu();
    let photo = make_input("photo");
    for (name, backend) in BACKENDS {
        let Some((mut c, info)) = headless_compositor(backend) else {
            continue;
        };
        let v = app_fx::builtin("overcut.vignette").unwrap();
        let hv = c.register_effect(v);
        let mut pv = [0f32; app_fx::PARAM_FLOATS];
        v.pack_params(&[], &mut pv);
        let vig = [FxUse::new(hv, pv)];
        let base = Layer {
            width: photo.0,
            height: photo.1,
            pixels: Pixels::Resident,
            center: [960.0, 540.0],
            scale: [15.0, 15.0],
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
        let full_hd = |pixels, depth, effects| Layer {
            width: 1920,
            height: 1080,
            pixels,
            center: [960.0, 540.0],
            scale: [1.0, 1.0],
            effects,
            depth,
            ..base
        };
        let cases: Vec<(&str, Vec<Layer>)> = vec![
            ("1 picture", vec![base]),
            (
                "picture + vignette on it",
                vec![Layer {
                    effects: &vig,
                    ..base
                }],
            ),
            (
                "picture + adjustment layer (vignette)",
                vec![base, full_hd(Pixels::Accumulation, 0, &vig[..])],
            ),
            (
                "nested clip holding the picture",
                vec![Layer { depth: 1, ..base }, full_hd(Pixels::Group, 0, &[])],
            ),
            (
                "nested clip + vignette",
                vec![
                    Layer { depth: 1, ..base },
                    full_hd(Pixels::Group, 0, &vig[..]),
                ],
            ),
            (
                "3 levels of nested clips",
                vec![
                    Layer { depth: 3, ..base },
                    full_hd(Pixels::Group, 2, &[]),
                    full_hd(Pixels::Group, 1, &[]),
                    full_hd(Pixels::Group, 0, &[]),
                ],
            ),
        ];
        for (label, layers) in &cases {
            for (i, l) in layers.iter().enumerate() {
                if matches!(l.pixels, Pixels::Resident) {
                    c.set_layer_rgba(i, photo.0, photo.1, &photo.2);
                }
            }
            c.render_to_rgba8(1920, 1080, layers);
            let t = std::time::Instant::now();
            for _ in 0..10 {
                c.render_to_rgba8(1920, 1080, layers);
            }
            eprintln!(
                "{name} ({}): {label}: {:.1} ms/frame",
                info.name,
                t.elapsed().as_secs_f64() * 100.0
            );
        }
    }
}
