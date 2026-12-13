// Kaleidoscope: Folds the picture into a rotating ring of mirrored wedges. (T2-04, ADR 0022). Premultiplied linear in and out.
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let aspect = oc_frame.size.x / oc_frame.size.y;
    let p = (uv - vec2<f32>(0.5)) * vec2<f32>(aspect, 1.0);
    let r = length(p);
    let seg = 6.2831853 / params.segments;
    var a = atan2(p.y, p.x) + params.angle;
    a = a - seg * floor(a / seg);
    a = abs(a - seg * 0.5);
    let q = vec2<f32>(cos(a), sin(a)) * r / params.zoom;
    let u = q / vec2<f32>(aspect, 1.0) + vec2<f32>(0.5);
    return oc_src(clamp(u, vec2<f32>(0.0), vec2<f32>(1.0)));
}
