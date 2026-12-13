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
    let r = max(params.size * oc_frame.size * 0.5, vec2<f32>(0.5));
    var d: f32;
    if (params.shape > 0.5) {
        // ellipse: first-order distance estimate, exact on the axes and good within a pixel of the edge
        let k0 = length(pl / r);
        let k1 = length(pl / (r * r));
        d = select(-min(r.x, r.y), k0 * (k0 - 1.0) / k1, k1 > 0.000001);
    } else {
        let q = abs(pl) - r;
        d = length(max(q, vec2<f32>(0.0))) + min(max(q.x, q.y), 0.0);
    }
    return c * mask_cover(d);
}
