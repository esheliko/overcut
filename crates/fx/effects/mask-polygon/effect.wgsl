// Where the picture shows (M4 T2-02). Everything is measured in pixels of the picture, so a circle stays round and a rotation does not shear
// whatever the picture's shape. `d` is the signed distance to the outline (negative inside).
fn mask_cover(d: f32) -> f32 {
    // feather is a fraction of the height; at 0 the edge is a one-pixel anti-aliased ramp
    let w = max(params.feather * oc_frame.size.y, 1.0);
    let t = clamp(0.5 - d / w, 0.0, 1.0);
    var k = t * t * (3.0 - 2.0 * t);
    if (params.invert > 0.5) {
        k = 1.0 - k;
    }
    // opacity: 1 = the mask as drawn, 0 = no mask
    return 1.0 - params.opacity * (1.0 - k);
}

// The point in the shape's own (unrotated, centred) axes, in pixels.
fn mask_local(uv: vec2<f32>) -> vec2<f32> {
    let p = (uv - params.centre) * oc_frame.size;
    let c = cos(params.rotation);
    let s = sin(params.rotation);
    return vec2<f32>(p.x * c + p.y * s, p.y * c - p.x * s);
}

fn effect(uv: vec2<f32>) -> vec4<f32> {
    let c = oc_src(uv);
    let pl = mask_local(uv);
    let box = params.size * oc_frame.size;
    var pts = array<vec2<f32>, 10>(params.p0,params.p1,params.p2,params.p3,params.p4,params.p5,params.p6,params.p7,params.p8,params.p9);
    var best = 1.0e9;
    var inside = false;
    var prev = pts[9] * box;
    for (var i = 0; i < 10; i = i + 1) {
        let a = prev;
        let b = pts[i] * box;
        prev = b;
        let e = b - a;
        let w = pl - a;
        let t = clamp(dot(w, e) / max(dot(e, e), 0.00000001), 0.0, 1.0);
        best = min(best, length(w - e * t));
        // even-odd crossing of a ray towards +x
        if ((a.y > pl.y) != (b.y > pl.y) && pl.x < a.x + (pl.y - a.y) / (b.y - a.y) * e.x) {
            inside = !inside;
        }
    }
    return c * mask_cover(select(best, -best, inside));
}
