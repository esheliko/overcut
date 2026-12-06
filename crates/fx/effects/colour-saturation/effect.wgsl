// Saturation: scales the distance from the grey of the same brightness (-1 = black and white, +1 = double). Vibrance does the same, but less for
// pixels that are already colourful.
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let c = oc_src(uv);
    if (c.a <= 0.0) { return c; }
    let rgb = max(oc_unpremul(c).rgb, vec3<f32>(0.0));
    let l = oc_luma(rgb);
    let mx = max(rgb.r, max(rgb.g, rgb.b));
    let chroma = (mx - min(rgb.r, min(rgb.g, rgb.b))) / max(mx, 1e-4);
    let k = max((1.0 + params.saturation) * (1.0 + params.vibrance * (1.0 - clamp(chroma, 0.0, 1.0))), 0.0);
    return oc_premul(vec4<f32>(max(vec3<f32>(l) + (rgb - vec3<f32>(l)) * k, vec3<f32>(0.0)), c.a));
}
