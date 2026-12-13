// Digital glitch: Strips of the picture jump sideways with colour fringes. (T2-04, ADR 0022). Premultiplied linear in and out.
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let tt = oc_frame.time + params.offset;
    let t = floor(tt * 10.0);
    let row = floor(uv.y * params.strips);
    var s = 0.0;
    if (oc_hash(vec2<f32>(row, t)) > 1.0 - params.amount * 0.5) { s = (oc_hash(vec2<f32>(row, t + 7.0)) - 0.5) * 0.3 * params.amount; }
    let on = select(0.0, 1.0, abs(s) > 0.0);
    let u = vec2<f32>(clamp(uv.x + s, 0.0, 1.0), uv.y);
    let f = vec2<f32>(0.01 * params.amount * on, 0.0);
    let r = oc_src(u + f);
    let g = oc_src(u);
    let b = oc_src(u - f);
    return vec4<f32>(r.r, g.g, b.b, max(max(r.a, g.a), b.a));
}
