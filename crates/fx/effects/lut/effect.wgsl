// LUT: looks the picture up in a 3D colour cube (the `lut` parameter, a .cube file). Cubes are made for display-encoded video (sRGB / Rec.709
// curve), not linear light, so the lookup happens on the encoded, un-premultiplied colour and the result is decoded back. No cube bound: identity.
fn lut_encode(c: vec3<f32>) -> vec3<f32> {
    return select(1.055 * pow(c, vec3<f32>(1.0 / 2.4)) - 0.055, c * 12.92, c <= vec3<f32>(0.0031308));
}
fn lut_decode(c: vec3<f32>) -> vec3<f32> {
    return select(pow((c + 0.055) / 1.055, vec3<f32>(2.4)), c / 12.92, c <= vec3<f32>(0.04045));
}
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let c = oc_unpremul(oc_src(uv));
    let graded = lut_decode(oc_lut_3d(lut_encode(clamp(c.rgb, vec3<f32>(0.0), vec3<f32>(1.0)))));
    return oc_premul(vec4<f32>(mix(c.rgb, graded, params.strength), c.a));
}
