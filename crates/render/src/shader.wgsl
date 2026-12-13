// Layer pass: one textured quad per layer, blended in linear light into the accumulation target.
// RGBA layers: tex is Rgba8UnormSrgb, so sampling already yields linear values.
// YUV layers (mode 1): tex = Y, tex_u / tex_v = chroma planes (R8Unorm, half resolution), decoded with the uniform matrix/range, then sRGB -> linear.
struct Layer {
    rect: vec4<f32>,     // centre.xy (output px), half size.xy (output px, after scale)
    rot: vec4<f32>,      // cos, sin, opacity, mode (0 = RGBA, 1 = YUV)
    out_size: vec4<f32>, // output w, h, blend mode code (fs_blend)
    yuv_a: vec4<f32>,    // y_offset, y_scale, c_offset, c_scale
    yuv_b: vec4<f32>,    // r_cr, g_cb, g_cr, b_cb
    uv: vec4<f32>,       // row-major 2x2: displayed unit square (centred, y down) -> coded image (display rotation)
    crop: vec4<f32>,     // visible part of the displayed picture: left, top, right, bottom fractions removed
    flip: vec4<f32>,     // x, y: 1 = mirrored; z: edge anti-aliasing margin in output px (0 = none: the quad is exact)
};
@group(0) @binding(0) var<uniform> layer: Layer;
@group(0) @binding(1) var tex: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;
@group(0) @binding(3) var tex_u: texture_2d<f32>;
@group(0) @binding(4) var tex_v: texture_2d<f32>;

struct VOut { @builtin(position) pos: vec4<f32>, @location(0) uv: vec2<f32>, @location(1) local: vec2<f32> };

@vertex
fn vs_layer(@builtin(vertex_index) i: u32) -> VOut {
    var c = array<vec2<f32>, 6>(
        vec2(0.0, 0.0), vec2(1.0, 0.0), vec2(0.0, 1.0),
        vec2(0.0, 1.0), vec2(1.0, 0.0), vec2(1.0, 1.0));
    let q = c[i];
    // The quad is widened by the anti-aliasing margin on every side; `fs_*` fade the extra ring by exact coverage (see `coverage`).
    let hs = layer.rect.zw;
    let ext = hs + sign(hs) * layer.flip.z;
    let k = select(vec2(1.0), ext / hs, abs(hs) > vec2(0.000001));
    let e = q * 2.0 - 1.0;
    let local = e * ext;
    let qe = vec2(0.5) + 0.5 * e * k;
    let r = vec2(local.x * layer.rot.x - local.y * layer.rot.y, local.x * layer.rot.y + local.y * layer.rot.x);
    let p = r + layer.rect.xy;
    var o: VOut;
    o.local = local;
    o.pos = vec4(p.x / layer.out_size.x * 2.0 - 1.0, 1.0 - p.y / layer.out_size.y * 2.0, 0.0, 1.0);
    // quad corner -> position in the displayed picture (crop), mirrored (flip), centred
    var d = vec2(mix(layer.crop.x, 1.0 - layer.crop.z, qe.x), mix(layer.crop.y, 1.0 - layer.crop.w, qe.y));
    d = select(d, vec2(1.0) - d, layer.flip.xy > vec2(0.5));
    let qc = d - vec2(0.5);
    o.uv = vec2(layer.uv.x * qc.x + layer.uv.y * qc.y, layer.uv.z * qc.x + layer.uv.w * qc.y) + vec2(0.5);
    return o;
}

fn decode_srgb(c: vec3<f32>) -> vec3<f32> {
    let lo = c / 12.92;
    let hi = pow((c + vec3(0.055)) / 1.055, vec3(2.4));
    return select(hi, lo, c <= vec3(0.04045));
}

fn shade(uv: vec2<f32>) -> vec4<f32> {
    // Sample everything unconditionally (uniform control flow); the mode only selects the result.
    let c = textureSample(tex, samp, uv);
    let cu = textureSample(tex_u, samp, uv).r;
    let cv = textureSample(tex_v, samp, uv).r;
    var rgb = c.rgb;
    var a = c.a;
    if (layer.rot.w > 0.5) {
        let y = (c.r - layer.yuv_a.x) * layer.yuv_a.y;
        let cb = (cu - layer.yuv_a.z) * layer.yuv_a.w;
        let cr = (cv - layer.yuv_a.z) * layer.yuv_a.w;
        let e = vec3(y + layer.yuv_b.x * cr, y - layer.yuv_b.y * cb - layer.yuv_b.z * cr, y + layer.yuv_b.w * cb);
        rgb = decode_srgb(clamp(e, vec3(0.0), vec3(1.0)));
        a = 1.0;
    }
    let o = a * layer.rot.z;
    return vec4(rgb * o, o); // premultiplied, linear
}

