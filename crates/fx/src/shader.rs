//! The shader half of EF-20: the author writes one WGSL function (`effect` or `transition`) and the host wraps it in a fixed prelude (bindings,
//! parameter block, helpers, vertex stage, fragment entry). The author never declares bindings or entry points, so every effect has the same
//! bind group layout and the renderer needs one pipeline layout for all of them (ADR 0022).
//!
//! Contract (format 1, plus the format 2 additions marked "2"), all colours premultiplied linear light:
//! - effect: `fn effect(uv: vec2<f32>) -> vec4<f32>`; read the input with `oc_src(uv)`.
//! - 2: a multi-pass effect names one function per pass (`passes[k].entry`, same signature); pass `k` reads the input with `oc_src(uv)` and the
//!   previous pass's result with `oc_prev(uv)` (pass 0: the input). A pass may run at a reduced `scale`; `uv` means the same picture point at every
//!   scale, and `oc_frame.scale` says which one this pass runs at.
//! - transition: `fn transition(uv: vec2<f32>, progress: f32) -> vec4<f32>`; read the pictures with `oc_from(uv)` (outgoing), `oc_to(uv)` (incoming).
//! - `uv` is 0..1 over the picture, y down (outside it in the bleed margin). `oc_frame.size` / `oc_frame.texel` are the picture size in pixels and
//!   its inverse (at full size), `oc_frame.time` the clip-local time in seconds, `params.<id>` the parameters (manifest order).
//! - Helpers: `oc_luma(rgb)`, `oc_hash(p)`, `oc_unpremul(c)`, `oc_premul(c)`; 2: `oc_lut_3d(rgb)` and `oc_lut_1d(x)` read the `lut` parameter's
//!   data texture (identity when none is bound).
//! - Sandbox: no `@group`/`@binding`, no entry points, no `var<storage>`/`var<workgroup>`/`var<private>`, no `enable`/`requires`/`override`, no
//!   declaration named `oc_*`. Everything else is plain WGSL; the conformance test proves it also compiles to GLSL ES 3.00 for WebGL2.

use crate::manifest::{FxError, Kind, Manifest, ParamType, PARAM_FLOATS};

/// Byte offset of the parameter block from the frame block inside one effect's uniform slot. 256 = the largest `min_uniform_buffer_offset_alignment`
/// wgpu allows, so both blocks can be bound with dynamic offsets from one buffer on every backend.
pub const PARAMS_OFFSET: u64 = 256;
/// Size of the `oc_frame` uniform block in bytes.
pub const FRAME_BYTES: u64 = 80;
/// Size of the `params` uniform block in bytes (every parameter one 16-byte slot).
pub const PARAMS_BYTES: u64 = (PARAM_FLOATS * 4) as u64;

/// The `oc_frame` block as the renderer writes it. The pass's target may be larger than the picture by a transparent margin (the chain's bleed,
/// ADR 0022), and smaller than full size by the pass's scale (format 2): `uv` stays 0..1 over the picture, and the prelude maps it into the target.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct FrameBlock {
    /// Picture size in pixels at full size and its inverse (what `uv` spans).
    pub size: [f32; 2],
    pub texel: [f32; 2],
    pub progress: f32,
    pub time: f32,
    /// The pass's nominal scale (1 = full size).
    pub scale: f32,
    /// The margin in pixels (where the picture starts in the full-size target) and the full-size target's inverse size.
    pub origin: [f32; 2],
    pub target_texel: [f32; 2],
    /// Full-size target size over this pass's target size, per axis (1 at full size): maps a fragment position back to full-size pixels.
    pub out: [f32; 2],
    /// The bound LUT: entries per side, the texture layout's tiles (3D) or entries (1D) per row, its dims (1 or 3); all 0 when none is bound.
    pub lut: [f32; 3],
}

impl Default for FrameBlock {
    fn default() -> Self {
        FrameBlock {
            size: [1.0; 2],
            texel: [1.0; 2],
            progress: 0.0,
            time: 0.0,
            scale: 1.0,
            origin: [0.0; 2],
            target_texel: [1.0; 2],
            out: [1.0; 2],
            lut: [0.0; 3],
        }
    }
}

