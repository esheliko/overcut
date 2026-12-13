// White balance as per-channel gains in linear light: temperature trades blue for red, tint trades green for magenta. Gains are normalised so the
// brightness of white does not move.
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let c = oc_src(uv);
    if (c.a <= 0.0) { return c; }
    var g = vec3<f32>(exp2(0.6 * params.temperature), exp2(-0.4 * params.tint), exp2(-0.6 * params.temperature));
    g = g / oc_luma(g);
    return oc_premul(vec4<f32>(max(oc_unpremul(c).rgb, vec3<f32>(0.0)) * g, c.a));
}
