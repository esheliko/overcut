// Wipe: a straight edge moves across the picture along `angle` (0 = left to right), measured in square pixels so the angle is true on any shape.
// The edge starts fully before the first corner and ends fully past the last, so progress 0 and 1 are exactly the outgoing and incoming pictures.
fn transition(uv: vec2<f32>, progress: f32) -> vec4<f32> {
    let dir = vec2<f32>(cos(params.angle), sin(params.angle));
    let aspect = oc_frame.size.x / oc_frame.size.y;
    let p = (uv - vec2<f32>(0.5)) * vec2<f32>(aspect, 1.0);
    let ext = abs(dir.x) * aspect * 0.5 + abs(dir.y) * 0.5;
    let t = (dot(p, dir) + ext) / (2.0 * ext);
    let s = params.softness;
    let edge = progress * (1.0 + s) - s;
    let k = 1.0 - smoothstep(edge, edge + s, t);
    return mix(oc_from(uv), oc_to(uv), k);
}
