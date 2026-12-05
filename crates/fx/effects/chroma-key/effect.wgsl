// Chroma key: Removes a screen colour (green, blue) and calms the colour it spilled onto the subject. Chroma key with spill suppression (T2-01). Premultiplied linear in and out.
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let p = oc_src(uv);
    if (p.a <= 0.0) { return p; }
    let c = p.rgb / p.a;
    // chroma distance in display-encoded (about sqrt) Cb/Cr: brightness changes barely move it
    let e = sqrt(max(c, vec3<f32>(0.0)));
    let ke = sqrt(max(params.key.rgb, vec3<f32>(0.0)));
    let y = oc_luma(e);
    let ky = oc_luma(ke);
    let cc = vec2<f32>((e.b - y) / 1.8556, (e.r - y) / 1.5748);
    let kc = vec2<f32>((ke.b - ky) / 1.8556, (ke.r - ky) / 1.5748);
    let d = length(cc - kc);
    let t0 = params.tolerance * 0.5;
    let matte = smoothstep(t0, t0 + params.softness * 0.5 + 0.0001, d);
    if (params.show_matte > 0.5) { return vec4<f32>(vec3<f32>(matte * p.a), p.a); }
    // spill: pull the pixel's chroma back along the key's chroma direction
    let kd = kc / max(length(kc), 0.0001);
    let along = max(dot(cc, kd), 0.0);
    let cc2 = cc - kd * along * params.spill;
    let r = y + 1.5748 * cc2.y;
    let b = y + 1.8556 * cc2.x;
    let g = (y - 0.2126 * r - 0.0722 * b) / 0.7152;
    let e2 = clamp(vec3<f32>(r, g, b), vec3<f32>(0.0), vec3<f32>(1.0));
    let out_a = p.a * matte;
    return vec4<f32>(e2 * e2 * out_a, out_a);
}