impl FrameBlock {
    /// A full-size pass over a `w` x `h` picture inside a target with `margin` transparent pixels on every side, no LUT.
    pub fn new(w: u32, h: u32, margin: u32, progress: f32, time: f32) -> Self {
        let (w, h) = (w.max(1) as f32, h.max(1) as f32);
        let m = margin as f32;
        FrameBlock {
            size: [w, h],
            texel: [1.0 / w, 1.0 / h],
            progress,
            time,
            origin: [m, m],
            target_texel: [1.0 / (w + 2.0 * m), 1.0 / (h + 2.0 * m)],
            ..Default::default()
        }
    }
    /// The same pass at `scale` into a target of `pw` x `ph` pixels (the full-size target scaled and rounded: [`pass_size`]).
    pub fn at_scale(mut self, scale: f32, pw: u32, ph: u32) -> Self {
        let full = [1.0 / self.target_texel[0], 1.0 / self.target_texel[1]];
        self.scale = scale;
        self.out = [full[0] / pw.max(1) as f32, full[1] / ph.max(1) as f32];
        self
    }
    pub fn to_floats(self) -> [f32; 20] {
        [
            self.size[0],
            self.size[1],
            self.texel[0],
            self.texel[1],
            self.progress,
            self.time,
            self.scale,
            0.0,
            self.origin[0],
            self.origin[1],
            self.target_texel[0],
            self.target_texel[1],
            self.out[0],
            self.out[1],
            0.0,
            0.0,
            self.lut[0],
            self.lut[1],
            self.lut[2],
            0.0,
        ]
    }
}

/// A pass's target size: the full-size target (`w` x `h`, margin included) at `scale`, rounded, at least 1 pixel.
pub fn pass_size(w: u32, h: u32, scale: f64) -> (u32, u32) {
    let s = |v: u32| ((f64::from(v) * scale).round() as u32).max(1);
    (s(w), s(h))
}

/// The fragment entry point of pass `k` in the assembled module: `oc_fs`, `oc_fs1`, `oc_fs2`, `oc_fs3`.
pub fn fragment_entry(k: usize) -> String {
    if k == 0 {
        "oc_fs".into()
    } else {
        format!("oc_fs{k}")
    }
}

const PRELUDE: &str = r#"// ---- OverCut effect prelude, format 2 (generated; ADR 0022) ----
struct oc_frame_t { size: vec2<f32>, texel: vec2<f32>, progress: f32, time: f32, scale: f32, oc_pad0: f32, oc_origin: vec2<f32>, oc_ttexel: vec2<f32>, oc_out: vec2<f32>, oc_pad1: vec2<f32>, oc_lut_n: f32, oc_lut_cols: f32, oc_lut_dims: f32, oc_pad2: f32 };
@group(0) @binding(0) var<uniform> oc_frame: oc_frame_t;
@group(0) @binding(1) var<uniform> params: Params;
@group(0) @binding(2) var oc_tex_a: texture_2d<f32>;
@group(0) @binding(3) var oc_tex_b: texture_2d<f32>;
@group(0) @binding(4) var oc_samp: sampler;
@group(0) @binding(5) var oc_lut: texture_2d<f32>;

