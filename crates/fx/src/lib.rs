//! # app-fx
//!
//! **Owns**: effect and transition definitions as data + WGSL (the same format built-ins and plugins use, EF-20), parameter evaluation with keyframes,
//! colour maths and LUT parsing, masks, text layout and shaping (including RTL and complex scripts, TX-10).
//!
//! **Rules**: a definition is versioned and has a conformance test; parameters are typed with ranges and defaults so the UI can be generated;
//! no GPU calls here (that is `app-render`).
//!
//! The format (ADR 0022, `docs/features/effects.md`): a JSON [`Manifest`] (id, version, kind, typed parameters with defaults and UI hints) plus one
//! WGSL function, wrapped by [`shader::assemble`] into a complete module with a fixed binding layout. `tests/conformance.rs` validates every
//! built-in with naga and translates it to GLSL ES 3.00 (the WebGL2 path).

pub mod lut;
pub mod manifest;
pub mod shader;

pub use lut::{parse_3dl, parse_cube, parse_lut, Lut};
pub use manifest::{
    parse_manifest, FxError, Kind, Manifest, Param, ParamType, Pass, FORMAT_VERSION, MAX_PARAMS,
    MAX_PASSES, PARAM_FLOATS,
};

/// One effect or transition: its manifest and the author's WGSL body (both checked).
#[derive(Clone, Debug, PartialEq)]
pub struct Effect {
    pub manifest: Manifest,
    pub body: String,
}

impl Effect {
    /// Parses the manifest and checks the shader body against the sandbox rules and the entry-point contract.
    pub fn new(manifest_json: &str, body: &str) -> Result<Effect, FxError> {
        let manifest = parse_manifest(manifest_json)?;
        shader::check_body(&manifest, body)?;
        Ok(Effect {
            manifest,
            body: body.to_string(),
        })
    }
    pub fn id(&self) -> &str {
        &self.manifest.id
    }
    pub fn kind(&self) -> Kind {
        self.manifest.kind
    }
    /// The complete WGSL module (vertex entry `oc_vs`, fragment entry per pass: [`shader::fragment_entry`]).
    pub fn wgsl(&self) -> String {
        shader::assemble(&self.manifest, &self.body)
    }
    /// Numbers in the flat value list (sum of [`ParamType::value_len`]).
    pub fn value_len(&self) -> usize {
        self.manifest.params.iter().map(|p| p.ty.value_len()).sum()
    }
    /// The defaults as a flat value list.
    pub fn default_values(&self) -> Vec<f64> {
        self.manifest
            .params
            .iter()
            .flat_map(Param::default_values)
            .collect()
    }
    /// See [`shader::pack_params`].
    pub fn pack_params(&self, values: &[f64], out: &mut [f32; PARAM_FLOATS]) {
        shader::pack_params(&self.manifest, values, out)
    }
}

/// The built-in pack: every `crates/fx/effects/<name>/{manifest.json,effect.wgsl}` (found by `build.rs`, name order), compiled in. Same format and
/// same checks as a plugin.
const BUILTIN_SOURCES: &[(&str, &str, &str)] = include!(concat!(env!("OUT_DIR"), "/builtin.rs"));

/// Every built-in, parsed once. A built-in that fails its checks is left out (never a panic in the app); `tests` assert that none does.
pub fn builtins() -> &'static [Effect] {
    static ALL: std::sync::OnceLock<Vec<Effect>> = std::sync::OnceLock::new();
    ALL.get_or_init(|| {
        BUILTIN_SOURCES
            .iter()
            .filter_map(|(_, m, b)| Effect::new(m, b).ok())
            .collect()
    })
}

/// The built-in with this id.
pub fn builtin(id: &str) -> Option<&'static Effect> {
    builtins().iter().find(|e| e.manifest.id == id)
}

