// Film grain: a hashed noise per grain cell (`size` is the cell edge as a fraction of the picture height), added in linear light and weighted
// toward the midtones. `colour` mixes a per-channel noise into the grey noise. With `animate` the pattern changes every 1/24 s (the clip's time).
// integer hash (PCG): the same bits on every GPU, unlike a float hash whose rounding differs
fn pcg(x: u32) -> u32 {
    let s = x * 747796405u + 2891336453u;
    let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
    return (w >> 22u) ^ w;
}
fn noise(cell: vec2<f32>, t: f32, salt: u32) -> f32 {
    let h = pcg(pcg(pcg(u32(cell.x) + salt) + u32(cell.y)) + u32(t));
    return f32(h >> 8u) / 16777216.0;
}

fn effect(uv: vec2<f32>) -> vec4<f32> {
    let c = oc_src(uv);
    // The cell of this pixel's centre. `uv * size` is the centre only up to rounding, so snap it to the pixel grid first; and a centre that lies
    // exactly on a cell edge (13.5 px with 1.35 px cells) would go either way depending on the GPU's division, so nudge it into the upper cell.
    let centre = floor(uv * oc_frame.size) + vec2<f32>(0.5);
    let cell = floor(centre / max(params.size * oc_frame.size.y, 1.0) + vec2<f32>(1e-3));
    let t = select(0.0, floor(oc_frame.time * 24.0), params.animate > 0.5);
    let grey = noise(cell, t, 0u) - 0.5;
    let n = vec3<f32>(noise(cell, t, 101u), noise(cell, t, 202u), noise(cell, t, 303u)) - vec3<f32>(0.5);
    let noise = mix(vec3<f32>(grey), n, params.colour);
    let lum = oc_luma(oc_unpremul(c).rgb);
    let weight = 4.0 * lum * (1.0 - lum) * 0.8 + 0.2;
    return vec4<f32>(max(c.rgb + noise * params.amount * 0.5 * weight * c.a, vec3<f32>(0.0)), c.a);
}
