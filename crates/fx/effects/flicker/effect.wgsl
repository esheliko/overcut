// Film flicker: Brightness jitters from frame to frame, like an old projector. (T2-04, ADR 0022). Premultiplied linear in and out.
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let tt = oc_frame.time + params.offset;
    let p = oc_src(uv);
    let g = 1.0 + (oc_hash(vec2<f32>(floor(tt * params.speed), 3.0)) - 0.5) * 2.0 * params.amount;
    return vec4<f32>(min(p.rgb * g, vec3<f32>(p.a)), p.a);
}
