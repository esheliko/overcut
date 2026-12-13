// Duotone: Maps the picture's brightness between two colours. (T2-04, ADR 0022). Premultiplied linear in and out.
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let p = oc_src(uv);
    let c = oc_unpremul(p);
    let l = sqrt(clamp(oc_luma(c.rgb), 0.0, 1.0));
    let d = mix(params.shadow.rgb, params.highlight.rgb, l);
    return vec4<f32>(mix(c.rgb, d, params.amount) * p.a, p.a);
}
