// Light leak: A drifting wash of warm light, as from a leaky film back. (T2-04, ADR 0022). Premultiplied linear in and out.
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let tt = oc_frame.time + params.offset;
    let aspect = oc_frame.size.x / oc_frame.size.y;
    let p = oc_src(uv);
    let t = tt * params.drift;
    let ctr = vec2<f32>(0.85 + 0.1 * sin(t), 0.2 + 0.1 * cos(t * 0.7));
    let d = length((uv - ctr) * vec2<f32>(aspect, 1.0));
    let k = exp(-d * d * 3.0) * params.amount;
    let leak = params.colour.rgb * k * p.a;
    // screen-like: adds light but never passes the picture's own alpha
    return vec4<f32>(p.rgb + leak * (vec3<f32>(p.a) - p.rgb), p.a);
}
