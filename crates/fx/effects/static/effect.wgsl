// TV static: Noise snow over the picture, like a dead channel. (T2-04, ADR 0022). Premultiplied linear in and out.
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let tt = oc_frame.time + params.offset;
    let p = oc_src(uv);
    let px = floor(uv * oc_frame.size / params.grain);
    let n = oc_hash(px + vec2<f32>(floor(tt * 24.0) * 31.0, 7.0));
    return vec4<f32>(mix(p.rgb, vec3<f32>(n * p.a), params.amount), p.a);
}
