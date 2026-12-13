// Edge detect: Draws the outlines of shapes and fades the rest. (T2-04, ADR 0022). Premultiplied linear in and out.
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let o = oc_frame.texel * params.thickness;
    let tl = oc_luma(oc_src(uv + vec2<f32>(-o.x, -o.y)).rgb);
    let t = oc_luma(oc_src(uv + vec2<f32>(0.0, -o.y)).rgb);
    let tr = oc_luma(oc_src(uv + vec2<f32>(o.x, -o.y)).rgb);
    let l = oc_luma(oc_src(uv + vec2<f32>(-o.x, 0.0)).rgb);
    let r = oc_luma(oc_src(uv + vec2<f32>(o.x, 0.0)).rgb);
    let bl = oc_luma(oc_src(uv + vec2<f32>(-o.x, o.y)).rgb);
    let b = oc_luma(oc_src(uv + vec2<f32>(0.0, o.y)).rgb);
    let br = oc_luma(oc_src(uv + vec2<f32>(o.x, o.y)).rgb);
    let gx = (tr + 2.0 * r + br) - (tl + 2.0 * l + bl);
    let gy = (bl + 2.0 * b + br) - (tl + 2.0 * t + tr);
    let e = clamp(length(vec2<f32>(gx, gy)) * params.strength, 0.0, 1.0);
    let p = oc_src(uv);
    return vec4<f32>(mix(p.rgb, vec3<f32>(e * p.a), params.amount), p.a);
}
