// Zoom pulse: The picture breathes in on a beat. (T2-04, ADR 0022). Premultiplied linear in and out.
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let tt = oc_frame.time + params.offset;
    let k = 0.5 + 0.5 * sin(tt * params.rate * 6.2831853);
    let scale = 1.0 + params.amount * k * k * k;
    return oc_src((uv - vec2<f32>(0.5)) / scale + vec2<f32>(0.5));
}
