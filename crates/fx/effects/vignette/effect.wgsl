// Vignette: blends the picture toward `colour` with distance from the centre. Distance 1.0 is the middle of each edge: an ellipse fitted to the
// picture at roundness 0, a circle at roundness 1. A pure per-pixel effect (one sample).
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let c = oc_src(uv);
    let aspect = oc_frame.size.x / oc_frame.size.y;
    var d = (uv - vec2<f32>(0.5)) * 2.0;
    d.x = d.x * mix(1.0, aspect, params.roundness);
    let k = smoothstep(params.size, params.size + params.softness, length(d)) * params.amount * params.colour.a;
    // premultiplied: the tint covers the picture where it is, the transparent parts stay transparent
    return vec4<f32>(mix(c.rgb, params.colour.rgb * c.a, k), c.a);
}