// Inputs, premultiplied linear light. `uv` is 0..1 over the picture; outside it (in the bleed margin and beyond) they read transparent.
// textureSampleLevel: callable from any control flow (no uniformity rule).
fn oc_at(uv: vec2<f32>) -> vec2<f32> { return (uv * oc_frame.size + oc_frame.oc_origin) * oc_frame.oc_ttexel; }
fn oc_src(uv: vec2<f32>) -> vec4<f32> { return textureSampleLevel(oc_tex_a, oc_samp, oc_at(uv), 0.0); }
fn oc_from(uv: vec2<f32>) -> vec4<f32> { return textureSampleLevel(oc_tex_a, oc_samp, oc_at(uv), 0.0); }
fn oc_to(uv: vec2<f32>) -> vec4<f32> { return textureSampleLevel(oc_tex_b, oc_samp, oc_at(uv), 0.0); }
// The previous pass's result (format 2; pass 0 and single-pass effects: the input). Same `uv` at every pass scale.
fn oc_prev(uv: vec2<f32>) -> vec4<f32> { return textureSampleLevel(oc_tex_b, oc_samp, oc_at(uv), 0.0); }
// LUT entry `i` (RGBA) of the bound data texture, laid out `oc_lut_cols` per row (1D), or 3D entry (r, g, b) in tiles of n x n, one tile per
// blue index, `oc_lut_cols` tiles per row. textureLoad: exact values, no filtering (interpolation is done here, in f32, the same everywhere).
fn oc_lut_at(i: i32) -> vec4<f32> {
    let cols = i32(oc_frame.oc_lut_cols);
    return textureLoad(oc_lut, vec2<i32>(i % cols, i / cols), 0);
}
fn oc_lut_rgb(r: i32, g: i32, b: i32) -> vec3<f32> {
    let n = i32(oc_frame.oc_lut_n);
    let cols = i32(oc_frame.oc_lut_cols);
    return textureLoad(oc_lut, vec2<i32>((b % cols) * n + r, (b / cols) * n + g), 0).rgb;
}
// A 3D colour cube (`lut` parameter with dims 3): `c` in 0..1 (clamped), trilinear. Identity when no cube is bound.
fn oc_lut_3d(c: vec3<f32>) -> vec3<f32> {
    if (oc_frame.oc_lut_dims != 3.0 || oc_frame.oc_lut_n < 2.0) { return c; }
    let last = oc_frame.oc_lut_n - 1.0;
    let p = clamp(c, vec3<f32>(0.0), vec3<f32>(1.0)) * last;
    let lo = min(floor(p), vec3<f32>(last - 1.0));
    let f = p - lo;
    let i = vec3<i32>(lo);
    let c00 = mix(oc_lut_rgb(i.x, i.y, i.z), oc_lut_rgb(i.x + 1, i.y, i.z), f.x);
    let c10 = mix(oc_lut_rgb(i.x, i.y + 1, i.z), oc_lut_rgb(i.x + 1, i.y + 1, i.z), f.x);
    let c01 = mix(oc_lut_rgb(i.x, i.y, i.z + 1), oc_lut_rgb(i.x + 1, i.y, i.z + 1), f.x);
    let c11 = mix(oc_lut_rgb(i.x, i.y + 1, i.z + 1), oc_lut_rgb(i.x + 1, i.y + 1, i.z + 1), f.x);
    return mix(mix(c00, c10, f.y), mix(c01, c11, f.y), f.z);
}
// Four 1D curves (`lut` parameter with dims 1): red, green, blue, master at `x` in 0..1 (clamped), linear. Identity when none is bound.
fn oc_lut_1d(x: f32) -> vec4<f32> {
    if (oc_frame.oc_lut_dims != 1.0 || oc_frame.oc_lut_n < 2.0) { return vec4<f32>(x); }
    let last = oc_frame.oc_lut_n - 1.0;
    let p = clamp(x, 0.0, 1.0) * last;
    let lo = min(floor(p), last - 1.0);
    let i = i32(lo);
    return mix(oc_lut_at(i), oc_lut_at(i + 1), p - lo);
}
// Rec.709 luminance of linear RGB.
fn oc_luma(c: vec3<f32>) -> f32 { return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722)); }
// Deterministic hash, 0..1 (same on every backend for the same input).
fn oc_hash(p: vec2<f32>) -> f32 {
    var q = fract(p * vec2<f32>(0.1031, 0.1030));
    q = q + dot(q, q.yx + vec2<f32>(33.33));
    return fract((q.x + q.y) * q.x);
}
fn oc_unpremul(c: vec4<f32>) -> vec4<f32> { return select(vec4<f32>(0.0), vec4<f32>(c.rgb / c.a, c.a), c.a > 0.0); }
fn oc_premul(c: vec4<f32>) -> vec4<f32> { return vec4<f32>(c.rgb * c.a, c.a); }

@vertex
fn oc_vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
    var p = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
    return vec4<f32>(p[i], 0.0, 1.0);
}
"#;

