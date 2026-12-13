// Contrast: a power curve around the pivot (linear light; 0.18 = photographic middle grey), so the pivot stays put and 0 is a no-op.
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let c = oc_src(uv);
    if (c.a <= 0.0) { return c; }
    let rgb = max(oc_unpremul(c).rgb, vec3<f32>(0.0));
    let k = exp2(params.contrast);
    return oc_premul(vec4<f32>(pow(rgb / params.pivot, vec3<f32>(k)) * params.pivot, c.a));
}
