// Flip: The clip turns over like a card to show the next. (T1-05, ADR 0022). progress 0 is exactly the outgoing picture, 1 exactly the incoming.
fn in01(u: vec2<f32>) -> bool { return u.x >= 0.0 && u.x <= 1.0 && u.y >= 0.0 && u.y <= 1.0; }
fn dir_of(i: f32) -> vec2<f32> { if (i < 0.5) { return vec2<f32>(1.0, 0.0); } if (i < 1.5) { return vec2<f32>(-1.0, 0.0); } if (i < 2.5) { return vec2<f32>(0.0, 1.0); } return vec2<f32>(0.0, -1.0); }
fn reveal(t: f32, progress: f32, s: f32) -> f32 { let edge = progress * (1.0 + s) - s; return 1.0 - smoothstep(edge, edge + s, t); }
fn transition(uv: vec2<f32>, progress: f32) -> vec4<f32> {
    let w = abs(cos(3.14159265 * progress));
    let bg = oc_premul(params.background);
    var q = uv;
    if (params.axis < 0.5) { q.x = (uv.x - 0.5) / max(w, 0.0001) + 0.5; } else { q.y = (uv.y - 0.5) / max(w, 0.0001) + 0.5; }
    if (progress < 0.5) { if (in01(q)) { return oc_from(q); } return bg; }
    if (in01(q)) { return oc_to(q); }
    return bg;
}
