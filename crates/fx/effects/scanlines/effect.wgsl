// Scanlines: Thin dark lines across the picture, like a monitor. (T2-04, ADR 0022). Premultiplied linear in and out.
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let p = oc_src(uv);
    let k = 1.0 - params.strength * (0.5 + 0.5 * cos(uv.y * params.lines * 6.2831853));
    return vec4<f32>(p.rgb * k, p.a);
}
