// Dissolve: A smooth cross-fade between the two clips. (T1-05, ADR 0022). progress 0 is exactly the outgoing picture, 1 exactly the incoming.
fn transition(uv: vec2<f32>, progress: f32) -> vec4<f32> {
    let k = mix(progress, smoothstep(0.0, 1.0, progress), params.shaping);
    return mix(oc_from(uv), oc_to(uv), k);
}
