// Strobe: Flashes white on a beat. (T2-04, ADR 0022). Premultiplied linear in and out.
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let tt = oc_frame.time + params.offset;
    let p = oc_src(uv);
    let on = select(0.0, 1.0, fract(tt * params.rate) < params.duty);
    return vec4<f32>(p.rgb + (vec3<f32>(p.a) - p.rgb) * on * params.amount, p.a);
}
