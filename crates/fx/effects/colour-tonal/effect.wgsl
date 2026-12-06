// Highlights, shadows, whites, blacks: each is a gain in stops weighted by a smooth mask on the pixel's brightness (measured on the perceptual,
// gamma-encoded value, so the masks sit where the eye puts "shadows" and "highlights"). One gain on all channels keeps the colour ratio.
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let c = oc_src(uv);
    if (c.a <= 0.0) { return c; }
    let rgb = max(oc_unpremul(c).rgb, vec3<f32>(0.0));
    let p = pow(clamp(oc_luma(rgb), 0.0, 1.0), 1.0 / 2.2);
    let wh = smoothstep(0.5, 1.0, p);
    let wb = 1.0 - smoothstep(0.0, 0.5, p);
    let wt = smoothstep(0.85, 1.0, p);
    let wk = 1.0 - smoothstep(0.0, 0.15, p);
    let stops = 1.5 * (params.highlights * wh + params.shadows * wb) + 1.0 * (params.whites * wt + params.blacks * wk);
    return oc_premul(vec4<f32>(rgb * exp2(stops), c.a));
}
