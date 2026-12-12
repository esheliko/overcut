// Look "Faded vintage": a colour grade in linear light (exposure, white balance, contrast about middle grey, saturation, shadow and highlight tints,
// lifted blacks), blended with the original by `strength` (0 = the picture as it is, 1 = the full look). Constants below are the whole look.
const LOOK_EXPOSURE: f32 = 0.1;     // stops
const LOOK_CONTRAST: f32 = -0.25;     // stops of slope: pow(x / 0.18, 2^c) * 0.18
const LOOK_SATURATION: f32 = 0.75;  // 1 = unchanged, 0 = black and white
const LOOK_TEMPERATURE: f32 = 0.2; // + warm, - cool
const LOOK_TINT: f32 = 0.1;       // + magenta, - green
const LOOK_SHADOWS: vec3<f32> = vec3<f32>(0.1, 0.15, 0.2);     // chroma added to the darks
const LOOK_HIGHLIGHTS: vec3<f32> = vec3<f32>(0.25, 0.15, -0.1);  // chroma added to the lights
const LOOK_FADE: f32 = 0.55;       // lifts the black point

fn effect(uv: vec2<f32>) -> vec4<f32> {
    let c = oc_src(uv);
    if (c.a <= 0.0) { return c; }
    let src = max(oc_unpremul(c).rgb, vec3<f32>(0.0));
    var g = vec3<f32>(exp2(0.6 * LOOK_TEMPERATURE), exp2(-0.4 * LOOK_TINT), exp2(-0.6 * LOOK_TEMPERATURE));
    g = g / oc_luma(g);
    var x = src * exp2(LOOK_EXPOSURE) * g;
    x = pow(x / 0.18, vec3<f32>(exp2(LOOK_CONTRAST))) * 0.18;
    let l = oc_luma(x);
    x = vec3<f32>(l) + (x - vec3<f32>(l)) * LOOK_SATURATION;
    let p = pow(clamp(l, 0.0, 1.0), 1.0 / 2.2);
    let ws = 1.0 - smoothstep(0.0, 0.6, p);
    let wh = smoothstep(0.4, 1.0, p);
    x = x + (LOOK_SHADOWS * ws + LOOK_HIGHLIGHTS * wh) * 0.5 * (x + vec3<f32>(0.02));
    x = x + LOOK_FADE * 0.06 * (vec3<f32>(1.0) - clamp(x, vec3<f32>(0.0), vec3<f32>(1.0)));
    return oc_premul(vec4<f32>(mix(src, max(x, vec3<f32>(0.0)), params.strength), c.a));
}
