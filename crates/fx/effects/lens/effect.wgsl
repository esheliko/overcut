// Lens distortion: Bulges the picture outward (barrel) or pinches it in. (T2-04, ADR 0022). Premultiplied linear in and out.
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let p = (uv - vec2<f32>(0.5)) * 2.0;
    let u = p * (1.0 + params.amount * dot(p, p) * 0.5) * 0.5 + vec2<f32>(0.5);
    return oc_src(u);
}
