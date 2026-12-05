// Cut: A hard cut to the next clip at a chosen moment. (T1-05, ADR 0022). progress 0 is exactly the outgoing picture, 1 exactly the incoming.
fn transition(uv: vec2<f32>, progress: f32) -> vec4<f32> {
    if (progress < params.at) { return oc_from(uv); }
    return oc_to(uv);
}
