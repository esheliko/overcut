// VHS: Wobbling lines, smeared colour, scanlines and tape noise. (T2-04, ADR 0022). Premultiplied linear in and out.
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let tt = oc_frame.time + params.offset;
    let px = floor(uv * oc_frame.size);
    let wob = sin(uv.y * 40.0 + tt * 3.0) * 0.002 * params.amount + (oc_hash(vec2<f32>(px.y, floor(tt * 24.0))) - 0.5) * 0.004 * params.amount;
    let u = vec2<f32>(clamp(uv.x + wob, 0.0, 1.0), uv.y);
    let o = vec2<f32>(0.004 * params.amount, 0.0);
    let r = oc_src(u + o);
    let g = oc_src(u);
    let b = oc_src(u - o);
    let a = g.a;
    var rgb = vec3<f32>(r.r, g.g, b.b);
    rgb = mix(vec3<f32>(oc_luma(rgb)), rgb, 0.8);
    let scan = 1.0 - 0.15 * params.amount * (0.5 + 0.5 * cos(px.y * 3.14159265));
    let n = (oc_hash(px + vec2<f32>(floor(tt * 30.0) * 17.0, 0.0)) - 0.5) * 0.08 * params.amount;
    return vec4<f32>(clamp(rgb * scan + vec3<f32>(n * a), vec3<f32>(0.0), vec3<f32>(a)), a);
}
