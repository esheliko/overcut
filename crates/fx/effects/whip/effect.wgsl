// Whip pan: A fast motion-blurred pan into the next clip. (T1-05, ADR 0022). progress 0 is exactly the outgoing picture, 1 exactly the incoming.
fn in01(u: vec2<f32>) -> bool { return u.x >= 0.0 && u.x <= 1.0 && u.y >= 0.0 && u.y <= 1.0; }
fn dir_of(i: f32) -> vec2<f32> { if (i < 0.5) { return vec2<f32>(1.0, 0.0); } if (i < 1.5) { return vec2<f32>(-1.0, 0.0); } if (i < 2.5) { return vec2<f32>(0.0, 1.0); } return vec2<f32>(0.0, -1.0); }
fn reveal(t: f32, progress: f32, s: f32) -> f32 { let edge = progress * (1.0 + s) - s; return 1.0 - smoothstep(edge, edge + s, t); }
fn transition(uv: vec2<f32>, progress: f32) -> vec4<f32> {
    let d = dir_of(params.direction);
    let b = params.blur * 4.0 * progress * (1.0 - progress);
    var a = vec4<f32>(0.0);
    var c = vec4<f32>(0.0);
    for (var i = 0; i < 8; i = i + 1) {
        let o = (f32(i) / 7.0 - 0.5) * b;
        let q = clamp(uv + d * o, vec2<f32>(0.0), vec2<f32>(1.0));
        a = a + oc_from(q);
        c = c + oc_to(q);
    }
    return mix(a * 0.125, c * 0.125, smoothstep(0.4, 0.6, progress));
}
