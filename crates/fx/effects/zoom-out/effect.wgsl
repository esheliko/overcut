// Zoom out: The current clip shrinks away as the next zooms out to fit. (T1-05, ADR 0022). progress 0 is exactly the outgoing picture, 1 exactly the incoming.
fn transition(uv: vec2<f32>, progress: f32) -> vec4<f32> {
    let c = vec2<f32>(0.5);
    let st = params.strength;
    let sf = 1.0 / (1.0 + st * progress);
    let sd = 1.0 + st * (1.0 - progress);
    let a = oc_from(clamp(c + (uv - c) / sf, vec2<f32>(0.0), vec2<f32>(1.0)));
    let b = oc_to(clamp(c + (uv - c) / sd, vec2<f32>(0.0), vec2<f32>(1.0)));
    return mix(a, b, smoothstep(0.0, 1.0, progress));
}