/// Strips `//` and (nested) `/* */` comments, keeping line breaks, so the sandbox checks do not trip on words in comments.
fn strip_comments(src: &str) -> String {
    let b = src.as_bytes();
    let mut out = String::with_capacity(src.len());
    let (mut i, mut depth) = (0usize, 0u32);
    while i < b.len() {
        if depth == 0 && b[i..].starts_with(b"//") {
            while i < b.len() && b[i] != b'\n' {
                i += 1;
            }
        } else if b[i..].starts_with(b"/*") {
            depth += 1;
            i += 2;
        } else if depth > 0 && b[i..].starts_with(b"*/") {
            depth -= 1;
            i += 2;
        } else {
            if depth == 0 || b[i] == b'\n' {
                out.push(b[i] as char);
            }
            i += 1;
        }
    }
    out
}

/// Words of `src` (identifiers and keywords) in order, with what follows each up to the next word (to see `var<storage`).
fn words(src: &str) -> Vec<(&str, &str)> {
    let mut v = Vec::new();
    let b = src.as_bytes();
    let mut i = 0;
    while i < b.len() {
        if b[i].is_ascii_alphabetic() || b[i] == b'_' {
            let s = i;
            while i < b.len() && (b[i].is_ascii_alphanumeric() || b[i] == b'_') {
                i += 1;
            }
            let t = i;
            while i < b.len() && !(b[i].is_ascii_alphabetic() || b[i] == b'_') {
                i += 1;
            }
            v.push((&src[s..t], &src[t..i]));
        } else {
            i += 1;
        }
    }
    v
}

/// Checks the sandbox rules and the entry points (every pass's function) of an author's shader body. Pure text checks; full WGSL validation is
/// the conformance test's job (naga), and the GPU driver's at run time.
pub fn check_body(manifest: &Manifest, body: &str) -> Result<(), FxError> {
    let err = |m: String| Err(FxError::Shader { message: m });
    if body.len() > MAX_BODY {
        return err(format!("larger than {MAX_BODY} bytes"));
    }
    if !body.is_ascii() {
        return err("must be ASCII (names in the manifest can be in any language)".into());
    }
    let code = strip_comments(body);
    if code.contains('@') {
        return err("may not use attributes (`@group`, `@binding`, `@vertex`, `@fragment`, `@compute`, ...): the host declares bindings and entry points".into());
    }
    let w = words(&code);
    for (k, (word, after)) in w.iter().enumerate() {
        match *word {
            "enable" | "requires" | "override" | "diagnostic" => {
                return err(format!("`{word}` is not allowed in an effect"))
            }
            "var" if after.trim_start().starts_with('<') => {
                let space = w.get(k + 1).map(|x| x.0).unwrap_or_default();
                if space != "function" {
                    return err(format!(
                        "`var<{space}>` is not allowed: an effect has no memory of its own beyond its function"
                    ));
                }
            }
            "fn" | "var" | "let" | "const" | "struct" | "alias" => {
                if let Some((name, _)) = w.get(k + 1) {
                    if name.starts_with("oc_") || *name == "params" || *name == "Params" {
                        return err(format!(
                            "`{name}` is a reserved name (`oc_*`, `params`, `Params`)"
                        ));
                    }
                }
            }
            _ => {}
        }
    }
    for pass in manifest.pass_list() {
        let entry = pass.entry.as_str();
        let has_entry = w
            .windows(2)
            .any(|p| p[0].0 == "fn" && p[1].0 == entry && p[1].1.trim_start().starts_with('('));
        if !has_entry {
            return err(format!(
                "must define `fn {entry}(...)` (see docs/features/effects.md)"
            ));
        }
    }
    Ok(())
}

const MAX_BODY: usize = crate::manifest::MAX_SHADER_BYTES;

