// Posterize: Cuts colours down to a few flat levels. (T2-04, ADR 0022). Premultiplied linear in and out.
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let p = oc_src(uv);
    let c = oc_unpremul(p);
    let e = sqrt(max(c.rgb, vec3<f32>(0.0)));
    let q = floor(e * params.levels + vec3<f32>(0.5)) / params.levels;
    return vec4<f32>(q * q * p.a, p.a);
}
