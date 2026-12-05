// Mirror: Reflects one half of the picture onto the other. (T2-04, ADR 0022). Premultiplied linear in and out.
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let s = i32(params.side + 0.5);
    let m = params.centre;
    var u = uv;
    if (s == 0 && uv.x > m) { u.x = 2.0 * m - uv.x; }
    if (s == 1 && uv.x < m) { u.x = 2.0 * m - uv.x; }
    if (s == 2 && uv.y > m) { u.y = 2.0 * m - uv.y; }
    if (s == 3 && uv.y < m) { u.y = 2.0 * m - uv.y; }
    return oc_src(u);
}
