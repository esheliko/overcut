// Tile: Repeats the picture in a grid. (T2-04, ADR 0022). Premultiplied linear in and out.
fn effect(uv: vec2<f32>) -> vec4<f32> {
    return oc_src(fract(uv * params.count));
}