// Exact coverage of one pixel by the layer's rectangle, from the pixel centre's distance to each edge in the layer's own (unrotated) axes: 1 well
// inside, 0 half a pixel outside, linear between. Computed from the geometry, not by the rasterizer, so a rotated or fractionally placed layer
// has the same soft edge on every backend. Layers whose edges sit on whole pixels (unrotated, snapped) stay exactly as before.
fn coverage(local: vec2<f32>) -> f32 {
    if (layer.flip.z <= 0.0) {
        return 1.0;
    }
    let c = clamp(abs(layer.rect.zw) - abs(local) + vec2(0.5), vec2(0.0), vec2(1.0));
    return c.x * c.y;
}

@fragment
fn fs_layer(v: VOut) -> @location(0) vec4<f32> {
    return shade(v.uv) * coverage(v.local);
}

// RGBA layers only (no YUV planes): `shade` in mode 0 with one texture sample instead of three. Identical output; a software rasterizer (the
// WebGL2 fallback on SwiftShader) pays per sample, so a title or an imported video frame costs about a third less to draw (M3 W1-05).
@fragment
fn fs_layer_rgba(v: VOut) -> @location(0) vec4<f32> {
    let c = textureSample(tex, samp, v.uv);
    let o = c.a * layer.rot.z * coverage(v.local);
    return vec4(c.rgb * o, o); // premultiplied, linear
}

// Backdrop source (TL-19): the same layer, but each (small) target pixel averages a 10 x 10 grid of taps over the source area it covers (found from the uv
// derivatives, so it follows the display rotation too). A single bilinear sample of a 1080p picture into a tiny target aliases into stripes.
@fragment
fn fs_layer_prefilter(v: VOut) -> @location(0) vec4<f32> {
    let du = dpdx(v.uv);
    let dv = dpdy(v.uv);
    var acc = vec4(0.0);
    for (var j = 0; j < 10; j = j + 1) {
        for (var i = 0; i < 10; i = i + 1) {
            let o = (vec2(f32(i), f32(j)) + vec2(0.5)) / 10.0 - vec2(0.5);
            acc = acc + shade(v.uv + du * o.x + dv * o.y);
        }
    }
    return acc / 100.0;
}

// Present pass: accumulation (linear, premultiplied) -> sRGB-encoded Rgba8Unorm (explicit encode, so every backend does the same maths).
@group(0) @binding(0) var acc: texture_2d<f32>;

