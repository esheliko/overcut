// Invert: Turns every colour into its opposite. (T2-04, ADR 0022). Premultiplied linear in and out.
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let p = oc_src(uv);
    let c = oc_unpremul(p);
    let e = sqrt(max(c.rgb, vec3<f32>(0.0)));
    let i = vec3<f32>(1.0) - e;
    return vec4<f32>(mix(c.rgb, i * i, params.amount) * p.a, p.a);
}
