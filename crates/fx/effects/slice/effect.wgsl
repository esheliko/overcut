// Slice: Cuts the picture into strips and slides each one sideways. (T2-04, ADR 0022). Premultiplied linear in and out.
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let row = floor(uv.y * params.slices);
    let s = (oc_hash(vec2<f32>(row, params.seed)) - 0.5) * 2.0 * params.amount;
    return oc_src(vec2<f32>(clamp(uv.x + s, 0.0, 1.0), uv.y));
}
