// Cinema bars: Black bars top and bottom for a widescreen look. (T2-04, ADR 0022). Premultiplied linear in and out.
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let p = oc_src(uv);
    let d = min(uv.y, 1.0 - uv.y);
    let k = 1.0 - smoothstep(params.size - params.softness - 0.0005, params.size + 0.0005, d);
    return vec4<f32>(mix(p.rgb, params.colour.rgb * p.a, k), p.a);
}
