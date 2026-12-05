// Colour mixer: six hue families (red, yellow, green, cyan, blue, magenta), each with a hue shift (+-1 = +-30 degrees) and a saturation change.
// A pixel's weight in a family falls off linearly over 60 degrees around the family's hue (the weights sum to 1). Greys are left alone: the
// effect fades out with the pixel's own saturation. Brightness (luma) is kept.
fn hsl_hue_of(rgb: vec3<f32>) -> f32 {
    let mx = max(rgb.r, max(rgb.g, rgb.b));
    let d = mx - min(rgb.r, min(rgb.g, rgb.b));
    if (d <= 1e-6) { return 0.0; }
    var h = 0.0;
    if (mx == rgb.r) { h = (rgb.g - rgb.b) / d; if (h < 0.0) { h = h + 6.0; } }
    else if (mx == rgb.g) { h = (rgb.b - rgb.r) / d + 2.0; }
    else { h = (rgb.r - rgb.g) / d + 4.0; }
    return h; // 0..6, one unit per 60 degrees: 0 red, 1 yellow, 2 green, 3 cyan, 4 blue, 5 magenta
}
fn hsl_rgb_of(h: f32) -> vec3<f32> {
    let t = fract(h / 6.0 + vec3<f32>(0.0, 2.0 / 3.0, 1.0 / 3.0));
    return clamp(abs(t * 6.0 - vec3<f32>(3.0)) - vec3<f32>(1.0), vec3<f32>(0.0), vec3<f32>(1.0));
}
fn effect(uv: vec2<f32>) -> vec4<f32> {
    let c = oc_src(uv);
    if (c.a <= 0.0) { return c; }
    let rgb = max(oc_unpremul(c).rgb, vec3<f32>(0.0));
    let mx = max(rgb.r, max(rgb.g, rgb.b));
    let mn = min(rgb.r, min(rgb.g, rgb.b));
    let h = hsl_hue_of(rgb);
    let hues = array<f32, 6>(params.red_hue, params.yellow_hue, params.green_hue, params.cyan_hue, params.blue_hue, params.magenta_hue);
    let sats = array<f32, 6>(params.red_sat, params.yellow_sat, params.green_sat, params.cyan_sat, params.blue_sat, params.magenta_sat);
    var dh = 0.0;
    var ds = 0.0;
    for (var i = 0; i < 6; i = i + 1) {
        var d = abs(h - f32(i));
        d = min(d, 6.0 - d);
        let wgt = max(1.0 - d, 0.0);
        dh = dh + wgt * hues[i];
        ds = ds + wgt * sats[i];
    }
    let amount = clamp((mx - mn) / max(mx, 1e-4) * 4.0, 0.0, 1.0);
    let l = oc_luma(rgb);
    var out = vec3<f32>(mn) + hsl_rgb_of(h + dh * 0.5 * amount) * (mx - mn);
    out = out + vec3<f32>(l - oc_luma(out));
    out = vec3<f32>(l) + (out - vec3<f32>(l)) * max(1.0 + ds * amount, 0.0);
    return oc_premul(vec4<f32>(max(out, vec3<f32>(0.0)), c.a));
}
