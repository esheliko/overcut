// Curves: a tone curve per channel (red, green, blue) followed by a master curve. Each curve passes through four points at input 0, 1/3, 2/3
// and 1 (the parameters are their outputs) and is a monotone cubic through them, so it never overshoots between points. Like LUTs, curves are
// made for display-encoded colour: encode, bend, decode. Pure per-pixel maths from the parameters (no texture), so every point can be keyframed.
fn enc(c: f32) -> f32 {
    return select(1.055 * pow(c, 1.0 / 2.4) - 0.055, c * 12.92, c <= 0.0031308);
}
fn dec(c: f32) -> f32 {
    return select(pow((c + 0.055) / 1.055, 2.4), c / 12.92, c <= 0.04045);
}

// harmonic mean of two secants (0 when their signs differ): the tangent that keeps the cubic monotone
fn tangent(a: f32, b: f32) -> f32 {
    return select(0.0, 2.0 * a * b / (a + b), a * b > 1e-9);
}

fn curve(x: f32, y0: f32, y1: f32, y2: f32, y3: f32) -> f32 {
    let h = 1.0 / 3.0;
    let d0 = (y1 - y0) / h;
    let d1 = (y2 - y1) / h;
    let d2 = (y3 - y2) / h;
    let m0 = d0;
    let m1 = tangent(d0, d1);
    let m2 = tangent(d1, d2);
    let m3 = d2;
    let seg = min(floor(x * 3.0), 2.0);
    let t = x * 3.0 - seg;
    var ya = y0; var yb = y1; var ma = m0; var mb = m1;
    if (seg > 1.5) { ya = y2; yb = y3; ma = m2; mb = m3; }
    else if (seg > 0.5) { ya = y1; yb = y2; ma = m1; mb = m2; }
    let t2 = t * t;
    let t3 = t2 * t;
    return (2.0 * t3 - 3.0 * t2 + 1.0) * ya + (t3 - 2.0 * t2 + t) * h * ma + (-2.0 * t3 + 3.0 * t2) * yb + (t3 - t2) * h * mb;
}

fn effect(uv: vec2<f32>) -> vec4<f32> {
    let u = oc_unpremul(oc_src(uv));
    let e = clamp(vec3<f32>(enc(clamp(u.r, 0.0, 1.0)), enc(clamp(u.g, 0.0, 1.0)), enc(clamp(u.b, 0.0, 1.0))), vec3<f32>(0.0), vec3<f32>(1.0));
    var o = vec3<f32>(
        curve(e.r, params.r0, params.r1, params.r2, params.r3),
        curve(e.g, params.g0, params.g1, params.g2, params.g3),
        curve(e.b, params.b0, params.b1, params.b2, params.b3));
    o = clamp(o, vec3<f32>(0.0), vec3<f32>(1.0));
    o = clamp(vec3<f32>(
        curve(o.r, params.m0, params.m1, params.m2, params.m3),
        curve(o.g, params.m0, params.m1, params.m2, params.m3),
        curve(o.b, params.m0, params.m1, params.m2, params.m3)), vec3<f32>(0.0), vec3<f32>(1.0));
    return oc_premul(vec4<f32>(vec3<f32>(dec(o.r), dec(o.g), dec(o.b)), u.a));
}
