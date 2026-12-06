// Gaussian blur in three passes (format 2): horizontal and vertical at half size (separable, a quarter of the pixels), then back to full size.
// `radius` is 3 sigma as a fraction of the picture height, so preview and export look the same. Repeat edges (default): samples are clamped to
// the picture and nothing is drawn outside it, so a full-frame clip keeps clean edges. Off: the picture's edges blur into the transparent margin
// (`bleed` = the largest radius), which suits a picture-in-picture.
const TAPS: i32 = 24;

// sigma in this pass's pixels
fn sigma_here() -> f32 {
    return max(params.radius * oc_frame.size.y / 3.0 * oc_frame.scale, 1e-4);
}

// inside the picture by half a texel of the texture being read (`texel` in uv), so clamped samples never mix in the transparent margin
fn inside(uv: vec2<f32>, texel: vec2<f32>) -> vec2<f32> {
    return clamp(uv, 0.5 * texel, vec2<f32>(1.0) - 0.5 * texel);
}

fn weight(d: f32, s: f32) -> f32 {
    return exp(-0.5 * d * d / (s * s));
}

// `from_src`: pass 0 reads the input (full size), pass 1 the previous pass (this pass's size)
fn blur_line(uv: vec2<f32>, axis: vec2<f32>, from_src: bool) -> vec4<f32> {
    let s = sigma_here();
    let reach = min(ceil(3.0 * s), f32(TAPS));
    let step = max(1.0, 3.0 * s / f32(TAPS));
    let px = axis * oc_frame.texel / oc_frame.scale;
    let read_texel = select(oc_frame.texel / oc_frame.scale, oc_frame.texel, from_src);
    var acc = vec4<f32>(0.0);
    var total = 0.0;
    let r = i32(reach);
    for (var i = -r; i <= r; i = i + 1) {
        let d = f32(i) * step;
        let w = weight(d, s);
        let at = select(uv + px * d, inside(uv + px * d, read_texel), params.repeat_edges > 0.5);
        acc = acc + w * select(oc_prev(at), oc_src(at), from_src);
        total = total + w;
    }
    return acc / total;
}

fn blur_x(uv: vec2<f32>) -> vec4<f32> {
    return blur_line(uv, vec2<f32>(1.0, 0.0), true);
}

fn blur_y(uv: vec2<f32>) -> vec4<f32> {
    return blur_line(uv, vec2<f32>(0.0, 1.0), false);
}

fn effect(uv: vec2<f32>) -> vec4<f32> {
    let repeat = params.repeat_edges > 0.5;
    if (repeat && (any(uv < vec2<f32>(0.0)) || any(uv > vec2<f32>(1.0)))) {
        return vec4<f32>(0.0);
    }
    // below a pixel the half-size passes would soften more than asked: fade from the sharp picture
    let sigma = params.radius * oc_frame.size.y / 3.0;
    let blurred = oc_prev(select(uv, inside(uv, 2.0 * oc_frame.texel), repeat));
    return mix(oc_src(uv), blurred, smoothstep(0.25, 1.0, sigma));
}
