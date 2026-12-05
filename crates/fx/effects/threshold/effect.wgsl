// Black and white: Pure black and pure white, split at a brightness you choose. (T2-04, ADR 0022). Premultiplied linear in and out.
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let p = oc_src(uv);
    let c = oc_unpremul(p);
    let l = sqrt(clamp(oc_luma(c.rgb), 0.0, 1.0));
    let v = smoothstep(params.level - params.softness * 0.5 - 0.001, params.level + params.softness * 0.5 + 0.001, l);
    return vec4<f32>(vec3<f32>(v * v * p.a), p.a);
}
