# Effects and transitions (EF-20; M4 spike S-EF)

ADR 0022 is the decision record (format, why, measured results). This page is the working rule set for adding effects.

**Behaviour.** An effect changes one layer's picture; a transition blends the layer below (outgoing) into the layer (incoming) over `progress` 0..1. Effects on a layer run in order, on the upright, cropped, mirrored picture at its on-screen size, before the layer is placed (centre, scale, rotation, opacity). The same pixels on WebGPU, WebGL2 and native wgpu, within 2/255 per channel (golden tests). Built-ins and plugins (M7) use one format. Spike state: the format, three built-ins (`overcut.vignette`, `overcut.rgb-split`, `overcut.wipe`), the renderer path and the catalogue. Not yet: effects in the project file, ops, the effect browser and inspector (T1-01, T1-02).

**Data model.**
- A folder per effect: `crates/fx/effects/<name>/manifest.json`, `effect.wgsl`, `golden.json`, `golden/<scene>.png`. `crates/fx/build.rs` finds the folders (name order); nothing else to register.
- Manifest format 1 (`crates/fx/src/manifest.rs`): `format: 1`, `id` (`vendor.name`), `version` (semver), `kind` (`effect`/`transition`), `name`, `category` (lowercase), `description`, `params[]`, `bleed` (0..1 of the picture height; effects only).
- Parameter: `id` (lowercase identifier, not a WGSL keyword, not `oc_*`; it is the WGSL member name), `name`, `type`, `default`, plus `min`/`max`/`step` (float), `options` (choice), `ui { widget, unit, display_scale, group, advanced }`.

| type | manifest default | flat values (UI units) | shader (`params.<id>`) |
|---|---|---|---|
| `float` | number in min..max | 1, clamped | `f32` |
| `angle` | degrees | 1 | `f32` radians |
| `bool` | true/false | 1 (0/1) | `f32` 0/1 |
| `choice` | option id | 1 (index) | `f32` index |
| `colour` | `#rrggbb` / `#rrggbbaa` (sRGB) | 4 (sRGB 0..1, alpha) | `vec4<f32>` linear RGB, straight alpha |
| `point` | `[x, y]` (0..1 of the picture) | 2 | `vec2<f32>` |

- At most 16 parameters (one 16-byte slot each). Missing or non-finite values take the default; nothing about values can fail a render.

**Writing the shader.** One function, premultiplied linear light in and out:
```wgsl
fn effect(uv: vec2<f32>) -> vec4<f32> { let c = oc_src(uv); return vec4<f32>(c.rgb * params.amount, c.a); }
fn transition(uv: vec2<f32>, progress: f32) -> vec4<f32> { return mix(oc_from(uv), oc_to(uv), progress); }
```
- `uv`: 0..1 over the picture, y down; outside it in the bleed margin. `oc_src/oc_from/oc_to(uv)` read transparent outside the picture, callable anywhere (no uniformity rule). `oc_frame.size` (picture px), `oc_frame.texel` (1/px), `oc_frame.time` (clip seconds). Helpers: `oc_luma`, `oc_hash`, `oc_premul`, `oc_unpremul`.
- Spatial amounts are fractions of the picture (multiply by `oc_frame.size` yourself), never pixels: the preview is smaller than the export and must look the same.
- Not allowed (checked, with a message): attributes (`@...`), `var<storage|workgroup|private|uniform>`, `enable`/`requires`/`override`/`diagnostic`, declarations named `oc_*`/`params`/`Params`, non-ASCII, more than 64 KB. Avoid unbounded loops (a GPU timeout ends the frame).
- Need to draw outside the picture (fringes, glow, shake)? Declare `bleed` (largest reach as a fraction of the picture height). Without it the result is cut at the picture's edge.

