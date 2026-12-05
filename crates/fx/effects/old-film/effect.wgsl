// Old film: Faded sepia with scratches, dust and flicker. (T2-04, ADR 0022). Premultiplied linear in and out.
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let tt = oc_frame.time + params.offset;
    let p = oc_src(uv);
    let c = oc_unpremul(p);
    let l = oc_luma(c.rgb);
    var rgb = mix(c.rgb, vec3<f32>(l) * vec3<f32>(1.1, 0.85, 0.6), 0.8 * params.amount);
    let f = floor(tt * 12.0);
    let sx = oc_hash(vec2<f32>(f, 9.0));
    let scratch = 1.0 - smoothstep(0.0, 0.004, abs(uv.x - sx)) ;
    rgb = rgb + vec3<f32>(scratch * 0.5 * params.amount * step(0.6, oc_hash(vec2<f32>(f, 5.0))));
    let px = floor(uv * oc_frame.size);
    rgb = rgb + vec3<f32>((oc_hash(px + vec2<f32>(f * 13.0, 1.0)) - 0.5) * 0.12 * params.amount);
    rgb = rgb * (1.0 + (oc_hash(vec2<f32>(f, 3.0)) - 0.5) * 0.2 * params.amount);
    let d = length(uv - vec2<f32>(0.5));
    rgb = rgb * (1.0 - 0.5 * params.amount * smoothstep(0.35, 0.8, d));
    return vec4<f32>(clamp(rgb, vec3<f32>(0.0), vec3<f32>(1.0)) * p.a, p.a);
}
