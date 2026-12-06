// Pixelate: Both clips break into blocks and resolve into the next. (T1-05, ADR 0022). progress 0 is exactly the outgoing picture, 1 exactly the incoming.
fn transition(uv: vec2<f32>, progress: f32) -> vec4<f32> {
    let m = 1.0 - abs(2.0 * progress - 1.0);
    let aspect = oc_frame.size.x / oc_frame.size.y;
    let n = vec2<f32>(mix(512.0, params.cells, m));
    let g = n * vec2<f32>(1.0, 1.0 / aspect);
    var u = uv;
    if (m > 0.0) { u = (floor(uv * g) + vec2<f32>(0.5)) / g; }
    return mix(oc_from(u), oc_to(u), smoothstep(0.4, 0.6, progress));
}
