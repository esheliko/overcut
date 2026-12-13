// Swirl: Twists the picture around a point. (T2-04, ADR 0022). Premultiplied linear in and out.
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let aspect = oc_frame.size.x / oc_frame.size.y;
    let p = (uv - params.centre) * vec2<f32>(aspect, 1.0);
    let k = smoothstep(params.radius, 0.0, length(p));
    let a = params.amount * k * k;
    let s = sin(a);
    let c = cos(a);
    let q = vec2<f32>(p.x * c - p.y * s, p.x * s + p.y * c);
    return oc_src(clamp(q / vec2<f32>(aspect, 1.0) + params.centre, vec2<f32>(0.0), vec2<f32>(1.0)));
}
