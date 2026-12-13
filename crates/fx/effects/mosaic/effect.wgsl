// Mosaic: every square block shows the picture at its centre. `size` is the block edge as a fraction of the picture height (blocks stay square).
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let block = max(params.size * oc_frame.size.y, 1.0);
    let cell = floor(uv * oc_frame.size / block);
    return oc_src(min((cell + vec2<f32>(0.5)) * block / oc_frame.size, vec2<f32>(1.0) - 0.5 * oc_frame.texel));
}
