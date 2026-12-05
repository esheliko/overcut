// CRT screen: A curved tube with scanlines and dark corners. (T2-04, ADR 0022). Premultiplied linear in and out.
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let p = (uv - vec2<f32>(0.5)) * 2.0;
    let q = p * (1.0 + params.curve * dot(p, p) * 0.5);
    let u = q * 0.5 + vec2<f32>(0.5);
    var inside = 1.0;
    if (u.x < 0.0 || u.x > 1.0 || u.y < 0.0 || u.y > 1.0) { inside = 0.0; }
    let c = oc_src(u);
    let line = 1.0 - params.scan * (0.5 + 0.5 * cos(uv.y * oc_frame.size.y * 3.14159265));
    let corner = 1.0 - 0.35 * smoothstep(0.6, 1.4, length(q));
    return c * (line * corner * inside);
}
