// Chromatic aberration: Colours drift apart toward the corners, like a cheap lens. (T2-04, ADR 0022). Premultiplied linear in and out.
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let d = uv - vec2<f32>(0.5);
    let r = oc_src(vec2<f32>(0.5) + d * (1.0 + params.amount));
    let g = oc_src(uv);
    let b = oc_src(vec2<f32>(0.5) + d * (1.0 - params.amount));
    return vec4<f32>(r.r, g.g, b.b, max(max(r.a, g.a), b.a));
}
