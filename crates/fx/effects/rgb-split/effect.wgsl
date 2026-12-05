// RGB split: red is read from one side, blue from the other, green in place. `amount` is a fraction of the picture's height, so the look is the
// same at any preview or export size. A neighbourhood effect (three samples at sub-pixel offsets).
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let dir = vec2<f32>(cos(params.angle), sin(params.angle));
    let o = dir * params.amount * vec2<f32>(oc_frame.size.y / oc_frame.size.x, 1.0);
    let r = oc_src(uv + o);
    let g = oc_src(uv);
    let b = oc_src(uv - o);
    // premultiplied stays valid: every channel is at most its own sample's alpha, which is at most the largest
    return vec4<f32>(r.r, g.g, b.b, max(max(r.a, g.a), b.a));
}
