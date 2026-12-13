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

**Catalogue starters.** The colour tools (Contrast, Exposure, Saturation, Temperature, Tonal, HSL, Colour wheels, Curves) are neutral at their manifest defaults, so added from the Effects catalogue they start at a gentle visible setting (`newEffectFromCatalogue`, `STARTER` in `effectsModel.ts`); the Colour tab's sliders still start from neutral. Found by the first-timer journeys on the deployed preview (2026-12-13): a person who added "Saturation" saw no change and thought it was broken.

**Edge cases.** A transition with nothing below it (the first clip, a clip after a gap, the bottom layer) runs from an empty picture, so the clip comes in over the background: a dissolve fades in from black (Eshel's report 2026-12-12: before, it was silently skipped and a Dissolve on the first clip did nothing). An unknown id or an effect used as a transition is an error from `add_effect`/`set_transition` (the layer still draws). A layer with effects is resampled twice (upright draw, placement): no visible difference when aligned (tested within 1/255), a hair softer when rotated. Effects see only their own layer.

**Adding an effect (checklist for M4 lanes).**
1. New folder with `manifest.json` and `effect.wgsl`; `cargo test -p app-fx` (manifest, sandbox, WGSL -> GLSL ES 3.00 gate; GLSL lands in `target/fx-glsl/` for a look).
2. `golden.json` with at least one scene that uses it (the test fails otherwise); inputs come from `crates/render/tests/golden/fx_setup.json`. Hard-edged inputs only at aligned placements; rotated or twice-resampled layers use the smooth `badge` or `photo` (filter precision differs between GPUs: ADR 0022). An effect that amplifies small differences (edge detection, sharpening, strong grades) needs a well-conditioned scene: hard edges at 1:1 with taps on whole pixels, or a strength that keeps dark channels off 0 (ADR 0022 amendment 4).
3. `UPDATE_GOLDENS=1 cargo test -p app-render --test fx_golden`, look at the PNG, then `cargo test -p app-render --test fx_golden` and the browser check `npm run build && npm run smoke -- tests/smoke/fx-golden.spec.ts --project desktop` (WebGL2 and WebGPU).

**Tests.** `crates/fx/src/lib.rs` (manifest errors name the field, sandbox, packing, assembled module, format 2 checks), `crates/fx/src/lut.rs` (.cube parsing, texture layout), `crates/fx/tests/conformance.rs` (naga validation, GLSL ES 3.00 per pass, WebGL2 budget, std140 layout), `crates/render/tests/fx_golden.rs` (goldens on Vulkan and GL, every built-in has a scene, no-op effect, transition ends, parameters reach the shader, bleed, reduced-scale pass mapping, identity LUT, LUT update in place, 1D curves, steady state allocates nothing, ignored cost bench), `tests/smoke/fx-golden.spec.ts` (WebGL2 and WebGPU in Chromium), `tests/unit/render.test.ts` (effects and transition reach the renderer in order).

## Format 2: passes and LUTs (ADR 0022 amendment 1, "format 1.1")

Additive: format 1 manifests stay valid and render the same. Use format 2 only for these two features, and write `"format": 2`.

**Passes** (blur, glow): `"passes": [{"entry": "blur_x", "scale": 0.5}, {"entry": "blur_y", "scale": 0.5}, {"entry": "effect"}]`, at most 4, scale 1/16..=1, the last at 1. Each entry is a body function `fn <entry>(uv: vec2<f32>) -> vec4<f32>`. In every pass `oc_src(uv)` is the effect's input and `oc_prev(uv)` the previous pass's result (pass 0: the input). `uv` means the same picture point at every scale; `oc_frame.scale` is the pass's scale (one pass pixel is `oc_frame.texel / oc_frame.scale` in `uv`). Example: `crates/fx/effects/blur-gaussian`.

**LUTs** (LUT import, curves): one parameter `{"id": "lut", "name": "LUT", "type": "lut", "dims": 3, "default": "identity"}` (`dims` 1 = curves). It has no number in the flat value list and no `params.<id>` in the shader; read it with `oc_lut_3d(rgb)` (rgb in 0..1, trilinear) or `oc_lut_1d(x)` (returns red, green, blue, master curves at x). No LUT bound, or one of the other dims: the helpers return their input. Cubes are made for display-encoded colour: encode, look up, decode (see `crates/fx/effects/lut`).

| | cube (`dims` 3) | curves (`dims` 1) |
|---|---|---|
| entries | `size`^3, red fastest, then green, then blue (.cube order), size 2..=65 | `size`, 2..=4096 |
| each entry | output RGB (alpha unused) | red, green, blue, master |
| from | a .cube file's text (`GpuRenderer.setLut(key, {cube})`) | numbers (`setLut(key, {dims: 1, size, data})`) |

**Engine path.** `GpuRenderer.setLut(key, lut)` uploads once (throws with the line on a bad .cube; the same key again replaces it, in place when the size is the same), `LayerEffect.lut = key` makes an effect read it, `removeLut(key)` frees it. Rust: `app_fx::parse_cube`, `app_fx::Lut`, `Compositor::create_lut / update_lut / remove_lut`, `FxUse::lut`; wasm `set_lut_cube`, `set_lut`, `remove_lut`, `effect_lut`.

**Golden scenes with a LUT:** `"effects": [{"id": "overcut.lut", "params": [1], "lut": "warm-film-17.cube"}]`, the file in the effect's `golden/` folder (native test and browser spec both upload it). Colour effects on soft-alpha layers: aligned placements only (rotated, the soft edge differed by 3/255 between GPUs).

**Not yet (later lanes).** Where a project keeps a LUT file, the import UI, log input spaces and DOMAIN ranges (T1-08); curves editing (T1-03); blur quality, glow (T1-06).

## Effects on clips (M4 T1-01, T1-02; project schema 18, ABI 15)

**What a person sees.** The Effects tool's Effects tab (M4 UX rethink: Details keeps only a row that leads there) lists the clip's effects in drawing order. Each has an on/off switch, move up / down, remove, and one control per parameter generated from its manifest (a slider and a number for a float or angle, a checkbox, a menu, a colour picker with an opacity slider, two sliders for a point). Every number has a keyframe diamond: it adds a key holding the current value at the playhead, or removes the key there; typing or dragging on an animated number writes the key at the playhead. Add effect opens the catalogue (effects only). Copy and Paste (icons beside Add effect) put one clip's stack on others. Presets: Save these effects as a preset, then tap a preset to add its effects to any clip; presets stay on the device. The transition in has its own tab.

**Data (`crates/model/src/effects.rs`).** `Clip.effects: [EffectInstance]` (`id` = `EffectId`, unique on the clip; `effect` = catalogue id; `version`; `enabled`, written only when off; `values`: the manifest's flat list in UI units, each an `Animated` with clip-relative keys, ADR 0015) and `Clip.transition: Option<ClipTransition>` (`effect`, `version`, `duration` ticks from the clip's start, `easing`, `values`). A stale file with fewer values than the manifest renders with the manifest defaults for the rest. An unknown effect id (a newer app's) is kept and skipped. At most 32 effects, 64 values per effect. Schema 17 -> 18 needs no rewrite (absent fields mean none); the fixture is `crates/model/fixtures/project.v18.json`.

**Ops (undo exactly).** `add_effect {clip, at, effect}`, `remove_effect`, `move_effect {to}`, `set_effect_value {value, to: Animated}` (one op covers a plain value, adding / moving / deleting a key and an easing change; a drag sends many under one history key), `set_effect_enabled`, `set_clip_transition {transition | null}`. Errors `BadEffect` (bad name, non-finite or unordered values, too many, duplicate id, value index past the list) and `NoEffect`. `Split` carries the effects on to the right piece (curves continue: `Animated::split_right`) and leaves the transition on the left piece.

**Evaluation.** `FrameDescription.fx` lists, for each layer that has any, `{layer, time, effects: [{effect, values}], transition: {effect, progress, values}}`: only enabled effects, values evaluated at the frame's clip time, progress eased and only while it runs. `attachFx` (engine-client) moves each entry onto its layer (`VideoLayer.fx`) and `layerOf` turns it into `GpuLayer.effects` / `.transition`. Nothing is allocated for a plain frame.

**Transitions.** The transition belongs to the incoming clip and plays over the first `duration` ticks of it. Two ways to have an outgoing picture: (1) *overlap*: a clip on a track under it (ADR 0022 section 7: the renderer blends the layer directly below); (2) *across a cut*: the clip right before it on the same track, touching it. Then evaluation also draws that clip, below, read past its own end into its handle (its source continues; `push_clip_layer` in `crates/timeline/src/evaluate.rs`), so the renderer sees two layers and the same transition pass. **Past the handle the outgoing clip's edge frame is held (M4 UX-1):** any length is stored (two whole imported clips have no handle at all, and the first transition a person tried was silently refused before). `evaluate_media_into` (the editor's `evaluate_json` passes the project's media) clamps the outgoing layer's `source_time` to its media's last picture (the first one when it plays backwards) and marks it `freeze` (`held_frame` in `evaluate.rs`); `evaluate_into` without the media list reads past the end as before and the host clamps. The panel says how much real footage there is before the hold (`cutHandleTicks`, `fx-transition-handle`). Not across a cut: titles (nothing to read past the end of). A trim or move after the transition was set can leave less handle; the decoder then holds the last picture it has.

**Picker.** The Transition tab uses lane B's `TransitionPicker` (cards, search, categories, duration, easing, parameters from the manifest); a picking session is one undo step. Its named easings are stored as bezier curves (`easingOfPicker`). On the first clip of a cut (nothing before it, a clip touching after it) the section says the transition belongs to the next clip and offers "Select the next clip".

## Finding effects (M4 UX-2, UX-3; lane I)

The journeys audit (`docs/m4/journeys.md`, T-2) found no way in: no rail or strip entry, 0 palette hits for 20 queries, no hint. Placement now:
- **Effects tool** (`apps/web/src/effects/EffectsTool.tsx`): a rail tool (after Voice-over; tablet and desktop) and a bottom-strip tool (phone: after Text with nothing selected; after Split, Delete and Volume with a picture or title selected). Tabs **Effects** (the stack and the catalogue), **Transition** (into this clip), **Colour** (looks, colour tools, scopes) and **Mask** (`MasksSection`): the only place these are edited (M4 UX rethink). The catalogue opens by itself while the clip has no effect, the transition list while it has no transition. Several pictures selected: `MultiEffects`. Nothing selected: what to do and a button that selects the top clip under the playhead (else the first picture, `clipToOffer`). The phone sheet opens at the peek like every tool (M4 UX rethink: at half the timeline toolbar and its Undo step aside), with the tab row as its header.
- **Palette** (`commands/registry.ts`, `fx.*`): Open the Effects panel (`Alt+7`; `Alt+6` stays Details), Add an effect…, Add a transition… (both open their picker with the search focused), Apply a look or adjust colour…, Add blur, Remove a green screen (chroma key), Add a vignette (the last three need a selection: one undo step on every selected picture, then the tool shows the controls). Hidden keywords (`cmdk.*`, `CommandDef.keywords`) match too ("filter", "dissolve", "fade", "LUT", "grade", "green screen"); a label match ranks above a keyword-only match.
- **Details, nothing selected**: a row "Effects, transitions and looks" opens the tool (`requestEffects`). **A clip selected**: one row "Effects, transition, colour and masks" with what the clip has ("2 effects · Dissolve in · 1 mask") opens it too.
- **Effect search** (`EffectPicker`): a search field (every word in the name, description or category, `filterEffects`; Enter adds the first match) and category chips above the scrolling list.
- **Fit (UX-3)**: the transition picker and the effects column are one shrinkable grid column (cards no longer run past a 300 px panel at 1024x768); in tablet portrait the Edit and Effects band is taller (40 dvh, the preview's floor 230 px) and Edit drops its "Details" title; (the value row is now the M4 UX rethink's one layout: name, number, unit and diamond on one line, the slider under them across the whole width). The rail tightens on short tablets so all seven tools fit.
- Tests: `tests/unit/effects-model.test.ts` (search, offer), `tests/unit/palette.test.ts` (the audit's words), `tests/unit/tool-strip.test.ts`, `tests/smoke/effects-find.spec.ts` (first-timer path on desktop and phone, palette, search), `crates/timeline/src/tests/effects.rs` (held frame).

**Compile on add.** Adding an effect calls `GpuRenderer.prepareEffect(id)` (wasm `prepare_effect`) so the pipeline is built when the effect is added, not in the first playing frame. Desktop uses the same wasm renderer in its webview (ADR 0022 section 9), so there is no separate Tauri command for it.

**Titles.** A title clip takes effects like a picture (the bitmap is the layer: `textLayerOf` passes `fx`); a title's effect cannot draw outside the text box's bitmap.

**Several clips (W1-1).** With two or more pictures or titles selected, the Effects tool shows `MultiEffects` (Details leads there): add an effect to all of them, apply a saved preset to all, or remove every effect. Each is one batch and one undo step; clips whose stack is full are skipped. Tuning values, keyframes and transitions stay one clip at a time. The effect picker (`EffectPicker`) groups effects under their manifest `category` (looks last); an unknown category shows its own name.

**Not yet.** Looks (T1-04 builds on `Preset`; `tag` keeps theirs apart).

**Tests.** `crates/model` (effects module, `file/tests.rs` v17 -> v18), `crates/timeline/src/tests/effects.rs` (ops, undo, refusals, split, evaluation), `tests/unit/effects-model.test.ts` (flat values, keys, presets, storage), `tests/unit/render.test.ts` (`attachFx`, `prepareEffect`), `tests/smoke/effects.spec.ts` (the panel end to end).

**Colour tools and looks (T1-03, T1-04; lane C).** Built-ins in the same format, no model change:
- Colour tools, category `colour`, all in linear light on the un-premultiplied picture: `colour-exposure` (stops, midtone gamma), `colour-contrast` (power curve around a pivot, 0.18 = middle grey), `colour-saturation` (saturation + vibrance), `colour-temperature` (temperature + tint as normalised channel gains), `colour-tonal` (highlights, shadows, whites, blacks as brightness-masked gains), `colour-hsl` (six hue families, hue + saturation each; per-family luminance does not fit the 16-parameter limit and is left out), `colour-wheels` (shadows/midtones/highlights tint + level). A neutral parameter set (the manifest defaults) is a no-op.
- Curves need a data texture (format 1.1, ADR 0022 follow-up 3): moved to wave 2.
- Looks, category `look`: `look-<name>`, 20 of them. Each is one effect with a `strength` parameter (0 = unchanged, 1 = full) whose WGSL holds the whole grade as constants, so a look is one pass.
- UI (`apps/web/src/colour/`): the Effects tool's Colour tab. What the clip has comes first ("On this clip": the look's "Strength of <look>" and the colour tool cards), then the Looks, the tool chips and My looks (M4 UX rethink). Colour tools are added as ordinary effects and their controls (the Effects panel's manifest-generated rows) show right there. The Looks browser lists the 20 starter looks; choosing one puts it on the clip (a look is one choice: it replaces the clip's current starter look in place and keeps the strength), one Strength slider scales it (one undo step per drag), and a trash button removes it. "My looks" saves the clip's whole effect stack as a preset tagged `look` in the device-local preset store (applying one replaces the clip's whole stack with the saved one; it has no strength slider). Tests: `tests/unit/colour-model.test.ts`, `tests/smoke/colour.spec.ts`.
- Golden scenes use the smooth `photo` input at an aligned placement (ADR 0022 rule).
- Finding (lane C): boosting saturation of the `photo` input drives dark channels (blue 1-15/255) to ~0, where SwiftShader (browser) and llvmpipe (native) differ by 3-8/255 after the sRGB encode, over the 2/255 bar. Goldens for saturation-raising effects therefore use desaturating or hue-only parameters, and the strongly saturating looks (cross process, sunset glow, vivid pop) are goldened at strength 0.5. The maths is the same on every backend; this is the dark-value precision class of ADR 0022.

## Chroma key and the effects pack (M4 T2-01, T2-04; wave 2 lane F)

30 effects, one folder each (`crates/fx/effects/<name>/`, format 1, one pass, no schema change; every one has a golden scene within 2/255 on Vulkan, GL, WebGL2 and WebGPU).

- **Chroma key** (`overcut.chroma-key`, category `key`): `key` colour (default green), `tolerance`, `softness` (edge), `spill` suppression, `show_matte` (advanced, black and white matte for tuning). The distance is measured in Cb/Cr of the display-encoded colour (about sqrt of linear), so a shadow on the screen keys like a lit part of it. Spill: the pixel's chroma is pulled back along the key colour's direction by `spill`, only where it points toward the key. Keyed pixels get alpha 0; the result is premultiplied as usual, so it composites over the layers below.
- **Pack** by category. Glitch: `digital-glitch`, `slice`, `static`. Motion: `shake` (bleed 10 %), `zoom-pulse`. Retro: `vhs`, `scanlines`, `crt`, `flicker`, `old-film`. Distort: `mirror`, `kaleidoscope`, `ripple`, `wave`, `swirl`, `lens`, `tile`. Stylise: `posterize`, `edge-detect`, `emboss`, `solarize`, `halftone`, `chromatic-aberration`, `cinema-bars`. Colour: `duotone`, `invert`, `threshold`. Light: `light-leak`, `strobe`. The transitions `glitch` and `pixelate` already exist; the effect versions have other names (`digital-glitch`), and RGB split is the spike's `rgb-split`. Blur, sharpen, vignette, grain, glow and mosaic belong to T1-06 (lane D).
- Time-driven effects (shake, vhs, zoom-pulse, light-leak, flicker, strobe, static, ripple, wave, old-film, digital-glitch) use the clip-local time plus a `Start offset` (advanced) so a golden can freeze a moment; the offset is also the "start the pattern elsewhere" control. Noise is hashed from whole pixel coordinates and the frame number, so it is the same on every backend.
- Goldens: `posterize` and `threshold` use the flat `tiles` input (a smooth gradient crosses a step somewhere and one GPU's rounding flips it: 55/255 measured); `chroma-key` keys a tile colour.
- Not in the pack (no state between frames): echo, trails, anything that needs the previous frame.

## Blur, sharpen, glow, grain, mosaic, curves (M4 wave 2 lane D: T1-06, T1-03b, W2-5)

Built-ins in the same format, no model or schema change; each has golden scenes (within 2/255 on Vulkan, GL, WebGL2, WebGPU).
- `blur-gaussian` (format 2, passes, lane format spike), `blur-directional` (angle + length, one 25-sample pass), `blur-radial` (zoom or spin around a point), `sharpen` (unsharp mask, 9 taps, radius as a fraction of the height). Category `blur` ("Blur and sharpen" in the picker). Samples are clamped to the picture so a full-frame clip keeps clean edges.
- `glow` (format 2, category `light`): pass 0 keeps what is brighter than the threshold and blurs along x at a quarter size, pass 1 blurs along y, the last adds the result (intensity, tint) to the picture; `bleed` lets it spill past the edge.
- `grain` (category `stylize`): per-cell noise from an integer hash (PCG), so the pattern is bit-identical on every GPU; cell size is a fraction of the picture height; `animate` changes the pattern every 1/24 s of clip time; weighted toward the midtones. `mosaic`: square blocks of `size` (fraction of the height).
- `vignette` was already a spike built-in and is unchanged.
- **Curves** (`overcut.curves`, category `colour`): master, red, green and blue curves, each through four points at input 0, 1/3, 2/3, 1 (16 float parameters = the 16-parameter limit); a monotone cubic through them, applied on display-encoded values like LUTs (encode, bend, decode). **Decision: the curve is evaluated in the shader from those parameters, not from a `lut` data texture.** The model keeps no side data (no schema change, "No model/schema changes" in the brief), the points keyframe and undo like any value, and no texture is re-uploaded per frame; the `lut` dims 1 path stays available for a later curves-from-file need. The UI is `apps/web/src/effects/CurvesEditor.tsx` (drawn by `curvesModel.ts`, which mirrors the shader): a channel switch, a square with four handles (drag vertically, arrow keys 1%, Shift 10%, 44 px touch targets), and a reset per channel. It replaces the generic rows for this effect (`Controls`).
- **Saved looks have a strength slider (W2-5, `apps/web/src/colour/`)**: applying a "my look" shows a Strength slider; it re-applies the saved stack scaled by `scaledPreset` (a value named `strength` is multiplied; every other number and keyframe moves from its manifest default toward the saved value; switches and choices are kept). One undo step per drag. The slider belongs to the look applied in this view: closing the panel or switching clips forgets which look it was (the clip keeps the values it has).
- Tests: `tests/unit/curves-model.test.ts`, `tests/unit/colour-model.test.ts` (scaling), `tests/smoke/colour.spec.ts` (saved-look strength, curves keyboard), the goldens above.
- Finding: the goldens for grain use amounts <= 0.3: at 0.6 the browser (SwiftShader) differed 3/255 from native in dark channels, the same class as W2-6 (lane F).
## Blend modes (M4 T1-07, schema 19)
- `Clip.blend` (absent = normal): normal, multiply, screen, overlay, darken, lighten, add, soft_light, difference. Set by `set_clip_blend` (undo = the old mode); a split keeps it on both halves; evaluation puts it on `VideoLayer.blend`; the renderer takes the code from `BlendMode::code` (ABI 16: layer params are 14 numbers, the last is the code). Modes work in linear light on premultiplied colour (W3C Compositing 1). The bottom layer and a layer drawn by a transition ignore it.

## LUT reference (M4 T1-08, schema 19)
- `EffectInstance.lut` = `{key, name}`: which LUT a `lut`-typed parameter reads. The data is not in the project: `key` is a hash of the imported file, looked up in the device's LUT library (like media by path); a missing LUT draws as identity and the panel shows `name` with a note. `set_effect_lut` sets or clears it (undo = the old one); evaluation puts `lut` on the effect's `FxUse`, and `withFx` copies it to `LayerEffect.lut`.

## Blend modes and layer edges in the compositor (M4 T1-07)
- A layer with a mode other than normal is drawn alone into an output-sized target, then `fs_blend` combines it with a copy of the accumulation so far (W3C Compositing 1, linear light, `Co*ao = (1-ab)*as*Cs + (1-as)*ab*Cb + ab*as*B(Cb,Cs)`); the layers pass resumes after it. Costs two output-sized targets (made on first use) and a copy per blended layer. A layer drawn by a transition ignores its mode.
- Layer edges: the quad grows by 1 px on every side and the shader multiplies alpha by the exact coverage of the pixel by the layer's rectangle (computed in the layer's own axes), so rotated or fractionally placed layers get the same soft edge on every rasterizer. Edges on whole pixels are unchanged. `rotated_hard_edge` (native) pins it; the browser goldens agree within 2/255 when scenes avoid rotated high-contrast content (a rotated striped picture differs by 3, as ADR 0022 already notes).
- Goldens in `crates/fx/effects/lut/golden/fx_blend_modes_{a,b}` (eight modes, both browsers and native); `blend_modes_match_their_formulas` checks every mode against the formula.

## LUT files (M4 T1-08)
- `.cube` (1D/3D, `DOMAIN_MIN`/`DOMAIN_MAX` other than 0..1 load: M5 CI-02 resamples the table once at parse (`rebase_domain`, trilinear for a cube) so the renderer's 0..1 input lands where the file means it; a max at or below its min is refused) and `.3dl` (mesh line optional, 10/12/16-bit read from the largest value, blue fastest) are parsed in Rust (`app_fx::parse_lut`, content-sniffed). Import happens in the Effects tab on a `lut` effect: the file is read, checked by the compositor in the preview Worker (a bad file is reported by line), kept in the device library (`apps/web/src/luts/library.ts`, IndexedDB, key = hash) and referenced from the effect. "Remove from this device…" (M5 CI-02) deletes the library copy after a confirm; projects keep the name and show the existing "not on this device" note and draw without it until the file is imported again (same hash, same key).
- The compositor loads a LUT it does not hold from the library on first use (`setLutLoader`): that frame draws without it, the next one with it; an export frame waits for it. A LUT missing on this device is named in the panel. There is no "remove from library" yet.

## Lane J: sliders, focus, chroma key, copy (M4 UX-4 to UX-7)
- **Sliders** (UX-4): a control's label sits on its own line, so the slider takes the whole row (at least 120 px, 44 px tall; it was 23 px at 1024 and 1280).
- **Focus** (UX-5): after adding an effect, a colour tool, a look or applying a preset, focus moves to the new effect's first control (a look: its strength slider) via `focusAfter.ts`.
- **Chroma key** (UX-6): the key colour defaults to pure green `#00ff00` (the old `#00b140` left a pure green screen 58 % opaque); no opacity control on a key colour; **Pick from picture** switches the effect off, lets the person click the preview (`eyedropper.ts`, the Worker's `pixel` request), then switches it on with that colour: one undo step. The timeline's overlay button shows its label ("Overlay") on wide screens.
- **Copy effects / Paste effects** (UX-7): palette commands (`clip.copyEffects`, `clip.pasteEffects`, `EffectClipboard`); Ctrl+C on a clip still copies the clip. Paste replaces the stack of every selected clip, one undo step.
- **A preset replaces** the clip's stack (one clip or many); applying it twice leaves one copy.
- **Transition mark**: a bow-tie on the timeline at the start of a clip that has a transition in, as wide as the transition.
- **Look thumbnails**: each starter look is rendered once per session on a scratch renderer from a small test picture (`colour/lookThumbs.ts`); no GPU means plain chips.

## Lane R: design round (folding stack, timeline marks, quicker catalogue)
Design note with before/after: `docs/m4/design-round.md`.
- **Folding stack** (`EffectsSection`): each effect is one 44 px row (fold button with chevron, name and a diamond when a value is animated; on/off; remove). One effect is open at a time (`openId`): the last one when the panel mounts, then the one just added, tapped or first from a preset; when the open one goes (removed, pasted over) the last opens. Move up / Move down sit under the open card's controls and show only with two or more effects. (The 440 px container query that put a value's name on its slider's row is gone: one value row at every width, M4 UX rethink.) Colour tool cards in the Colour tab do not fold.
- **Timeline marks** (`timeline/scene.ts` `fx`, `fxOn`, `masks`; `draw.ts`): a chip "fx" / "fx N" (plus "◐" with a mask) after the speed chip on every picture with effects or masks, dimmed while every effect is off. `clipKeyTimes` now counts effect values and mask numbers, so the selected clip's diamonds show their keys too.
- **Catalogue** (`EffectPicker`): "Recently used" first when there is no search or category (`presets.ts` `RECENT_KEY` `overcut.effect-recent.v1`, newest first, six, device-local; test ids `fx-recent-<id>` so the regular entry keeps `fx-pick-<id>`); one-line descriptions (tooltip has the text); two columns at 440 px and wider.
- **Empty states**: no Presets block while the clip has no effects and nothing is saved; the empty list says what a preset does. The Colour tab shows Looks first, then colour tools, then My looks.
- Tests: `tests/unit/lane-r.test.ts` (key times with effects and masks, scene counts, recent list), `tests/smoke/lane-r.spec.ts` (fold, recent, presets empty state, Colour order).

## M4 UX rethink (`docs/m4/ux-rethink.md`)
- **One home.** The Effects tool (Effects, Transition, Colour, Mask) is the only place a clip's look is edited; Details' Video tab has one row (`FxLink`, `insp-fx-link`) with what the clip has, leading there. The Effects tool's "More" tab is gone: masks are the Mask tab, the speed ramp follows the one-tap actions in Details' Speed tab, above the Speed field (palette "ramp" opens it, `{ c: "ramp" }`), Make nested clip is in the clip menu and the palette, Copy / Paste effects are icons beside Add effect.
- **See what you change.** Any change from the Effects tool (effect, preset, paste, look, colour tool, mask, transition) on a clip the playhead is not over moves the playhead into it once (`effects/reveal.ts`): a look to the clip's first frame past its transition in, a transition half way through it. A playhead already over the clip never moves.
- **Applied first.** Every tab shows what the clip has before what can be added: the stack above Add effect, the look's strength and the colour tool cards above the looks, the chosen transition (name, remove, Duration, Ease, settings) above the always-open cards (no Choose / Close the list / fold).
- **One value row**: name, number, unit and diamond (or remove) on one line, the slider under them across the whole width, at every size (effects, look strength, transition Duration and settings).
- **Scopes** sit at the top of the Effects tool under its tabs; tabs and scopes stay in view while a tab scrolls (`.fxt-top`). Alt+V and the palette open the tool on Colour with the scopes shown.
- **Phone sheet**: the tab row is the sheet's header (the title is for screen readers), and the sheet opens at the peek.
- Tests: `tests/unit/reveal.test.ts`, `tests/smoke/ux-rethink.spec.ts`; specs that opened Details sections use `tests/smoke/fx-open.ts`.

## M4 drawer rethink (owner 2026-12-12: "still somewhat claustrophobic ... clashing space-wise with the timeline")
Persona run `m4/sim8` (laptop 1280x800, phone 360x640 and 390x844, a newcomer): the laptop panel was a ~290 x 340 px tube (3 effects in view),
content slid under the sticky tabs, the chips ran off the panel unseen, Details beside it showed the same clip and squeezed the picture to 550 x 310;
the phone sheet showed no effect until scrolled; the catalogue opened on blurs.
- **Laptop (>= 1100 px)**: while Effects is open its panel is 380 px (`data-lib="wide"` on the workspace) and Details folds to its 52 px strip
  (`inspFolded` in `App.tsx`: same clip, so nothing is lost; the picture grows from 549 x 309 to 676 x 380). The strip's button, Alt+6, the
  palette's Details and every "open Details" request (Speed, Crop) bring Details back until another tool is picked (the strip's button shows
  the panel's name, "Details", written down the strip under its arrow: sim 9 found a bare "<" unclear); Details then takes its
  column again and the panel goes back to 320 px. The person's own collapse (`useCollapsed`) is untouched. Ultrawide keeps Details open.
- **Own scroller (720 px and up)**: the tool body scrolls under a static tab row (`.fxt-body`), so nothing slides under the tabs; the panel's
  "Effects" title row is gone (the tabs say where you are, as Edit); a new effect is scrolled in from its name row (`focusAfter.ts`).
- **Tiles**: the catalogue is a grid of tiles (a swatch and the name; the description is read out and searched, not drawn):
  ~12 in view on a laptop instead of 3. Each tile's swatch hints at what the effect does (`effects/swatches.ts`: Noir grey, Sepia brown,
  Teal and orange, RGB split, a checkerboard for Pixelate...; an effect not in the map gets its category's swatch). The chip rows (effects and
  transitions) fade at their end and show a thin scroll bar to a mouse, so more chips are evident.
- **Phone sheet**: a grid of tiles that fits the sheet's width (columns of at least 96 px, the category as a heading across the row; sim 9: the
  sideways strip cut tiles at the edge and read as broken), scrolled with the sheet, under one chip row. After a pick the effect's settings
  replace the catalogue and "Add effect" sticks to the sheet's foot, whole, below the stack (sim 9); search is a chip (`fx-find`) that opens the field at the top of the sheet (above the keyboard); with no effect yet the
  "Hide the list" / Copy / Paste row is not shown (the sheet's close does that; M5 B0-1). 7 effects show at 360 x 640 (was 0) with the
  sheet's height, the picture and the main lane unchanged (`layout/sheet*.ts` not touched). Sliders in the sheet are `touch-action: pan-y`, so a
  vertical swipe over one scrolls the sheet.
- **Transition pick (sim 9)**: the Duration row sticks right under the tabs (at 0 in the laptop's own scroller, no band through which half a
  slider showed). After a pick the view shows the whole transition block from its top when the picked card still fits; else the card's group
  from its heading, just under the Duration row (the settings above scroll away whole, not cut); else the card is held where it was clicked
  but never under the sticky rows. The Duration slider is named "Duration".
- **Newcomers first** (`pickerGroups`, `POPULAR_EFFECTS`, `CATEGORY_ORDER` in `effectsModel.ts`): with nothing typed and no chip the list opens on
  "Popular" (Noir, Faded vintage, Warm film, Teal and orange, Vivid pop, Gaussian blur, Vignette, Digital glitch, VHS, Film grain, Old film, Zoom
  pulse), then Looks, Colour, Retro, Glitch, Blur and sharpen, Light, Stylise, Motion, Warp, Green screen. Each effect shows once (popular ones
  leave their category in "All"), so `fx-pick-<id>` stays unique; a category chip shows its whole category; a search is not split. Plain names:
  "Key" is "Green screen", "Distort" is "Warp".
- Tests: `tests/unit/effects-model.test.ts` (popular first, order, each effect once, chip and search). Smoke: `editing-polish-r4` L6 on a phone
  picks an effect first (no "Hide the list" row while the clip has none), `keyboard-effects` presses Alt+6 before tabbing to Details' blend.

## M5 lane R: the whole video, the phone layouts, the clip's own picture
- **Apply to all** (`applyAll.ts`, `effectToClipsOps`, `lookToClipsOps`, `transitionToCutsOps`): "Apply to all clips" under the picked look's strength row (`col-look-all`) and on each open effect card (`fx-all-<i>`); "Apply to all cuts" under the current transition (`fx-transition-all`, shown when another cut exists). "All" is every clip on a video track except titles and adjustment layers. Each is ONE batch (one undo step) with the note "Applied Noir to 3 clips · Undo" (`fx-all-note`, `fx-all-undo`); a clip with a full stack is skipped; a look replaces the clip's own look. Copy and Paste show "Copied 2 effects" / "Pasted onto 3 clips" (`fx-copied-note`).
- **Layout**: a docked panel narrower than 290 px (a landscape phone) scrolls its tab row (each tab whole, 44 px high, end faded); `.fx` stacks rows from the top (a tablet's empty state no longer stretches "Add effect"); the phone sheet's Transition tab drops its padding and "Popular" heading so a whole row of tiles shows; phone Looks are 4 to a row with the name over the picture (about 2.1 sheets, was 2.9).
- **Tiles from the clip's own picture** (`tileThumbs.ts`): the media poster (kept per file by the bin) cropped to 96x54, one small `readback` per look/effect on a scratch renderer, 4 per turn of the event loop, popular first, cached per media; waits while playing (`tileGate`); fails soft to the stock picture / gradient. Cost on the CI-class container (software GL): first tile ~0.6 s after the panel opens, all 60 effects ~2.8 s, +1 MB heap.
- Tests: `tests/smoke/fx-apply-all.spec.ts`, `tests/smoke/fx-layout.spec.ts`; unit tests in `effects-model.test.ts` and `colour-model.test.ts`.
