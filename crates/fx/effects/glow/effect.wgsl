// Glow in three passes (format 2): pass 0 keeps what is brighter than `threshold` and blurs it along x at a quarter size, pass 1 blurs along y,
// the last adds the result (times `intensity`, times `tint`) to the picture. `radius` is 3 sigma as a fraction of the picture height. The glow may
// spill past the picture's edge (`bleed`).
const TAPS: i32 = 16;

fn sigma_here() -> f32 {
    return max(params.radius * oc_frame.size.y / 3.0 * oc_frame.scale, 1e-4);
}

// the part of a pixel above the threshold, in premultiplied linear light
fn bright(c: vec4<f32>) -> vec4<f32> {
    let u = oc_unpremul(c);
    let l = max(u.r, max(u.g, u.b));
    let k = smoothstep(params.threshold, min(params.threshold + 0.25, 1.5), l);
    return vec4<f32>(u.rgb * k * u.a, u.a * k);
}

fn blur_line(uv: vec2<f32>, axis: vec2<f32>, from_src: bool) -> vec4<f32> {
    let s = sigma_here();
    let reach = min(ceil(3.0 * s), f32(TAPS));
    let step = max(1.0, 3.0 * s / f32(TAPS));
    let px = axis * oc_frame.texel / oc_frame.scale;
    var acc = vec4<f32>(0.0);
    var total = 0.0;
    let r = i32(reach);
    for (var i = -r; i <= r; i = i + 1) {
        let d = f32(i) * step;
        let w = exp(-0.5 * d * d / (s * s));
        let at = uv + px * d;
        acc = acc + w * select(oc_prev(at), bright(oc_src(at)), from_src);
        total = total + w;
    }
    return acc / total;
}

fn bright_x(uv: vec2<f32>) -> vec4<f32> {
    return blur_line(uv, vec2<f32>(1.0, 0.0), true);
}

fn blur_y(uv: vec2<f32>) -> vec4<f32> {
    return blur_line(uv, vec2<f32>(0.0, 1.0), false);
}

fn effect(uv: vec2<f32>) -> vec4<f32> {
    let c = oc_src(uv);
    let g = oc_prev(uv);
    // added light is opaque where it falls: premultiplied add, alpha grows with the glow's own coverage
    let add = g.rgb * params.tint.rgb * params.intensity * params.tint.a;
    return vec4<f32>(c.rgb + add, min(1.0, c.a + g.a * params.intensity * params.tint.a));
}
