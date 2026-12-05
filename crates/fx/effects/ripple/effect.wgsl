// Ripple: Rings travel out from a point, like a stone in water. (T2-04, ADR 0022). Premultiplied linear in and out.
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let tt = oc_frame.time + params.offset;
    let aspect = oc_frame.size.x / oc_frame.size.y;
    let d = (uv - params.centre) * vec2<f32>(aspect, 1.0);
    let r = length(d);
    let dir = d / max(r, 0.0001);
    let w = sin(r * params.frequency * 6.2831853 - tt * params.speed) * params.amount * exp(-r * 1.5);
    return oc_src(clamp(uv + dir * w / vec2<f32>(aspect, 1.0), vec2<f32>(0.0), vec2<f32>(1.0)));
}
