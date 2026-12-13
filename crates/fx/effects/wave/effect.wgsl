// Wave: Sways the picture sideways in a wave. (T2-04, ADR 0022). Premultiplied linear in and out.
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let tt = oc_frame.time + params.offset;
    let x = uv.x + sin(uv.y * params.frequency * 6.2831853 + tt * params.speed) * params.amount;
    return oc_src(vec2<f32>(clamp(x, 0.0, 1.0), uv.y));
}
