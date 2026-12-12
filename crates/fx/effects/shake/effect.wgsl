// Shake: Jolts the picture around like a handheld camera. (T2-04, ADR 0022). Premultiplied linear in and out.
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let tt = oc_frame.time + params.offset;
    let t = floor(tt * params.speed);
    let o = (vec2<f32>(oc_hash(vec2<f32>(t, 1.0)), oc_hash(vec2<f32>(t, 2.0))) - vec2<f32>(0.5)) * 2.0 * params.amount;
    return oc_src(uv + o * vec2<f32>(oc_frame.size.y / oc_frame.size.x, 1.0));
}