/// The catalogue the UI lists and builds controls from: every built-in manifest (no shader text), as JSON. One function so the wasm and Tauri
/// bindings return the same bytes (`Engine.effects.catalog`).
pub fn catalog_json() -> String {
    let list: Vec<&Manifest> = builtins().iter().map(|e| &e.manifest).collect();
    serde_json::to_string(&list).unwrap_or_else(|_| "[]".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn manifest(params: &str) -> String {
        format!(
            r#"{{"format":1,"id":"test.fx","version":"1.0.0","kind":"effect","name":"T","category":"test","params":[{params}]}}"#
        )
    }
    const BODY: &str = "fn effect(uv: vec2<f32>) -> vec4<f32> { return oc_src(uv); }";

    #[test]
    fn every_builtin_passes_its_checks() {
        assert_eq!(builtins().len(), BUILTIN_SOURCES.len());
        for (name, m, b) in BUILTIN_SOURCES {
            let e = Effect::new(m, b).unwrap_or_else(|e| panic!("{name}: {e}"));
            assert!(e.id().ends_with(name), "{name}: folder and id differ");
        }
        assert_eq!(
            builtin("overcut.wipe").map(Effect::kind),
            Some(Kind::Transition)
        );
    }

    #[test]
    fn catalog_lists_manifests_without_shader_text() {
        let j = catalog_json();
        let v: serde_json::Value = serde_json::from_str(&j).unwrap();
        assert_eq!(v.as_array().unwrap().len(), BUILTIN_SOURCES.len());
        assert!(BUILTIN_SOURCES.len() >= 3);
        assert!(!j.contains("fn effect"));
        let vignette = v
            .as_array()
            .unwrap()
            .iter()
            .find(|m| m["id"] == "overcut.vignette")
            .unwrap();
        assert_eq!(vignette["params"][0]["type"], "float");
        // round trip: the catalogue parses back as manifests
        for m in v.as_array().unwrap() {
            parse_manifest(&m.to_string()).unwrap();
        }
    }

    #[test]
    fn manifest_errors_name_the_field() {
        let bad = |params: &str| {
            Effect::new(&manifest(params), BODY)
                .unwrap_err()
                .to_string()
        };
        assert!(
            bad(r#"{"id":"a","name":"A","type":"float","default":2,"min":0,"max":1}"#)
                .starts_with("params[0].default")
        );
        assert!(bad(r#"{"id":"a","name":"A","type":"float","default":0}"#).contains("min"));
        assert!(
            bad(r#"{"id":"Bad","name":"A","type":"bool","default":true}"#)
                .starts_with("params[0].id")
        );
        assert!(
            bad(r#"{"id":"var","name":"A","type":"bool","default":true}"#)
                .starts_with("params[0].id")
        );
        assert!(bad(r#"{"id":"a","name":"A","type":"bool","default":true},{"id":"a","name":"B","type":"bool","default":false}"#)
            .contains("twice"));
        assert!(
            bad(r#"{"id":"a","name":"A","type":"colour","default":"red"}"#).contains("#rrggbb")
        );
        assert!(bad(r#"{"id":"a","name":"A","type":"choice","default":"x","options":[{"id":"y","name":"Y"},{"id":"z","name":"Z"}]}"#)
            .contains("option ids"));
        assert!(
            bad(r#"{"id":"a","name":"A","type":"bool","default":true,"defualt":1}"#)
                .contains("unknown field")
        );
        // unknown UI hints are fine (advisory, may be added in a minor revision)
        Effect::new(
            &manifest(r#"{"id":"a","name":"A","type":"bool","default":true,"ui":{"future":1}}"#),
            BODY,
        )
        .unwrap();
        let newer = manifest("").replace("\"format\":1", "\"format\":3");
        assert_eq!(parse_manifest(&newer), Err(FxError::TooNew { format: 3 }));
        let bad_id = manifest("").replace("test.fx", "NoDot");
        assert!(parse_manifest(&bad_id)
            .unwrap_err()
            .to_string()
            .starts_with("id"));
    }

    fn v2(params: &str, passes: &str) -> String {
        format!(
            r#"{{"format":2,"id":"test.fx","version":"1.0.0","kind":"effect","name":"T","category":"test","params":[{params}],"passes":[{passes}]}}"#
        )
    }

    #[test]
    fn format_2_passes_and_lut_are_checked_and_format_1_stays_valid() {
        // every format 1 manifest is still read as it was (the whole built-in pack of format 1 effects is in `every_builtin_passes_its_checks`)
        assert_eq!(parse_manifest(&manifest("")).unwrap().pass_list().len(), 1);
        let body = "fn a(uv: vec2<f32>) -> vec4<f32> { return oc_src(uv); }\nfn effect(uv: vec2<f32>) -> vec4<f32> { return oc_prev(uv); }";
        let e = Effect::new(
            &v2("", r#"{"entry":"a","scale":0.25},{"entry":"effect"}"#),
            body,
        )
        .unwrap();
        assert_eq!(e.manifest.pass_list()[0].scale, 0.25);
        let w = e.wgsl();
        assert!(w.contains("fn oc_fs(") && w.contains("return a(oc_uv);"));
        assert!(w.contains("fn oc_fs1(") && w.contains("return effect(oc_uv);"));
        let bad = |m: String, b: &str| Effect::new(&m, b).unwrap_err().to_string();
        // a format 2 feature in a format 1 manifest: refused, so an older build's "too new" is the only way it can fail
        assert!(bad(
            v2("", r#"{"entry":"effect"}"#).replace("\"format\":2", "\"format\":1"),
            body
        )
        .starts_with("format"));
        assert!(bad(v2("", r#"{"entry":"a","scale":0.5}"#), body).starts_with("passes[0].scale"));
        assert!(bad(
            v2("", r#"{"entry":"a","scale":0.01},{"entry":"effect"}"#),
            body
        )
        .starts_with("passes[0].scale"));
        assert!(bad(v2("", r#"{"entry":"oc_a"}"#), body).starts_with("passes[0].entry"));
        assert!(bad(v2("", r#"{"entry":"a","speed":1}"#), body).contains("unknown field"));
        let five = r#"{"entry":"a"},{"entry":"a"},{"entry":"a"},{"entry":"a"},{"entry":"effect"}"#;
        assert!(bad(v2("", five), body).contains("at most 4 passes"));
        assert!(bad(v2("", r#"{"entry":"b"},{"entry":"effect"}"#), body).contains("fn b"));
        // lut parameters: dims 1 or 3, default identity, one per effect, none on other types, never in a transition
        let lut = r#"{"id":"cube","name":"C","type":"lut","dims":3,"default":"identity"}"#;
        let e = Effect::new(&v2(&format!("{lut},{{\"id\":\"k\",\"name\":\"K\",\"type\":\"float\",\"default\":0.5,\"min\":0,\"max\":1}}"), r#"{"entry":"effect"}"#), body).unwrap();
        assert_eq!((e.value_len(), e.default_values()), (1, vec![0.5]));
        assert_eq!(e.manifest.lut_dims(), Some(3));
        let mut out = [0f32; PARAM_FLOATS];
        e.pack_params(&[0.25], &mut out);
        assert_eq!(
            &out[..8],
            &[0.0, 0.0, 0.0, 0.0, 0.25, 0.0, 0.0, 0.0],
            "the lut keeps its slot, the float is the second"
        );
        assert!(e.wgsl().contains("oc_cube_slot: vec4<f32>,\n    k: f32,"));
        assert!(bad(v2(&lut.replace(",\"dims\":3", ""), ""), body).starts_with("params[0].dims"));
        assert!(bad(v2(&lut.replace("3", "2"), ""), body).starts_with("params[0].dims"));
        assert!(
            bad(v2(&lut.replace("identity", "warm"), ""), body).starts_with("params[0].default")
        );
        assert!(bad(
            v2(&format!("{lut},{}", lut.replace("cube", "cube2")), ""),
            body
        )
        .contains("one `lut`"));
        assert!(bad(
            v2(
                r#"{"id":"a","name":"A","type":"bool","default":true,"dims":3}"#,
                ""
            ),
            body
        )
        .starts_with("params[0].dims"));
        let t = v2(lut, "").replace("\"effect\"", "\"transition\"");
        assert!(bad(
            t,
            "fn transition(uv: vec2<f32>, p: f32) -> vec4<f32> { return oc_to(uv); }"
        )
        .contains("transition"));
    }

    #[test]
    fn sandbox_rejects_bindings_entry_points_and_reserved_names() {
        let m = manifest("");
        let err = |body: &str| Effect::new(&m, body).unwrap_err().to_string();
        assert!(err("@group(0) @binding(9) var t: texture_2d<f32>;\nfn effect(uv: vec2<f32>) -> vec4<f32> { return vec4(0.0); }").contains("attributes"));
        assert!(
            err("@fragment fn effect(uv: vec2<f32>) -> vec4<f32> { return vec4(0.0); }")
                .contains("attributes")
        );
        assert!(err("var<storage> s: array<f32>;\nfn effect(uv: vec2<f32>) -> vec4<f32> { return vec4(0.0); }").contains("var<storage>"));
        assert!(err(
            "var<private> s: f32;\nfn effect(uv: vec2<f32>) -> vec4<f32> { return vec4(0.0); }"
        )
        .contains("var<private>"));
        assert!(
            err("enable f16;\nfn effect(uv: vec2<f32>) -> vec4<f32> { return vec4(0.0); }")
                .contains("enable")
        );
        assert!(err("fn oc_src(uv: vec2<f32>) -> vec4<f32> { return vec4(0.0); }\nfn effect(uv: vec2<f32>) -> vec4<f32> { return vec4(0.0); }").contains("reserved"));
        assert!(
            err("fn transition(uv: vec2<f32>, p: f32) -> vec4<f32> { return vec4(0.0); }")
                .contains("fn effect")
        );
        // words inside comments do not count; function-local vars are fine
        Effect::new(&m, "// @group is not allowed, var<storage> neither\n/* @binding /* nested */ */\nfn effect(uv: vec2<f32>) -> vec4<f32> { var c = oc_src(uv); var<function> k = 1.0; return c * k; }").unwrap();
    }

    #[test]
    fn params_pack_into_16_byte_slots_with_units_converted_and_bad_values_defaulted() {
        let m = manifest(
            r##"{"id":"amount","name":"A","type":"float","default":0.5,"min":0,"max":1},
               {"id":"angle","name":"B","type":"angle","default":90},
               {"id":"on","name":"C","type":"bool","default":true},
               {"id":"mode","name":"D","type":"choice","default":"b","options":[{"id":"a","name":"A"},{"id":"b","name":"B"},{"id":"c","name":"C"}]},
               {"id":"tint","name":"E","type":"colour","default":"#ff000080"},
               {"id":"at","name":"F","type":"point","default":[0.25,0.75]}"##,
        );
        let e = Effect::new(&m, BODY).unwrap();
        assert_eq!(e.value_len(), 10);
        assert_eq!(
            e.default_values(),
            vec![
                0.5,
                90.0,
                1.0,
                1.0,
                1.0,
                0.0,
                0.0,
                128.0 / 255.0,
                0.25,
                0.75
            ]
        );
        let mut out = [0f32; PARAM_FLOATS];
        e.pack_params(&[], &mut out);
        assert_eq!(out[0], 0.5);
        assert!((out[4] - std::f32::consts::FRAC_PI_2).abs() < 1e-6);
        assert_eq!((out[8], out[12]), (1.0, 1.0));
        assert_eq!(&out[16..20], &[1.0, 0.0, 0.0, 128.0 / 255.0]);
        assert_eq!(&out[20..22], &[0.25, 0.75]);
        // out of range clamps, NaN takes the default, choice index clamps, colour goes to linear
        e.pack_params(&[7.0, f64::NAN, 0.2, 9.0, 0.5, 0.5, 0.5, 1.0], &mut out);
        assert_eq!(out[0], 1.0);
        assert!((out[4] - std::f32::consts::FRAC_PI_2).abs() < 1e-6);
        assert_eq!((out[8], out[12]), (0.0, 2.0));
        assert!((out[16] - 0.214_041).abs() < 1e-5, "{}", out[16]);
    }

    #[test]
    fn assembled_module_declares_the_param_block_in_manifest_order() {
        let e = builtin("overcut.vignette").unwrap();
        let w = e.wgsl();
        let a = w
            .find("amount: f32, oc_amount_1: f32, oc_amount_2: f32, oc_amount_3: f32,")
            .unwrap();
        let c = w.find("colour: vec4<f32>,\n").unwrap();
        assert!(a < c);
        assert!(w.contains("return effect(oc_uv);"));
        let t = builtin("overcut.wipe").unwrap().wgsl();
        assert!(t.contains("return transition(oc_uv, clamp(oc_frame.progress, 0.0, 1.0));"));
        let none = Effect::new(&manifest(""), BODY).unwrap().wgsl();
        assert!(none.contains("oc_unused"));
    }
}