**Engine path.** `Engine.effects.catalog()` (wasm and Tauri, same JSON). Rendering: `GpuLayer.effects: {id, params?, time?}[]` and `GpuLayer.transition: {id, progress, params?, time?}` -> `GpuRenderer.add_effect` / `set_transition` (packs values in Rust) -> `app_render::Layer { effects, transition }`. Desktop uses the same wasm renderer in its webview. Pipelines compile on first use of an id (cached per renderer); intermediates persist per layer slot, transition targets per transition index.

**Edge cases.** A transition on the bottom layer is ignored (no outgoing picture). An unknown id or an effect used as a transition is an error from `add_effect`/`set_transition` (the layer still draws). A layer with effects is resampled twice (upright draw, placement): no visible difference when aligned (tested within 1/255), a hair softer when rotated. Effects see only their own layer.

**Adding an effect (checklist for M4 lanes).**
1. New folder with `manifest.json` and `effect.wgsl`; `cargo test -p app-fx` (manifest, sandbox, WGSL -> GLSL ES 3.00 gate; GLSL lands in `target/fx-glsl/` for a look).
2. `golden.json` with at least one scene that uses it (the test fails otherwise); inputs come from `crates/render/tests/golden/fx_setup.json`. Hard-edged inputs only at aligned placements; rotated or twice-resampled layers use the smooth `badge` or `photo` (filter precision differs between GPUs: ADR 0022).
3. `UPDATE_GOLDENS=1 cargo test -p app-render --test fx_golden`, look at the PNG, then `cargo test -p app-render --test fx_golden` and the browser check `npm run build && npm run smoke -- tests/smoke/fx-golden.spec.ts --project desktop` (WebGL2 and WebGPU).

**Tests.** `crates/fx/src/lib.rs` (manifest errors name the field, sandbox, packing, assembled module), `crates/fx/tests/conformance.rs` (naga validation, GLSL ES 3.00, WebGL2 budget, std140 layout), `crates/render/tests/fx_golden.rs` (goldens on Vulkan and GL, every built-in has a scene, no-op effect, transition ends, parameters reach the shader, bleed, steady state allocates nothing, ignored cost bench), `tests/smoke/fx-golden.spec.ts` (WebGL2 and WebGPU in Chromium), `tests/unit/render.test.ts` (effects and transition reach the renderer in order).

**Colour tools and looks (T1-03, T1-04; lane C).** Built-ins in the same format, no model change:
- Colour tools, category `colour`, all in linear light on the un-premultiplied picture: `colour-exposure` (stops, midtone gamma), `colour-contrast` (power curve around a pivot, 0.18 = middle grey), `colour-saturation` (saturation + vibrance), `colour-temperature` (temperature + tint as normalised channel gains), `colour-tonal` (highlights, shadows, whites, blacks as brightness-masked gains), `colour-hsl` (six hue families, hue + saturation each; per-family luminance does not fit the 16-parameter limit and is left out), `colour-wheels` (shadows/midtones/highlights tint + level). A neutral parameter set (the manifest defaults) is a no-op.
- Curves need a data texture (format 1.1, ADR 0022 follow-up 3): moved to wave 2.
- Looks, category `look`: `look-<name>`, 20 of them. Each is one effect with a `strength` parameter (0 = unchanged, 1 = full) whose WGSL holds the whole grade as constants, so a look is one pass. Applying a look from the browser and saving your own (a look = a saved effect-stack preset) wait for lane A's effect list and preset mechanism; the pack and goldens are here first.
- Golden scenes use the smooth `photo` input at an aligned placement (ADR 0022 rule).
- Finding (lane C): boosting saturation of the `photo` input drives dark channels (blue 1-15/255) to ~0, where SwiftShader (browser) and llvmpipe (native) differ by 3-8/255 after the sRGB encode, over the 2/255 bar. Goldens for saturation-raising effects therefore use desaturating or hue-only parameters, and the strongly saturating looks (cross process, sunset glow, vivid pop) are goldened at strength 0.5. The maths is the same on every backend; this is the dark-value precision class of ADR 0022.