@vertex
fn vs_full(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
    var p = array<vec2<f32>, 3>(vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
    return vec4(p[i], 0.0, 1.0);
}

fn encode_srgb(l: vec3<f32>) -> vec3<f32> {
    let c = clamp(l, vec3(0.0), vec3(1.0));
    let lo = c * 12.92;
    let hi = 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055;
    return select(hi, lo, c <= vec3(0.0031308));
}

@fragment
fn fs_present(@builtin(position) p: vec4<f32>) -> @location(0) vec4<f32> {
    let c = textureLoad(acc, vec2<i32>(p.xy), 0); // premultiplied over opaque black
    return vec4(encode_srgb(c.rgb), 1.0);
}

/// Transparent output (M4 T2-06): the accumulation is premultiplied linear light; the file wants STRAIGHT alpha (colour not multiplied by alpha), sRGB encoded.
/// Pixels with no coverage are fully transparent black.
@fragment
fn fs_present_straight(@builtin(position) p: vec4<f32>) -> @location(0) vec4<f32> {
    let c = textureLoad(acc, vec2<i32>(p.xy), 0);
    if (c.a <= 0.0) { return vec4(0.0); }
    let a = clamp(c.a, 0.0, 1.0);
    return vec4(encode_srgb(clamp(c.rgb / a, vec3(0.0), vec3(1.0))), a);
}

/// Preview of a transparent export (M4 T2-06): the same straight colour over a grey checkerboard, so what the file will keep shows as the usual "nothing here".
@fragment
fn fs_present_checker(@builtin(position) p: vec4<f32>) -> @location(0) vec4<f32> {
    let c = textureLoad(acc, vec2<i32>(p.xy), 0);
    let a = clamp(c.a, 0.0, 1.0);
    var s = vec3(0.0);
    if (a > 0.0) { s = encode_srgb(clamp(c.rgb / a, vec3(0.0), vec3(1.0))); }
    let cell = vec2<i32>(floor(p.xy / 12.0));
    let g = select(0.62, 0.80, ((cell.x + cell.y) & 1) == 0);
    return vec4(s * a + vec3(g) * (1.0 - a), 1.0);
}

// Background pass (TL-19): `fs_blur` is one direction of a separable 9-tap Gaussian over a small render target; `fs_copy` draws that target stretched over the
// whole canvas (bilinear). Both read `bgp`: dir = tap step in uv units (x or y), size = the target's size in pixels (uv = pixel / size).
struct BgParams { dir: vec2<f32>, size: vec2<f32> };
@group(0) @binding(0) var bg_tex: texture_2d<f32>;
@group(0) @binding(1) var bg_samp: sampler;
@group(0) @binding(2) var<uniform> bgp: BgParams;

@fragment
fn fs_blur(@builtin(position) p: vec4<f32>) -> @location(0) vec4<f32> {
    let uv = p.xy / bgp.size;
    // Gaussian sigma 2 taps (taps 0..4, spaced by the strength-dependent step), normalised.
    var w = array<f32, 5>(0.2042, 0.1802, 0.1238, 0.0663, 0.0276);
    var acc = textureSample(bg_tex, bg_samp, uv) * w[0];
    for (var i = 1; i < 5; i = i + 1) {
        let o = bgp.dir * f32(i);
        acc = acc + (textureSample(bg_tex, bg_samp, uv + o) + textureSample(bg_tex, bg_samp, uv - o)) * w[i];
    }
    return acc;
}

// Smooth (cubic B-spline, four bilinear fetches) enlargement of the small blurred target over the whole canvas: no tent/diamond artefacts of plain
// bilinear. Then dimmed a little so the sharp picture stands out, and dithered by one 8-bit code (in sRGB steps) so the smooth gradient does not band.
const BACKDROP_DIM: f32 = 0.7; // linear light (about 0.85 in sRGB terms)

fn cubic_weights(t: vec2<f32>) -> array<vec4<f32>, 2> {
    let t2 = t * t;
    let t3 = t2 * t;
    let w0 = (1.0 - t) * (1.0 - t) * (1.0 - t) / 6.0;
    let w1 = (3.0 * t3 - 6.0 * t2 + 4.0) / 6.0;
    let w2 = (-3.0 * t3 + 3.0 * t2 + 3.0 * t + 1.0) / 6.0;
    let w3 = t3 / 6.0;
    return array<vec4<f32>, 2>(vec4(w0.x, w1.x, w2.x, w3.x), vec4(w0.y, w1.y, w2.y, w3.y));
}

fn hash12(p: vec2<f32>) -> f32 {
    var q = fract(p * vec2(0.1031, 0.1030));
    q = q + dot(q, q.yx + vec2(33.33));
    return fract((q.x + q.y) * q.x);
}

@fragment
fn fs_copy(@builtin(position) p: vec4<f32>) -> @location(0) vec4<f32> {
    let dims = vec2<f32>(textureDimensions(bg_tex));
    let x = (p.xy / bgp.size) * dims - vec2(0.5); // texel coordinates of the sample point (texel centres at integers)
    let ix = floor(x);
    let wt = cubic_weights(x - ix);
    let wx = wt[0];
    let wy = wt[1];
    let gx0 = wx.x + wx.y;
    let gx1 = wx.z + wx.w;
    let gy0 = wy.x + wy.y;
    let gy1 = wy.z + wy.w;
    let ox0 = (ix.x - 1.0 + wx.y / gx0 + 0.5) / dims.x;
    let ox1 = (ix.x + 1.0 + wx.w / gx1 + 0.5) / dims.x;
    let oy0 = (ix.y - 1.0 + wy.y / gy0 + 0.5) / dims.y;
    let oy1 = (ix.y + 1.0 + wy.w / gy1 + 0.5) / dims.y;
    let c = textureSample(bg_tex, bg_samp, vec2(ox0, oy0)) * gx0 * gy0
        + textureSample(bg_tex, bg_samp, vec2(ox1, oy0)) * gx1 * gy0
        + textureSample(bg_tex, bg_samp, vec2(ox0, oy1)) * gx0 * gy1
        + textureSample(bg_tex, bg_samp, vec2(ox1, oy1)) * gx1 * gy1;
    let l = max(c.rgb, vec3(0.0)) * BACKDROP_DIM;
    let n = (hash12(p.xy) - 0.5) / 255.0;
    // gamma 2 stands in for the sRGB curve here (cheap: sqrt and a square): the noise is one code, whatever the curve's exact slope
    let e = clamp(sqrt(l) + vec3(n), vec3(0.0), vec3(1.0));
    return vec4(e * e, 1.0);
}

// A layer whose picture is an effect chain's result (EF-20): already premultiplied linear light, upright and cropped; only opacity is left to apply.
@fragment
fn fs_layer_premul(v: VOut) -> @location(0) vec4<f32> {
    return textureSample(tex, samp, v.uv) * (layer.rot.z * coverage(v.local));
}

// Blend pass (T1-07): `dst_tex` is the accumulation so far (a copy), `src_tex` the layer drawn alone, premultiplied linear with its opacity and edge
// coverage applied; the result replaces the accumulation. Mode code in `layer.out_size.z`: 1 multiply, 2 screen, 3 overlay, 4 darken, 5 lighten,
// 6 add, 7 soft light, 8 difference (anything else: normal). W3C Compositing 1 on colours in linear light:
//   Co * ao = (1 - ab) * as * Cs + (1 - as) * ab * Cb + ab * as * B(Cb, Cs),   ao = as + ab - as * ab.
@group(0) @binding(1) var dst_tex: texture_2d<f32>;
@group(0) @binding(2) var src_tex: texture_2d<f32>;

fn hard_light(cb: vec3<f32>, cs: vec3<f32>) -> vec3<f32> {
    let m = cb * (2.0 * cs);
    let sc = 2.0 * cs - vec3(1.0);
    let s = cb + sc - cb * sc;
    return select(s, m, cs <= vec3(0.5));
}

fn soft_light(cb: vec3<f32>, cs: vec3<f32>) -> vec3<f32> {
    let d = select(sqrt(cb), ((16.0 * cb - vec3(12.0)) * cb + vec3(4.0)) * cb, cb <= vec3(0.25));
    let lo = cb - (vec3(1.0) - 2.0 * cs) * cb * (vec3(1.0) - cb);
    let hi = cb + (2.0 * cs - vec3(1.0)) * (d - cb);
    return select(hi, lo, cs <= vec3(0.5));
}

fn blend_fn(cb: vec3<f32>, cs: vec3<f32>, mode: i32) -> vec3<f32> {
    switch (mode) {
        case 1: { return cb * cs; }
        case 2: { return cb + cs - cb * cs; }
        case 3: { return hard_light(cs, cb); }
        case 4: { return min(cb, cs); }
        case 5: { return max(cb, cs); }
        case 6: { return min(cb + cs, vec3(1.0)); }
        case 7: { return soft_light(cb, cs); }
        case 8: { return abs(cb - cs); }
        default: { return cs; }
    }
}

@fragment
fn fs_blend(@builtin(position) p: vec4<f32>) -> @location(0) vec4<f32> {
    let b = textureLoad(dst_tex, vec2<i32>(p.xy), 0);
    let s = textureLoad(src_tex, vec2<i32>(p.xy), 0);
    let cb = select(vec3(0.0), clamp(b.rgb / b.a, vec3(0.0), vec3(1.0)), b.a > 0.0);
    let cs = select(vec3(0.0), clamp(s.rgb / s.a, vec3(0.0), vec3(1.0)), s.a > 0.0);
    let bl = blend_fn(cb, cs, i32(layer.out_size.z + 0.5));
    let rgb = (1.0 - b.a) * s.rgb + (1.0 - s.a) * b.rgb + b.a * s.a * bl;
    return vec4(rgb, s.a + b.a - s.a * b.a);
}
