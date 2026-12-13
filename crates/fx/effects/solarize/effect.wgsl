// Solarize: Flips the brightest tones to negative, like an over-exposed print. (T2-04, ADR 0022). Premultiplied linear in and out.
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let p = oc_src(uv);
    let c = oc_unpremul(p);
    let e = sqrt(max(c.rgb, vec3<f32>(0.0)));
    let f = mix(e, vec3<f32>(1.0) - e, smoothstep(vec3<f32>(params.level - 0.03), vec3<f32>(params.level + 0.03), e));
    return vec4<f32>(f * f * p.a, p.a);
}
