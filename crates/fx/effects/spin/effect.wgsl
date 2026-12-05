// Spin: Both clips rotate through the cut. (T1-05, ADR 0022). progress 0 is exactly the outgoing picture, 1 exactly the incoming.
fn rot(p: vec2<f32>, a: f32) -> vec2<f32> { let c = cos(a); let s = sin(a); return vec2<f32>(c * p.x - s * p.y, s * p.x + c * p.y); }
fn transition(uv: vec2<f32>, progress: f32) -> vec4<f32> {
    let aspect = oc_frame.size.x / oc_frame.size.y;
    let sq = vec2<f32>(aspect, 1.0);
    let p = (uv - vec2<f32>(0.5)) * sq;
    let zf = 1.0 + params.zoom * progress;
    let zt = 1.0 + params.zoom * (1.0 - progress);
    let qa = rot(p, -params.turn * progress) / zf / sq + vec2<f32>(0.5);
    let qb = rot(p, params.turn * (1.0 - progress)) * zt / sq + vec2<f32>(0.5);
    let a = oc_from(clamp(qa, vec2<f32>(0.0), vec2<f32>(1.0)));
    let b = oc_to(clamp(qb, vec2<f32>(0.0), vec2<f32>(1.0)));
    return mix(a, b, smoothstep(0.0, 1.0, progress));
}
