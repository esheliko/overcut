// Dip to colour: Fades out to a colour, then in to the next clip. (T1-05, ADR 0022). progress 0 is exactly the outgoing picture, 1 exactly the incoming.
fn transition(uv: vec2<f32>, progress: f32) -> vec4<f32> {
    let h = params.hold;
    let w = 0.5 - h * 0.5;
    let k1 = clamp(progress / w, 0.0, 1.0);
    let k2 = clamp((progress - (0.5 + h * 0.5)) / w, 0.0, 1.0);
    let col = oc_premul(params.colour);
    return mix(mix(oc_from(uv), col, k1), oc_to(uv), k2);
}
