// Directional blur: averages 25 samples along a line through the pixel (a tent-weighted box, one pass). `length` is the full smear as a fraction
// of the picture height. Samples are clamped to the picture, so a full-frame clip keeps clean edges.
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let dir = vec2<f32>(cos(params.angle), sin(params.angle));
    // uv units: a fraction of the height is size.y / size.x of the width
    let step_uv = dir * params.length * vec2<f32>(oc_frame.size.y / oc_frame.size.x, 1.0);
    var acc = vec4<f32>(0.0);
    var total = 0.0;
    for (var i = -12; i <= 12; i = i + 1) {
        let f = f32(i) / 12.0;
        let w = 1.0 - 0.5 * abs(f);
        acc = acc + w * oc_src(clamp(uv + step_uv * 0.5 * f, 0.5 * oc_frame.texel, vec2<f32>(1.0) - 0.5 * oc_frame.texel));
        total = total + w;
    }
    return acc / total;
}
