// Emboss: Raises the picture into a grey relief lit from one side. (T2-04, ADR 0022). Premultiplied linear in and out.
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let d = vec2<f32>(cos(params.angle), sin(params.angle)) * oc_frame.texel;
    let a = oc_luma(oc_src(uv + d).rgb);
    let b = oc_luma(oc_src(uv - d).rgb);
    let p = oc_src(uv);
    let v = clamp(0.2 + (a - b) * params.depth, 0.0, 1.0);
    return vec4<f32>(vec3<f32>(v * p.a), p.a);
}
