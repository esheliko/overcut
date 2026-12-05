// Sharpen (unsharp mask): the picture plus `amount` times its difference from a 9-tap blur. `radius` is a fraction of the picture height, so the
// preview and the export match. The result stays between 0 and the layer's alpha.
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let c = oc_src(uv);
    let r = params.radius * oc_frame.size.y * oc_frame.texel;
    let h = vec2<f32>(r.x, 0.0);
    let v = vec2<f32>(0.0, r.y);
    let blur = (4.0 * c + 2.0 * (oc_src(uv + h) + oc_src(uv - h) + oc_src(uv + v) + oc_src(uv - v))
        + oc_src(uv + h + v) + oc_src(uv + h - v) + oc_src(uv - h + v) + oc_src(uv - h - v)) / 16.0;
    let out_rgb = clamp(c.rgb + params.amount * (c.rgb - blur.rgb), vec3<f32>(0.0), vec3<f32>(c.a));
    return vec4<f32>(out_rgb, c.a);
}
