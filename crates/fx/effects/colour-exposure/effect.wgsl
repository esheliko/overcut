// Exposure: a gain of 2^stops on linear light (what a camera's exposure does), then a midtone gamma (>1 brightens the middle, black and white stay).
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let c = oc_src(uv);
    if (c.a <= 0.0) { return c; }
    var rgb = max(oc_unpremul(c).rgb, vec3<f32>(0.0)) * exp2(params.exposure);
    rgb = pow(rgb, vec3<f32>(1.0 / params.gamma));
    return oc_premul(vec4<f32>(rgb, c.a));
}
