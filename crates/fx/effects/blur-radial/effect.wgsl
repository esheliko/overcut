// Radial blur: 25 samples along a ray toward the centre (zoom) or along an arc around it (spin). `amount` is the zoom fraction, or the spin angle
// in units of 1 = about 57 degrees. One pass; samples are clamped to the picture.
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let aspect = oc_frame.size.x / oc_frame.size.y;
    let d = uv - params.centre;
    var acc = vec4<f32>(0.0);
    var total = 0.0;
    for (var i = -12; i <= 12; i = i + 1) {
        let f = f32(i) / 12.0;
        let w = 1.0 - 0.5 * abs(f);
        var p = uv;
        if (params.mode < 0.5) {
            p = params.centre + d * (1.0 + params.amount * 0.5 * f);
        } else {
            let a = params.amount * 0.5 * f;
            let q = vec2<f32>(d.x * aspect, d.y);
            let r = vec2<f32>(q.x * cos(a) - q.y * sin(a), q.x * sin(a) + q.y * cos(a));
            p = params.centre + vec2<f32>(r.x / aspect, r.y);
        }
        acc = acc + w * oc_src(clamp(p, 0.5 * oc_frame.texel, vec2<f32>(1.0) - 0.5 * oc_frame.texel));
        total = total + w;
    }
    return acc / total;
}
