// Slide away: The current clip slides off and uncovers the next. (T1-05, ADR 0022). progress 0 is exactly the outgoing picture, 1 exactly the incoming.
fn in01(u: vec2<f32>) -> bool { return u.x >= 0.0 && u.x <= 1.0 && u.y >= 0.0 && u.y <= 1.0; }
fn dir_of(i: f32) -> vec2<f32> { if (i < 0.5) { return vec2<f32>(1.0, 0.0); } if (i < 1.5) { return vec2<f32>(-1.0, 0.0); } if (i < 2.5) { return vec2<f32>(0.0, 1.0); } return vec2<f32>(0.0, -1.0); }
fn reveal(t: f32, progress: f32, s: f32) -> f32 { let edge = progress * (1.0 + s) - s; return 1.0 - smoothstep(edge, edge + s, t); }
fn transition(uv: vec2<f32>, progress: f32) -> vec4<f32> {
    let d = dir_of(params.direction);
    let a = uv - d * progress;
    let b = uv + d * (1.0 - progress);
    let a2 = uv - d * progress;
    if (in01(a2)) { return oc_from(a2); }
    return oc_to(uv);
}