/// The complete WGSL module for `manifest` + `body`: prelude, the `Params` block generated from the manifest, the body, the fragment entry `oc_fs`.
/// Vertex entry: `oc_vs` (a full-target triangle). Call [`check_body`] first; this does not re-check.
pub fn assemble(manifest: &Manifest, body: &str) -> String {
    let mut s = String::with_capacity(PRELUDE.len() + body.len() + 1024);
    // Every parameter takes one 16-byte slot. The padding is spelled out as members, not `@size(16)`: naga's GLSL backend (the WebGL2 path) ignores
    // `@size`/`@align` and packs std140 by natural size, so a `@size` layout reads the wrong numbers on WebGL2 (found by this spike, ADR 0022).
    s.push_str("struct Params {\n");
    if manifest.params.is_empty() {
        s.push_str("    oc_unused: vec4<f32>,\n");
    }
    for p in &manifest.params {
        if p.ty == ParamType::Lut {
            // keeps one slot per parameter (packing is by parameter index); the shader reads the LUT through the helpers, not this
            s.push_str(&format!("    oc_{}_slot: vec4<f32>,\n", p.id));
            continue;
        }
        let pad = match p.ty.value_len() {
            1 => format!(" oc_{0}_1: f32, oc_{0}_2: f32, oc_{0}_3: f32,", p.id),
            2 => format!(" oc_{0}_1: vec2<f32>,", p.id),
            _ => String::new(),
        };
        s.push_str(&format!("    {}: {},{pad}\n", p.id, p.ty.wgsl()));
    }
    s.push_str("};\n");
    s.push_str(PRELUDE);
    s.push_str(&format!(
        "// ---- {} {} ----\n",
        manifest.id, manifest.version
    ));
    s.push_str(body);
    s.push_str("\n// ---- entries ----\n");
    for (k, pass) in manifest.pass_list().iter().enumerate() {
        s.push_str(&format!(
            "@fragment\nfn {}(@builtin(position) oc_p: vec4<f32>) -> @location(0) vec4<f32> {{\n",
            fragment_entry(k)
        ));
        s.push_str(
            "    let oc_uv = (oc_p.xy * oc_frame.oc_out - oc_frame.oc_origin) * oc_frame.texel;\n",
        );
        match manifest.kind {
            Kind::Effect => s.push_str(&format!("    return {}(oc_uv);\n", pass.entry)),
            Kind::Transition => {
                s.push_str("    return transition(oc_uv, clamp(oc_frame.progress, 0.0, 1.0));\n")
            }
        }
        s.push_str("}\n");
    }
    s
}

fn srgb_to_linear(c: f64) -> f64 {
    if c <= 0.04045 {
        c / 12.92
    } else {
        ((c + 0.055) / 1.055).powf(2.4)
    }
}

/// Packs a flat value list (manifest order, [`ParamType::value_len`] numbers each, in UI units) into the shader's parameter block. Missing or
/// non-finite values take the default; floats are clamped to their range; angles go to radians; colours to linear; booleans to 0/1; choices to a
/// valid index. Never fails: a stale project with fewer values still renders.
pub fn pack_params(manifest: &Manifest, values: &[f64], out: &mut [f32; PARAM_FLOATS]) {
    out.fill(0.0);
    let mut at = 0usize;
    for (slot, p) in manifest.params.iter().enumerate() {
        let n = p.ty.value_len();
        let d = p.default_values();
        let v = |k: usize| {
            values
                .get(at + k)
                .copied()
                .filter(|x| x.is_finite())
                .unwrap_or(d[k])
        };
        let o = &mut out[slot * 4..slot * 4 + 4];
        match p.ty {
            ParamType::Float => {
                let (lo, hi) = (p.min.unwrap_or(f64::MIN), p.max.unwrap_or(f64::MAX));
                o[0] = v(0).clamp(lo, hi) as f32;
            }
            ParamType::Angle => o[0] = v(0).to_radians() as f32,
            ParamType::Bool => o[0] = if v(0) > 0.5 { 1.0 } else { 0.0 },
            ParamType::Choice => {
                o[0] = v(0).round().clamp(0.0, (p.options.len() - 1) as f64) as f32
            }
            ParamType::Colour => {
                for (k, c) in o.iter_mut().enumerate().take(3) {
                    *c = srgb_to_linear(v(k).clamp(0.0, 1.0)) as f32;
                }
                o[3] = v(3).clamp(0.0, 1.0) as f32;
            }
            ParamType::Point => {
                o[0] = v(0) as f32;
                o[1] = v(1) as f32;
            }
            ParamType::Lut => {}
        }
        at += n;
    }
}
