// Colour wheels (lift / gamma / gain). Each wheel is a colour: its chroma (colour minus its own grey, so white = no tint) is added to the range's
// weight, and `level` brightens or darkens the range. Shadows act as lift (stronger toward black), highlights as gain (stronger toward white),
// midtones in between. Strength is deliberately gentle: a fully saturated wheel at full tint is an obvious but not destroyed picture.
fn wheel_chroma(c: vec3<f32>) -> vec3<f32> { return c - vec3<f32>(oc_luma(c)); }
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let c = oc_src(uv);
    if (c.a <= 0.0) { return c; }
    let rgb = max(oc_unpremul(c).rgb, vec3<f32>(0.0));
    let p = pow(clamp(oc_luma(rgb), 0.0, 1.0), 1.0 / 2.2);
    let ws = 1.0 - smoothstep(0.0, 0.6, p);
    let wh = smoothstep(0.4, 1.0, p);
    let wm = 1.0 - ws - wh;
    let wm2 = max(wm, 0.0);
    let tint = wheel_chroma(params.shadows.rgb) * ws + wheel_chroma(params.mids.rgb) * wm2 + wheel_chroma(params.highs.rgb) * wh;
    let stops = params.shadows_level * ws + params.mids_level * wm2 + params.highs_level * wh;
    let out = (rgb + tint * 0.5 * (rgb + vec3<f32>(0.02))) * exp2(stops);
    return oc_premul(vec4<f32>(max(out, vec3<f32>(0.0)), c.a));
}
