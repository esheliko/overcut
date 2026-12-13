// Halftone: Prints the picture as a grid of dots. (T2-04, ADR 0022). Premultiplied linear in and out.
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let aspect = oc_frame.size.x / oc_frame.size.y;
    let p = oc_src(uv);
    let g = vec2<f32>(params.cells, params.cells / aspect);
    let cell = uv * g;
    let local = fract(cell) - vec2<f32>(0.5);
    let l = sqrt(clamp(oc_luma(oc_unpremul(oc_src((floor(cell) + vec2<f32>(0.5)) / g)).rgb), 0.0, 1.0));
    let r = (1.0 - l) * 0.7;
    let dot_ = 1.0 - smoothstep(r - 0.08, r + 0.08, length(local));
    let ink = 1.0 - dot_;
    return vec4<f32>(mix(p.rgb, p.rgb * ink, params.amount), p.a);
}
