// Glitch: Torn strips, colour fringes and a jump to the next clip. (T1-05, ADR 0022). progress 0 is exactly the outgoing picture, 1 exactly the incoming.
fn transition(uv: vec2<f32>, progress: f32) -> vec4<f32> {
    let i = 4.0 * progress * (1.0 - progress);
    let row = floor(uv.y * params.rows);
    let tick = floor(progress * 12.0);
    let r = oc_hash(vec2<f32>(row, tick));
    let sh = vec2<f32>((r - 0.5) * params.strength * 0.4 * i, 0.0);
    let pick = oc_hash(vec2<f32>(row * 7.0 + 1.0, 3.0)) < progress;
    let u = uv + sh;
    let fr = vec2<f32>(0.01 * params.strength * i, 0.0);
    var cr = oc_from(u + fr);
    var cg = oc_from(u);
    var cb = oc_from(u - fr);
    if (pick) { cr = oc_to(u + fr); cg = oc_to(u); cb = oc_to(u - fr); }
    return vec4<f32>(cr.r, cg.g, cb.b, cg.a);
}
