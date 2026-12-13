// Split wipe: The next clip opens from the centre like doors. (T1-05, ADR 0022). progress 0 is exactly the outgoing picture, 1 exactly the incoming.
fn in01(u: vec2<f32>) -> bool { return u.x >= 0.0 && u.x <= 1.0 && u.y >= 0.0 && u.y <= 1.0; }
fn dir_of(i: f32) -> vec2<f32> { if (i < 0.5) { return vec2<f32>(1.0, 0.0); } if (i < 1.5) { return vec2<f32>(-1.0, 0.0); } if (i < 2.5) { return vec2<f32>(0.0, 1.0); } return vec2<f32>(0.0, -1.0); }
fn reveal(t: f32, progress: f32, s: f32) -> f32 { let edge = progress * (1.0 + s) - s; return 1.0 - smoothstep(edge, edge + s, t); }
fn transition(uv: vec2<f32>, progress: f32) -> vec4<f32> {
    var t = abs(uv.x - 0.5) * 2.0;
    if (params.axis > 0.5) { t = abs(uv.y - 0.5) * 2.0; }
    if (params.close > 0.5) { t = 1.0 - t; }
    return mix(oc_from(uv), oc_to(uv), reveal(t, progress, params.softness));
}
